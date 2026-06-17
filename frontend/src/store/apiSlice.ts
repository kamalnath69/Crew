import { createApi } from "@reduxjs/toolkit/query/react";
import type { AxiosError, AxiosRequestConfig } from "axios";
import type { BaseQueryFn } from "@reduxjs/toolkit/query";
import {
  ActivityNotification,
  api,
  Chat,
  ChatCall,
  ChatInviteLink,
  ChatMessagesPage,
  ChatMessage,
  Challenge,
  Community,
  DiscoverInsights,
  FollowRequest,
  ChatLibraryItem,
  LeaderboardPayload,
  LiveSession,
  LiveRoomAnalytics,
  MessageRequest,
  MetricEntry,
  MetricsSummary,
  MomentHighlight,
  PaginatedResponse,
  Post,
  PostComment,
  PostReactionPage,
  SuggestedProfile,
  StageSession,
  StageStreamAccess,
  User,
  WorkoutEntry,
  WorkoutsSummary,
} from "../lib/api";
import { formatCompactCount, parseCompactCount } from "../lib/counts";
import {
  clearCachedChatHistory,
  loadCachedChats,
  loadCachedMessages,
  markCachedChatRead,
  mergeCachedMessage,
  mergeCachedMessagesPage,
  saveCachedChats,
  upsertCachedChat,
} from "../lib/chatCache";
import { buildEncryptedDmPayload } from "../lib/chatE2EE";
import { loadCachedFeed } from "../lib/feedCache";
import {
  addCachedComment,
  addCachedSavedPost,
  cacheFetchedPosts,
  cacheSavedPosts,
  createOfflineComment,
  drainOfflineSocialQueue,
  isLikelyOfflineError,
  loadCachedComments,
  loadCachedPost,
  loadCachedSavedPosts,
  mutateCachedPost,
  queueOfflineSocialAction,
  removeCachedSavedPost,
  saveCachedComments,
} from "../lib/offlineSocial";

type AxiosBaseQueryArgs = {
  url: string;
  method?: AxiosRequestConfig["method"];
  data?: unknown;
  params?: Record<string, unknown>;
};

type ApiError = {
  status?: number;
  data?: unknown;
  message?: string;
};

type ChatsQueryArgs = {
  q?: string;
  mode?: "active" | "archived" | "all";
};

type FeedPageArgs = {
  type: "post" | "reel" | "click" | "clip" | "explore";
  scope?: "all" | "following" | "recommended";
  offset?: number;
  limit?: number;
};

const latestReactionMutationByPost = new Map<string, number>();

function feedBucketForPostType(type: Post["type"]): "post" | "reel" {
  return type === "reel" ? "reel" : "post";
}

function replaceCommentInTree(comments: PostComment[], target: PostComment): PostComment[] {
  return comments.map((comment) => {
    if (comment.comment_id === target.comment_id) {
      return target;
    }
    if (comment.replies?.length) {
      return { ...comment, replies: replaceCommentInTree(comment.replies, target) };
    }
    return comment;
  });
}

function updateCommentInTree(comments: PostComment[], commentId: string, updater: (comment: PostComment) => PostComment): PostComment[] {
  return comments.map((comment) => {
    if (comment.comment_id === commentId) {
      return updater(comment);
    }
    if (comment.replies?.length) {
      return { ...comment, replies: updateCommentInTree(comment.replies, commentId, updater) };
    }
    return comment;
  });
}

function removeCommentInTree(comments: PostComment[], commentId: string): PostComment[] {
  return comments
    .filter((comment) => comment.comment_id !== commentId)
    .map((comment) => ({
      ...comment,
      replies: comment.replies?.length ? removeCommentInTree(comment.replies, commentId) : comment.replies,
    }));
}

function createOptimisticMessage(
  args: {
    chatId: string;
    text: string;
    attachments?: ChatMessage["attachments"];
    reply_to_message_id?: string | null;
    reply_to_message?: ChatMessage["reply_to_message"] | null;
    mentioned_user_ids?: string[];
    shared?: ChatMessage["shared"] | null;
    shared_preview?: ChatMessage["shared_preview"] | null;
    e2ee_enabled?: boolean;
    e2ee_payload?: Record<string, any> | null;
  },
  user: User | null
): ChatMessage {
  const now = new Date().toISOString();
  return {
    message_id: `temp_${Date.now()}`,
    chat_id: args.chatId,
    sender_id: user?.user_id ?? "me",
    text: args.text,
    e2ee_enabled: Boolean(args.e2ee_enabled),
    e2ee_payload: args.e2ee_payload ?? null,
    media_url: args.attachments?.[0]?.url ?? null,
    attachments: args.attachments ?? [],
    sender: user,
    mentioned_users: [],
    reply_to_message_id: args.reply_to_message_id ?? null,
    reply_to_message: args.reply_to_message ?? null,
    shared: args.shared ?? null,
    shared_preview: args.shared_preview ?? null,
    forwarded_from_message_id: null,
    forwarded_from_chat_id: null,
    forwarded_by_user_id: null,
    delivered_by: user?.user_id ? [user.user_id] : [],
    read_by: user?.user_id ? [user.user_id] : [],
    created_at: now,
  };
}

function asPaginatedResponse<T>(data: unknown): PaginatedResponse<T> {
  if (data && typeof data === "object" && Array.isArray((data as PaginatedResponse<T>).items)) {
    return data as PaginatedResponse<T>;
  }
  const items = Array.isArray(data) ? (data as T[]) : [];
  return {
    items,
    offset: 0,
    next_offset: items.length,
    has_more: false,
    total: items.length,
  };
}

function incrementCompactCount(value: string | number | undefined, delta: number): string {
  return formatCompactCount(Math.max(0, parseCompactCount(value) + delta));
}

const axiosBaseQuery =
  (): BaseQueryFn<AxiosBaseQueryArgs, unknown, ApiError> =>
  async ({ url, method = "GET", data, params }) => {
    try {
      const result = await api.request({
        url,
        method,
        data,
        params,
      });
      return { data: result.data };
    } catch (error) {
      const axiosError = error as AxiosError;
      return {
        error: {
          status: axiosError.response?.status,
          data: axiosError.response?.data,
          message: axiosError.message,
        },
      };
    }
  };

export const apiSlice = createApi({
  reducerPath: "api",
  baseQuery: axiosBaseQuery(),
  tagTypes: ["Feed", "Chat", "ChatRequest", "Community", "Stage", "StageCode", "Live", "Activity", "Post", "FollowRequest", "Metrics", "Workouts", "Challenge", "Discover", "Leaderboard", "Users"],
  endpoints: (builder) => ({
    searchUsers: builder.query<User[], string>({
      query: (q) => ({ url: "/users/search", params: { q } }),
      providesTags: (result) => [
        { type: "Users", id: "SEARCH" },
        ...(result?.map((user) => ({ type: "Users" as const, id: user.user_id })) ?? []),
      ],
    }),
    getSuggestedProfiles: builder.query<PaginatedResponse<SuggestedProfile>, { offset?: number; limit?: number } | void>({
      query: (arg) => ({
        url: "/users/suggested",
        params: { offset: arg?.offset ?? 0, limit: arg?.limit ?? 10 },
      }),
      providesTags: (result) => [
        { type: "Users", id: "SUGGESTED" },
        ...(result?.items?.map((user) => ({ type: "Users" as const, id: user.user_id })) ?? []),
      ],
    }),
    getMutualCrew: builder.query<PaginatedResponse<User>, { userId: string; offset?: number; limit?: number }>({
      query: ({ userId, offset = 0, limit = 12 }) => ({
        url: `/users/${userId}/mutual-crew`,
        params: { offset, limit },
      }),
      providesTags: (result, _error, { userId }) => [
        { type: "Users", id: `mutual:${userId}` },
        ...(result?.items?.map((user) => ({ type: "Users" as const, id: user.user_id })) ?? []),
      ],
    }),
    getDiscoverInsights: builder.query<DiscoverInsights, void>({
      query: () => ({ url: "/discover/insights" }),
      providesTags: [{ type: "Discover", id: "HOME" }],
    }),
    getLeaderboard: builder.query<LeaderboardPayload, void>({
      query: () => ({ url: "/leaderboard" }),
      providesTags: [{ type: "Leaderboard", id: "MAIN" }],
    }),
    getChallenges: builder.query<Challenge[], void>({
      query: () => ({ url: "/challenges" }),
      providesTags: (result) => [
        { type: "Challenge", id: "LIST" },
        ...(result?.map((challenge) => ({ type: "Challenge" as const, id: challenge.challenge_id })) ?? []),
      ],
    }),
    getMyChallenges: builder.query<Challenge[], void>({
      query: () => ({ url: "/challenges/my" }),
      providesTags: (result) => [
        { type: "Challenge", id: "MINE" },
        ...(result?.map((challenge) => ({ type: "Challenge" as const, id: challenge.challenge_id })) ?? []),
      ],
    }),
    joinChallenge: builder.mutation<Challenge, string>({
      query: (challengeId) => ({
        url: `/challenges/${challengeId}/join`,
        method: "POST",
        data: {},
      }),
      invalidatesTags: (_result, _error, challengeId) => [
        { type: "Challenge", id: "LIST" },
        { type: "Challenge", id: "MINE" },
        { type: "Challenge", id: challengeId },
        { type: "Discover", id: "HOME" },
        { type: "Leaderboard", id: "MAIN" },
      ],
    }),
    getFeedPage: builder.query<PaginatedResponse<Post>, FeedPageArgs>({
      async queryFn({ type, scope = "all", offset = 0, limit = 12 }, _api, _extraOptions, baseQuery) {
        const result = await baseQuery({ url: "/posts/feed", params: { type, scope, offset, limit } });
        if ("data" in result) {
          return { data: asPaginatedResponse<Post>(result.data) };
        }
        if (offset === 0) {
          const cached = await loadCachedFeed(`${type}:${scope}`);
          if (cached.length) {
            return { data: asPaginatedResponse<Post>(cached) };
          }
        }
        return result as any;
      },
      async onQueryStarted({ type, scope = "all", offset = 0 }, { queryFulfilled }) {
        try {
          const { data } = await queryFulfilled;
          if (offset === 0) {
            await cacheFetchedPosts(`${type}:${scope}`, data.items);
            await drainOfflineSocialQueue();
          }
        } catch {}
      },
      providesTags: (result, _error, { type, scope = "all" }) => [
        { type: "Feed", id: `${type}:${scope}` },
        ...(result?.items?.map((post) => ({ type: "Feed" as const, id: post.post_id })) ?? []),
      ],
    }),
    getFeed: builder.query<Post[], "post" | "reel">({
      async queryFn(type, _api, _extraOptions, baseQuery) {
        const result = await baseQuery({ url: "/posts/feed", params: { type } });
        if ("data" in result) {
          return { data: asPaginatedResponse<Post>(result.data).items };
        }
        const cached = await loadCachedFeed(type);
        if (cached.length) {
          return { data: cached };
        }
        return result as any;
      },
      async onQueryStarted(type, { queryFulfilled }) {
        try {
          const { data } = await queryFulfilled;
          await cacheFetchedPosts(type, data);
          await drainOfflineSocialQueue();
        } catch {}
      },
      providesTags: (result, _error, type) => [
        { type: "Feed", id: type },
        ...(result?.map((post) => ({ type: "Feed" as const, id: post.post_id })) ?? []),
      ],
    }),
    getMoments: builder.query<Post[], void>({
      query: () => ({ url: "/posts/moments" }),
      async onQueryStarted(_arg, { queryFulfilled }) {
        try {
          const { data } = await queryFulfilled;
          await cacheFetchedPosts("post", data);
        } catch {}
      },
      providesTags: (result) => [
        { type: "Feed", id: "moments" },
        ...(result?.map((post) => ({ type: "Feed" as const, id: post.post_id })) ?? []),
      ],
    }),
    getMomentArchive: builder.query<Post[], void>({
      query: () => ({ url: "/moments/archive" }),
      providesTags: (result) => [
        { type: "Feed", id: "moment-archive" },
        ...(result?.map((post) => ({ type: "Feed" as const, id: post.post_id })) ?? []),
      ],
    }),
    getMomentHighlights: builder.query<MomentHighlight[], string>({
      query: (userId) => ({ url: `/users/${userId}/moment-highlights` }),
      providesTags: (result, _error, userId) => [
        { type: "Feed", id: `moment-highlights:${userId}` },
        ...(result?.map((item) => ({ type: "Feed" as const, id: item.highlight_id })) ?? []),
      ],
    }),
    createMomentHighlight: builder.mutation<MomentHighlight, { title: string; momentIds: string[]; userId: string }>({
      query: ({ title, momentIds }) => ({
        url: "/moments/highlights",
        method: "POST",
        data: { title, moment_ids: momentIds },
      }),
      invalidatesTags: (_result, _error, { userId }) => [
        { type: "Feed", id: "moment-archive" },
        { type: "Feed", id: `moment-highlights:${userId}` },
      ],
    }),
    updateMomentHighlight: builder.mutation<
      MomentHighlight,
      { highlightId: string; userId: string; title?: string; addMomentIds?: string[]; removeMomentIds?: string[] }
    >({
      query: ({ highlightId, title, addMomentIds = [], removeMomentIds = [] }) => ({
        url: `/moments/highlights/${highlightId}`,
        method: "PATCH",
        data: { title, add_moment_ids: addMomentIds, remove_moment_ids: removeMomentIds },
      }),
      invalidatesTags: (_result, _error, { userId }) => [
        { type: "Feed", id: "moment-archive" },
        { type: "Feed", id: `moment-highlights:${userId}` },
      ],
    }),
    deleteMomentHighlight: builder.mutation<{ ok: boolean }, { highlightId: string; userId: string }>({
      query: ({ highlightId }) => ({ url: `/moments/highlights/${highlightId}`, method: "DELETE" }),
      invalidatesTags: (_result, _error, { userId }) => [
        { type: "Feed", id: `moment-highlights:${userId}` },
      ],
    }),
    reactToPost: builder.mutation<Post, { postId: string; reaction: string }>({
      query: ({ postId, reaction }) => ({
        url: `/posts/${postId}/react`,
        method: "POST",
        data: { reaction },
      }),
      async onQueryStarted({ postId, reaction }, { dispatch, queryFulfilled, getState }) {
        const mutationId = (latestReactionMutationByPost.get(postId) ?? 0) + 1;
        latestReactionMutationByPost.set(postId, mutationId);
        const updater = (post: Post): Post => {
          const counts = { ...post.reaction_counts };
          if (post.user_reaction === reaction) {
            counts[reaction] = incrementCompactCount(counts[reaction], -1);
            return {
              ...post,
              reaction_counts: counts,
              user_reaction: null,
              total_reactions: incrementCompactCount(post.total_reactions, -1),
            };
          }
          if (post.user_reaction) {
            counts[post.user_reaction] = incrementCompactCount(counts[post.user_reaction], -1);
          }
          counts[reaction] = incrementCompactCount(counts[reaction], 1);
          return {
            ...post,
            reaction_counts: counts,
            user_reaction: reaction,
            total_reactions: formatCompactCount(
              Math.max(0, parseCompactCount(post.total_reactions) - (post.user_reaction ? 1 : 0) + 1)
            ),
          };
        };
        const patches = [
          dispatch(
            apiSlice.util.updateQueryData("getFeed", "post", (draft) => {
              const index = draft.findIndex((post) => post.post_id === postId);
              if (index >= 0) draft[index] = updater(draft[index]);
            })
          ),
          dispatch(
            apiSlice.util.updateQueryData("getFeed", "reel", (draft) => {
              const index = draft.findIndex((post) => post.post_id === postId);
              if (index >= 0) draft[index] = updater(draft[index]);
            })
          ),
          dispatch(
            apiSlice.util.updateQueryData("getPost", postId, (draft) => Object.assign(draft, updater(draft)))
          ),
        ];
        const impactedPagedQueries = apiSlice.util
          .selectInvalidatedBy(getState() as any, [
            { type: "Feed", id: "post" },
            { type: "Feed", id: "reel" },
            { type: "Feed", id: "saved" },
            { type: "Feed", id: postId },
            { type: "Post", id: postId },
          ])
          .filter((entry) => ["getFeedPage", "getSavedPostsPage", "getUserPostsPage"].includes(entry.endpointName));
        const seenPagedKeys = new Set<string>();
        for (const entry of impactedPagedQueries) {
          if (seenPagedKeys.has(entry.queryCacheKey)) continue;
          seenPagedKeys.add(entry.queryCacheKey);
          patches.push(
            dispatch(
              apiSlice.util.updateQueryData(entry.endpointName as any, entry.originalArgs as any, (draft: any) => {
                const index = draft.items.findIndex((post: Post) => post.post_id === postId);
                if (index >= 0) draft.items[index] = updater(draft.items[index]);
              })
            )
          );
        }
        await mutateCachedPost(postId, updater);
        try {
          const { data } = await queryFulfilled;
          if (latestReactionMutationByPost.get(postId) !== mutationId) {
            return;
          }
          dispatch(
            apiSlice.util.updateQueryData("getFeed", "post", (draft) => {
              const index = draft.findIndex((post) => post.post_id === postId);
              if (index >= 0) draft[index] = data;
            })
          );
          dispatch(
            apiSlice.util.updateQueryData("getFeed", "reel", (draft) => {
              const index = draft.findIndex((post) => post.post_id === postId);
              if (index >= 0) draft[index] = data;
            })
          );
          dispatch(
            apiSlice.util.updateQueryData("getSavedPosts", undefined, (draft) => {
              const index = draft.findIndex((post) => post.post_id === postId);
              if (index >= 0) draft[index] = data;
            })
          );
          dispatch(
            apiSlice.util.updateQueryData("getPost", postId, (draft) => Object.assign(draft, data))
          );
          for (const entry of impactedPagedQueries) {
            dispatch(
              apiSlice.util.updateQueryData(entry.endpointName as any, entry.originalArgs as any, (draft: any) => {
                const index = draft.items.findIndex((post: Post) => post.post_id === postId);
                if (index >= 0) draft.items[index] = data;
              })
            );
          }
          await mutateCachedPost(postId, () => data);
        } catch (error) {
          if (latestReactionMutationByPost.get(postId) !== mutationId) {
            return;
          }
          if (isLikelyOfflineError(error)) {
            await queueOfflineSocialAction({
              action_id: `reaction_${Date.now()}`,
              kind: "reaction",
              postId,
              reaction,
            });
            return;
          }
          patches.forEach((patch) => patch.undo());
        }
      },
      invalidatesTags: [],
    }),
    getPost: builder.query<Post, string>({
      async queryFn(postId, _api, _extraOptions, baseQuery) {
        const result = await baseQuery({ url: `/posts/${postId}` });
        if ("data" in result) {
          return { data: result.data as Post };
        }
        const cached = await loadCachedPost(postId);
        if (cached) {
          return { data: cached };
        }
        return result as any;
      },
      async onQueryStarted(_postId, { queryFulfilled }) {
        try {
          const { data } = await queryFulfilled;
          await cacheFetchedPosts(feedBucketForPostType(data.type), [data]);
          await drainOfflineSocialQueue();
        } catch {}
      },
      providesTags: (_result, _error, postId) => [{ type: "Post", id: postId }],
    }),
    getPostReactionUsers: builder.query<PostReactionPage, { postId: string; reaction?: string; offset?: number; limit?: number }>({
      query: ({ postId, reaction = "all", offset = 0, limit = 20 }) => ({
        url: `/posts/${postId}/reactions`,
        params: { reaction, offset, limit },
      }),
      providesTags: (_result, _error, { postId }) => [{ type: "Post", id: `${postId}:reactions` }],
    }),
    getSavedPostsPage: builder.query<PaginatedResponse<Post>, { offset?: number; limit?: number } | void>({
      async queryFn(arg, _api, _extraOptions, baseQuery) {
        const result = await baseQuery({
          url: "/posts/saved",
          params: { offset: arg?.offset ?? 0, limit: arg?.limit ?? 12 },
        });
        if ("data" in result) {
          return { data: asPaginatedResponse<Post>(result.data) };
        }
        if ((arg?.offset ?? 0) === 0) {
          const cached = await loadCachedSavedPosts();
          if (cached.length) {
            return { data: asPaginatedResponse<Post>(cached) };
          }
        }
        return result as any;
      },
      async onQueryStarted(arg, { queryFulfilled }) {
        try {
          const { data } = await queryFulfilled;
          if ((arg?.offset ?? 0) === 0) {
            await cacheSavedPosts(data.items);
            await drainOfflineSocialQueue();
          }
        } catch {}
      },
      providesTags: (result) => [
        { type: "Feed", id: "saved" },
        ...(result?.items?.map((post) => ({ type: "Post" as const, id: post.post_id })) ?? []),
      ],
    }),
    getSavedPosts: builder.query<Post[], void>({
      async queryFn(_arg, _api, _extraOptions, baseQuery) {
        const result = await baseQuery({ url: "/posts/saved" });
        if ("data" in result) {
          return { data: asPaginatedResponse<Post>(result.data).items };
        }
        const cached = await loadCachedSavedPosts();
        if (cached.length) {
          return { data: cached };
        }
        return result as any;
      },
      async onQueryStarted(_arg, { queryFulfilled }) {
        try {
          const { data } = await queryFulfilled;
          await cacheSavedPosts(data);
          await drainOfflineSocialQueue();
        } catch {}
      },
      providesTags: (result) => [
        { type: "Feed", id: "saved" },
        ...(result?.map((post) => ({ type: "Post" as const, id: post.post_id })) ?? []),
      ],
    }),
    savePost: builder.mutation<{ ok: boolean }, string>({
      query: (postId) => ({ url: `/posts/${postId}/save`, method: "POST" }),
      async onQueryStarted(postId, { dispatch, queryFulfilled }) {
        const patches = [
          dispatch(
            apiSlice.util.updateQueryData("getFeed", "post", (draft) => {
              const target = draft.find((post) => post.post_id === postId);
              if (target && !target.is_saved) {
                target.is_saved = true;
                target.save_count = incrementCompactCount(target.save_count, 1);
              }
            })
          ),
          dispatch(
            apiSlice.util.updateQueryData("getFeed", "reel", (draft) => {
              const target = draft.find((post) => post.post_id === postId);
              if (target && !target.is_saved) {
                target.is_saved = true;
                target.save_count = incrementCompactCount(target.save_count, 1);
              }
            })
          ),
          dispatch(
            apiSlice.util.updateQueryData("getPost", postId, (draft) => {
              if (!draft.is_saved) {
                draft.is_saved = true;
                draft.save_count = incrementCompactCount(draft.save_count, 1);
              }
            })
          ),
        ];
        const updatedPost = await mutateCachedPost(postId, (post) =>
          post.is_saved ? post : { ...post, is_saved: true, save_count: incrementCompactCount(post.save_count, 1) }
        );
        if (updatedPost) {
          await addCachedSavedPost(updatedPost);
        }
        try {
          await queryFulfilled;
        } catch (error) {
          if (isLikelyOfflineError(error)) {
            await queueOfflineSocialAction({ action_id: `save_${Date.now()}`, kind: "save", postId });
            return;
          }
          patches.forEach((patch) => patch.undo());
        }
      },
      invalidatesTags: (_result, _error, postId) => [
        { type: "Feed", id: "post" },
        { type: "Feed", id: "reel" },
        { type: "Feed", id: "saved" },
        { type: "Post", id: postId },
      ],
    }),
    unsavePost: builder.mutation<{ ok: boolean }, string>({
      query: (postId) => ({ url: `/posts/${postId}/save`, method: "DELETE" }),
      async onQueryStarted(postId, { dispatch, queryFulfilled }) {
        const patches = [
          dispatch(
            apiSlice.util.updateQueryData("getFeed", "post", (draft) => {
              const target = draft.find((post) => post.post_id === postId);
              if (target && target.is_saved) {
                target.is_saved = false;
                target.save_count = incrementCompactCount(target.save_count, -1);
              }
            })
          ),
          dispatch(
            apiSlice.util.updateQueryData("getFeed", "reel", (draft) => {
              const target = draft.find((post) => post.post_id === postId);
              if (target && target.is_saved) {
                target.is_saved = false;
                target.save_count = incrementCompactCount(target.save_count, -1);
              }
            })
          ),
          dispatch(
            apiSlice.util.updateQueryData("getPost", postId, (draft) => {
              if (draft.is_saved) {
                draft.is_saved = false;
                draft.save_count = incrementCompactCount(draft.save_count, -1);
              }
            })
          ),
        ];
        await mutateCachedPost(postId, (post) =>
          post.is_saved ? { ...post, is_saved: false, save_count: incrementCompactCount(post.save_count, -1) } : post
        );
        await removeCachedSavedPost(postId);
        try {
          await queryFulfilled;
        } catch (error) {
          if (isLikelyOfflineError(error)) {
            await queueOfflineSocialAction({ action_id: `unsave_${Date.now()}`, kind: "unsave", postId });
            return;
          }
          patches.forEach((patch) => patch.undo());
        }
      },
      invalidatesTags: (_result, _error, postId) => [
        { type: "Feed", id: "post" },
        { type: "Feed", id: "reel" },
        { type: "Feed", id: "saved" },
        { type: "Post", id: postId },
      ],
    }),
    sharePost: builder.mutation<{ ok: boolean; share_count: number; share_url: string }, string>({
      query: (postId) => ({ url: `/posts/${postId}/share`, method: "POST", data: {} }),
      invalidatesTags: (_result, _error, postId) => [
        { type: "Feed", id: "post" },
        { type: "Feed", id: "reel" },
        { type: "Feed", id: "saved" },
        { type: "Post", id: postId },
      ],
    }),
    getPostCommentsPage: builder.query<PaginatedResponse<PostComment>, { postId: string; offset?: number; limit?: number }>({
      async queryFn({ postId, offset = 0, limit = 20 }, _api, _extraOptions, baseQuery) {
        const result = await baseQuery({
          url: `/posts/${postId}/comments`,
          params: { offset, limit },
        });
        if ("data" in result) {
          return { data: asPaginatedResponse<PostComment>(result.data) };
        }
        if (offset === 0) {
          const cached = await loadCachedComments(postId);
          if (cached.length) {
            return { data: asPaginatedResponse<PostComment>(cached) };
          }
        }
        return result as any;
      },
      async onQueryStarted({ postId, offset = 0 }, { queryFulfilled }) {
        try {
          const { data } = await queryFulfilled;
          if (offset === 0) {
            await saveCachedComments(postId, data.items);
            await drainOfflineSocialQueue();
          }
        } catch {}
      },
      providesTags: (_result, _error, { postId }) => [{ type: "Post", id: `${postId}:comments` }],
    }),
    getPostComments: builder.query<PostComment[], string>({
      async queryFn(postId, _api, _extraOptions, baseQuery) {
        const result = await baseQuery({ url: `/posts/${postId}/comments` });
        if ("data" in result) {
          return { data: asPaginatedResponse<PostComment>(result.data).items };
        }
        const cached = await loadCachedComments(postId);
        if (cached.length) {
          return { data: cached };
        }
        return result as any;
      },
      async onQueryStarted(postId, { queryFulfilled }) {
        try {
          const { data } = await queryFulfilled;
          await saveCachedComments(postId, data);
          await drainOfflineSocialQueue();
        } catch {}
      },
      providesTags: (_result, _error, postId) => [{ type: "Post", id: `${postId}:comments` }],
    }),
    addPostComment: builder.mutation<PostComment, { postId: string; text: string; parentCommentId?: string | null }>({
      query: ({ postId, text, parentCommentId }) => ({
        url: `/posts/${postId}/comments`,
        method: "POST",
        data: { text, parent_comment_id: parentCommentId ?? null },
      }),
      async onQueryStarted({ postId, text, parentCommentId }, { dispatch, getState, queryFulfilled }) {
        const user = ((getState() as any).auth?.user ?? null) as User | null;
        const optimistic = await createOfflineComment(postId, text, user);
        optimistic.parent_comment_id = parentCommentId ?? null;
        optimistic.reaction_counts = { thumbs_up: "0", heart: "0", fire: "0", beast_mode: "0" };
        optimistic.total_reactions = "0";
        optimistic.user_reaction = null;
        optimistic.replies = [];
        const patchComments = dispatch(
          apiSlice.util.updateQueryData("getPostComments", postId, (draft) => {
            if (parentCommentId) {
              const attachReply = (comments: PostComment[]): boolean => {
                for (const comment of comments) {
                  if (comment.comment_id === parentCommentId) {
                    comment.replies = [...(comment.replies ?? []), optimistic];
                    return true;
                  }
                  if (comment.replies?.length && attachReply(comment.replies)) {
                    return true;
                  }
                }
                return false;
              };
              if (!attachReply(draft)) {
                draft.unshift(optimistic);
              }
            } else {
              draft.unshift(optimistic);
            }
          })
        );
        const pagedCommentQueries = apiSlice.util
          .selectInvalidatedBy(getState() as any, [{ type: "Post", id: `${postId}:comments` }])
          .filter((entry) => entry.endpointName === "getPostCommentsPage");
        const seenPagedCommentKeys = new Set<string>();
        for (const entry of pagedCommentQueries) {
          if (seenPagedCommentKeys.has(entry.queryCacheKey)) continue;
          seenPagedCommentKeys.add(entry.queryCacheKey);
          dispatch(
            apiSlice.util.updateQueryData(entry.endpointName as any, entry.originalArgs as any, (draft: any) => {
              const attachReply = (comments: PostComment[]): boolean => {
                for (const comment of comments) {
                  if (comment.comment_id === parentCommentId) {
                    comment.replies = [...(comment.replies ?? []), optimistic];
                    return true;
                  }
                  if (comment.replies?.length && attachReply(comment.replies)) {
                    return true;
                  }
                }
                return false;
              };

              if (parentCommentId) {
                if (!attachReply(draft.items)) {
                  draft.items = [optimistic, ...draft.items];
                }
              } else if ((entry.originalArgs as { offset?: number } | undefined)?.offset === 0) {
                draft.items = [optimistic, ...draft.items];
                draft.total += 1;
                draft.next_offset += 1;
              }
            })
          );
        }
        const patchPost = dispatch(
          apiSlice.util.updateQueryData("getPost", postId, (draft) => {
            draft.comment_count = incrementCompactCount(draft.comment_count, 1);
          })
        );
        await addCachedComment(postId, optimistic);
        await mutateCachedPost(postId, (post) => ({ ...post, comment_count: incrementCompactCount(post.comment_count, 1) }));
        try {
          const { data } = await queryFulfilled;
          dispatch(
            apiSlice.util.updateQueryData("getPostComments", postId, (draft) => {
              return replaceCommentInTree(draft, data);
            })
          );
          for (const entry of pagedCommentQueries) {
            dispatch(
              apiSlice.util.updateQueryData(entry.endpointName as any, entry.originalArgs as any, (draft: any) => {
                draft.items = replaceCommentInTree(draft.items, data);
              })
            );
          }
          await saveCachedComments(postId, replaceCommentInTree(await loadCachedComments(postId), data));
        } catch (error) {
          if (isLikelyOfflineError(error)) {
            await queueOfflineSocialAction({
              action_id: `comment_${Date.now()}`,
              kind: "comment",
              postId,
              text,
              tempCommentId: optimistic.comment_id,
            });
            return;
          }
          patchComments.undo();
          patchPost.undo();
        }
      },
      invalidatesTags: (_result, _error, { postId }) => [
        { type: "Feed", id: "post" },
        { type: "Feed", id: "reel" },
        { type: "Post", id: postId },
        { type: "Post", id: `${postId}:comments` },
        { type: "Activity", id: "LIST" },
      ],
    }),
    reactToComment: builder.mutation<PostComment, { postId: string; commentId: string; reaction: string }>({
      query: ({ commentId, reaction }) => ({
        url: `/comments/${commentId}/react`,
        method: "POST",
        data: { reaction },
      }),
      async onQueryStarted({ postId, commentId, reaction }, { dispatch, queryFulfilled, getState }) {
        const updater = (comment: PostComment): PostComment => {
          const counts = { ...(comment.reaction_counts ?? {}) };
          if (comment.user_reaction === reaction) {
            counts[reaction] = incrementCompactCount(counts[reaction], -1);
            return {
              ...comment,
              reaction_counts: counts,
              user_reaction: null,
              total_reactions: incrementCompactCount(comment.total_reactions, -1),
            };
          }
          if (comment.user_reaction) {
            counts[comment.user_reaction] = incrementCompactCount(counts[comment.user_reaction], -1);
          }
          counts[reaction] = incrementCompactCount(counts[reaction], 1);
          return {
            ...comment,
            reaction_counts: counts,
            user_reaction: reaction,
            total_reactions: formatCompactCount(
              Math.max(0, parseCompactCount(comment.total_reactions) - (comment.user_reaction ? 1 : 0) + 1)
            ),
          };
        };

        const patch = dispatch(
          apiSlice.util.updateQueryData("getPostComments", postId, (draft) =>
            updateCommentInTree(draft, commentId, updater)
          )
        );
        const pagedCommentQueries = apiSlice.util
          .selectInvalidatedBy(getState() as any, [{ type: "Post", id: `${postId}:comments` }])
          .filter((entry) => entry.endpointName === "getPostCommentsPage");
        for (const entry of pagedCommentQueries) {
          dispatch(
            apiSlice.util.updateQueryData(entry.endpointName as any, entry.originalArgs as any, (draft: any) => {
              draft.items = updateCommentInTree(draft.items, commentId, updater);
            })
          );
        }

        try {
          const { data } = await queryFulfilled;
          dispatch(
            apiSlice.util.updateQueryData("getPostComments", postId, (draft) =>
              replaceCommentInTree(draft, data)
            )
          );
          for (const entry of pagedCommentQueries) {
            dispatch(
              apiSlice.util.updateQueryData(entry.endpointName as any, entry.originalArgs as any, (draft: any) => {
                draft.items = replaceCommentInTree(draft.items, data);
              })
            );
          }
          await saveCachedComments(postId, replaceCommentInTree(await loadCachedComments(postId), data));
        } catch {
          patch.undo();
        }
      },
      invalidatesTags: (_result, _error, { postId }) => [
        { type: "Post", id: `${postId}:comments` },
        { type: "Activity", id: "LIST" },
      ],
    }),
    updateComment: builder.mutation<PostComment, { postId: string; commentId: string; text: string }>({
      query: ({ commentId, text }) => ({
        url: `/comments/${commentId}`,
        method: "PATCH",
        data: { text },
      }),
      async onQueryStarted({ postId, commentId, text }, { dispatch, queryFulfilled, getState }) {
        const trimmed = text.trim();
        const updater = (comment: PostComment): PostComment => ({
          ...comment,
          text: trimmed,
          edited_at: new Date().toISOString(),
        });

        const patch = dispatch(
          apiSlice.util.updateQueryData("getPostComments", postId, (draft) =>
            updateCommentInTree(draft, commentId, updater)
          )
        );
        const pagedCommentQueries = apiSlice.util
          .selectInvalidatedBy(getState() as any, [{ type: "Post", id: `${postId}:comments` }])
          .filter((entry) => entry.endpointName === "getPostCommentsPage");
        for (const entry of pagedCommentQueries) {
          dispatch(
            apiSlice.util.updateQueryData(entry.endpointName as any, entry.originalArgs as any, (draft: any) => {
              draft.items = updateCommentInTree(draft.items, commentId, updater);
            })
          );
        }

        try {
          const { data } = await queryFulfilled;
          dispatch(
            apiSlice.util.updateQueryData("getPostComments", postId, (draft) =>
              replaceCommentInTree(draft, data)
            )
          );
          for (const entry of pagedCommentQueries) {
            dispatch(
              apiSlice.util.updateQueryData(entry.endpointName as any, entry.originalArgs as any, (draft: any) => {
                draft.items = replaceCommentInTree(draft.items, data);
              })
            );
          }
          await saveCachedComments(postId, replaceCommentInTree(await loadCachedComments(postId), data));
        } catch {
          patch.undo();
        }
      },
      invalidatesTags: (_result, _error, { postId }) => [
        { type: "Post", id: `${postId}:comments` },
      ],
    }),
    deleteComment: builder.mutation<{ ok: boolean; deleted_count: number }, { postId: string; commentId: string }>({
      query: ({ commentId }) => ({
        url: `/comments/${commentId}`,
        method: "DELETE",
      }),
      async onQueryStarted({ postId, commentId }, { dispatch, queryFulfilled, getState }) {
        const patch = dispatch(
          apiSlice.util.updateQueryData("getPostComments", postId, (draft) =>
            removeCommentInTree(draft, commentId)
          )
        );
        const pagedCommentQueries = apiSlice.util
          .selectInvalidatedBy(getState() as any, [{ type: "Post", id: `${postId}:comments` }])
          .filter((entry) => entry.endpointName === "getPostCommentsPage");
        for (const entry of pagedCommentQueries) {
          dispatch(
            apiSlice.util.updateQueryData(entry.endpointName as any, entry.originalArgs as any, (draft: any) => {
              draft.items = removeCommentInTree(draft.items, commentId);
            })
          );
        }
        const patchPost = dispatch(
          apiSlice.util.updateQueryData("getPost", postId, (draft) => {
            draft.comment_count = incrementCompactCount(draft.comment_count, -1);
          })
        );

        try {
          await queryFulfilled;
          await saveCachedComments(postId, removeCommentInTree(await loadCachedComments(postId), commentId));
        } catch {
          patch.undo();
          patchPost.undo();
        }
      },
      invalidatesTags: (_result, _error, { postId }) => [
        { type: "Post", id: `${postId}:comments` },
        { type: "Post", id: postId },
        { type: "Activity", id: "LIST" },
      ],
    }),
    reportComment: builder.mutation<{ ok: boolean }, { commentId: string; reason?: string }>({
      query: ({ commentId, reason }) => ({
        url: `/comments/${commentId}/report`,
        method: "POST",
        data: { reason: reason ?? "" },
      }),
    }),
    getCommentReactionUsers: builder.query<PostReactionPage, { commentId: string; reaction?: string; offset?: number; limit?: number }>({
      query: ({ commentId, reaction = "all", offset = 0, limit = 20 }) => ({
        url: `/comments/${commentId}/reactions`,
        params: { reaction, offset, limit },
      }),
      transformResponse: (response: unknown) => response as PostReactionPage,
      providesTags: (_result, _error, { commentId }) => [{ type: "Post", id: `${commentId}:reactions` }],
    }),
    getActivityPage: builder.query<PaginatedResponse<ActivityNotification>, { offset?: number; limit?: number } | void>({
      query: (arg) => ({
        url: "/activity",
        params: { offset: arg?.offset ?? 0, limit: arg?.limit ?? 20 },
      }),
      transformResponse: (response: unknown) => asPaginatedResponse<ActivityNotification>(response),
      providesTags: (result) => [
        { type: "Activity", id: "LIST" },
        ...(result?.items?.map((notification) => ({ type: "Activity" as const, id: notification.notification_id })) ?? []),
      ],
    }),
    getActivity: builder.query<ActivityNotification[], void>({
      query: () => ({ url: "/activity" }),
      transformResponse: (response: unknown) => asPaginatedResponse<ActivityNotification>(response).items,
      providesTags: (result) => [
        { type: "Activity", id: "LIST" },
        ...(result?.map((notification) => ({ type: "Activity" as const, id: notification.notification_id })) ?? []),
      ],
    }),
    markActivityRead: builder.mutation<{ ok: boolean }, string>({
      query: (notificationId) => ({
        url: `/activity/${notificationId}/read`,
        method: "POST",
        data: {},
      }),
      invalidatesTags: (_result, _error, notificationId) => [
        { type: "Activity", id: "LIST" },
        { type: "Activity", id: notificationId },
      ],
    }),
    markAllActivityRead: builder.mutation<{ ok: boolean }, void>({
      query: () => ({ url: "/activity/read-all", method: "POST", data: {} }),
      invalidatesTags: [{ type: "Activity", id: "LIST" }],
    }),
    getMetricsPage: builder.query<PaginatedResponse<MetricEntry>, { offset?: number; limit?: number } | void>({
      query: (arg) => ({
        url: "/metrics",
        params: { offset: arg?.offset ?? 0, limit: arg?.limit ?? 20 },
      }),
      transformResponse: (response: unknown) => asPaginatedResponse<MetricEntry>(response),
      providesTags: (result) => [
        { type: "Metrics", id: "LIST" },
        ...(result?.items?.map((metric) => ({ type: "Metrics" as const, id: metric.metric_id })) ?? []),
      ],
    }),
    getMetrics: builder.query<MetricEntry[], void>({
      query: () => ({ url: "/metrics" }),
      transformResponse: (response: unknown) => asPaginatedResponse<MetricEntry>(response).items,
      providesTags: (result) => [
        { type: "Metrics", id: "LIST" },
        ...(result?.map((metric) => ({ type: "Metrics" as const, id: metric.metric_id })) ?? []),
      ],
    }),
    addMetric: builder.mutation<
      MetricEntry,
      { weight_kg?: number | null; body_fat?: number | null; muscle_mass?: number | null; note?: string }
    >({
      query: (data) => ({
        url: "/metrics",
        method: "POST",
        data,
      }),
      invalidatesTags: [
        { type: "Metrics", id: "LIST" },
        { type: "Metrics", id: "SUMMARY" },
        { type: "Workouts", id: "SUMMARY" },
        { type: "Discover", id: "HOME" },
      ],
    }),
    getMetricsSummary: builder.query<MetricsSummary, void>({
      query: () => ({ url: "/metrics/summary" }),
      providesTags: [{ type: "Metrics", id: "SUMMARY" }],
    }),
    getLiveRoomAnalytics: builder.query<LiveRoomAnalytics, { roomType: "live" | "stage"; roomId: string }>({
      query: ({ roomType, roomId }) => ({ url: `/live-chat/${roomType}/${roomId}/analytics` }),
      providesTags: (_result, _error, { roomType, roomId }) => [{ type: "Live", id: `analytics:${roomType}:${roomId}` }],
    }),
    getWorkoutsPage: builder.query<PaginatedResponse<WorkoutEntry>, { offset?: number; limit?: number } | void>({
      query: (arg) => ({
        url: "/workouts",
        params: { offset: arg?.offset ?? 0, limit: arg?.limit ?? 20 },
      }),
      transformResponse: (response: unknown) => asPaginatedResponse<WorkoutEntry>(response),
      providesTags: (result) => [
        { type: "Workouts", id: "LIST" },
        ...(result?.items?.map((workout) => ({ type: "Workouts" as const, id: workout.workout_id })) ?? []),
      ],
    }),
    getWorkouts: builder.query<WorkoutEntry[], void>({
      query: () => ({ url: "/workouts" }),
      transformResponse: (response: unknown) => asPaginatedResponse<WorkoutEntry>(response).items,
      providesTags: (result) => [
        { type: "Workouts", id: "LIST" },
        ...(result?.map((workout) => ({ type: "Workouts" as const, id: workout.workout_id })) ?? []),
      ],
    }),
    addWorkout: builder.mutation<
      WorkoutEntry,
      {
        name: string;
        exercises?: WorkoutEntry["exercises"];
        duration_min: number;
        calories: number;
        note: string;
      }
    >({
      query: (data) => ({
        url: "/workouts",
        method: "POST",
        data,
      }),
      invalidatesTags: [
        { type: "Workouts", id: "LIST" },
        { type: "Workouts", id: "SUMMARY" },
        { type: "Challenge", id: "LIST" },
        { type: "Challenge", id: "MINE" },
        { type: "Leaderboard", id: "MAIN" },
        { type: "Discover", id: "HOME" },
      ],
    }),
    getWorkoutsSummary: builder.query<WorkoutsSummary, void>({
      query: () => ({ url: "/workouts/summary" }),
      providesTags: [{ type: "Workouts", id: "SUMMARY" }],
    }),
    getFollowRequests: builder.query<FollowRequest[], void>({
      query: () => ({ url: "/crew/requests" }),
      providesTags: (result) => [
        { type: "FollowRequest", id: "LIST" },
        ...(result?.map((request) => ({ type: "FollowRequest" as const, id: request.request_id })) ?? []),
      ],
    }),
    respondFollowRequest: builder.mutation<
      { ok: boolean; status: string },
      { requestId: string; accept: boolean }
    >({
      query: ({ requestId, accept }) => ({
        url: `/crew/requests/${requestId}/respond`,
        method: "POST",
        data: { accept },
      }),
      invalidatesTags: (_result, _error, { requestId }) => [
        { type: "FollowRequest", id: "LIST" },
        { type: "FollowRequest", id: requestId },
        { type: "Activity", id: "LIST" },
      ],
    }),
    getIncomingMessageRequests: builder.query<MessageRequest[], void>({
      query: () => ({ url: "/message-requests/incoming" }),
      providesTags: (result) => [
        { type: "ChatRequest", id: "INCOMING" },
        ...(result?.map((request) => ({ type: "ChatRequest" as const, id: request.request_id })) ?? []),
      ],
    }),
    sendMessageRequest: builder.mutation<
      { status: "pending" | "existing_chat"; request?: MessageRequest; chat?: Chat },
      { targetUserId: string; text: string }
    >({
      query: ({ targetUserId, text }) => ({
        url: "/message-requests",
        method: "POST",
        data: { target_user_id: targetUserId, text },
      }),
      invalidatesTags: [{ type: "ChatRequest", id: "INCOMING" }, { type: "Chat", id: "LIST" }],
    }),
    respondMessageRequest: builder.mutation<
      { ok: boolean; status: "accepted" | "declined"; chat?: Chat },
      { requestId: string; accept: boolean }
    >({
      query: ({ requestId, accept }) => ({
        url: `/message-requests/${requestId}/respond`,
        method: "POST",
        data: { accept },
      }),
      invalidatesTags: (_result, _error, { requestId }) => [
        { type: "ChatRequest", id: "INCOMING" },
        { type: "ChatRequest", id: requestId },
        { type: "Chat", id: "LIST" },
      ],
    }),
    getChats: builder.query<Chat[], ChatsQueryArgs | void>({
      async queryFn(arg, apiContext, _extraOptions, baseQuery) {
        const userId = ((apiContext.getState() as any).auth?.user?.user_id ?? undefined) as string | undefined;
        const params = {
          q: arg?.q?.trim() || undefined,
          mode: arg?.mode ?? "active",
        };
        const result = await baseQuery({ url: "/chats", params });
        if ("data" in result) {
          return { data: result.data as Chat[] };
        }
        const cached = await loadCachedChats(userId);
        if (cached.length) {
          const filtered = cached.filter((chat) => {
            if (params.mode === "active" && chat.is_archived) return false;
            if (params.mode === "archived" && !chat.is_archived) return false;
            if (!params.q) return true;
            const haystack = `${chat.display_name} ${chat.last_message ?? ""} ${chat.participants_data.map((participant) => `${participant.name} ${participant.username}`).join(" ")}`
              .toLowerCase();
            return haystack.includes(params.q.toLowerCase());
          });
          return { data: filtered };
        }
        return result as any;
      },
      async onQueryStarted(arg, { queryFulfilled, getState }) {
        try {
          const { data } = await queryFulfilled;
          const userId = ((getState() as any).auth?.user?.user_id ?? undefined) as string | undefined;
          if (!arg?.q) {
            const existing = await loadCachedChats(userId);
            await saveCachedChats([...existing, ...data], userId);
          }
        } catch {}
      },
      providesTags: (result) => [
        { type: "Chat", id: "LIST" },
        ...(result?.map((chat) => ({ type: "Chat" as const, id: chat.chat_id })) ?? []),
      ],
    }),
    getCommunities: builder.query<Community[], void>({
      query: () => ({ url: "/communities" }),
      providesTags: (result) => [
        { type: "Community", id: "LIST" },
        ...(result?.map((community) => ({ type: "Community" as const, id: community.community_id })) ?? []),
      ],
    }),
    getUserPostsPage: builder.query<PaginatedResponse<Post>, { userId: string; offset?: number; limit?: number; includeArchived?: boolean }>({
      query: ({ userId, offset = 0, limit = 12, includeArchived = false }) => ({
        url: `/posts/user/${userId}`,
        params: { offset, limit, include_archived: includeArchived || undefined },
      }),
      transformResponse: (response: unknown) => asPaginatedResponse<Post>(response),
      providesTags: (result, _error, { userId, includeArchived }) => [
        { type: "Users", id: `posts:${userId}:${includeArchived ? "archived" : "public"}` },
        ...(result?.items?.map((post) => ({ type: "Post" as const, id: post.post_id })) ?? []),
      ],
    }),
    archivePost: builder.mutation<Post, { postId: string; archived: boolean; userId: string }>({
      query: ({ postId, archived }) => ({
        url: `/posts/${postId}/archive`,
        method: "PATCH",
        data: { archived },
      }),
      invalidatesTags: (_result, _error, { postId, userId }) => [
        { type: "Feed", id: "post" },
        { type: "Feed", id: "reel" },
        { type: "Feed", id: "saved" },
        { type: "Post", id: postId },
        { type: "Users", id: `posts:${userId}:public` },
        { type: "Users", id: `posts:${userId}:archived` },
      ],
    }),
    deletePost: builder.mutation<{ ok: boolean }, { postId: string; userId: string }>({
      query: ({ postId }) => ({
        url: `/posts/${postId}`,
        method: "DELETE",
      }),
      invalidatesTags: (_result, _error, { postId, userId }) => [
        { type: "Feed", id: "post" },
        { type: "Feed", id: "reel" },
        { type: "Feed", id: "saved" },
        { type: "Post", id: postId },
        { type: "Users", id: `posts:${userId}:public` },
        { type: "Users", id: `posts:${userId}:archived` },
      ],
    }),
    getChat: builder.query<Chat, string>({
      async queryFn(chatId, apiContext, _extraOptions, baseQuery) {
        const userId = ((apiContext.getState() as any).auth?.user?.user_id ?? undefined) as string | undefined;
        const result = await baseQuery({ url: `/chats/${chatId}` });
        if ("data" in result) {
          return { data: result.data as Chat };
        }
        const cached = await loadCachedChats(userId);
        const found = cached.find((chat) => chat.chat_id === chatId);
        if (found) {
          return { data: found };
        }
        return result as any;
      },
      async onQueryStarted(_chatId, { queryFulfilled, getState }) {
        try {
          const { data } = await queryFulfilled;
          const userId = ((getState() as any).auth?.user?.user_id ?? undefined) as string | undefined;
          await upsertCachedChat(data, userId);
        } catch {}
      },
      providesTags: (_result, _error, chatId) => [{ type: "Chat", id: chatId }],
    }),
    getChatMessages: builder.query<ChatMessagesPage, string>({
      async queryFn(chatId, apiContext, _extraOptions, baseQuery) {
        const userId = ((apiContext.getState() as any).auth?.user?.user_id ?? undefined) as string | undefined;
        const result = await baseQuery({ url: `/chats/${chatId}/messages` });
        if ("data" in result) {
          return { data: result.data as ChatMessagesPage };
        }
        const cached = await loadCachedMessages(chatId, userId);
        if (cached.length) {
          return { data: { items: cached, has_more: false, next_before: cached[0]?.created_at ?? null } };
        }
        return result as any;
      },
      async onQueryStarted(chatId, { queryFulfilled, getState }) {
        try {
          const { data } = await queryFulfilled;
          const userId = ((getState() as any).auth?.user?.user_id ?? undefined) as string | undefined;
          await mergeCachedMessagesPage(chatId, data.items, userId);
          await markCachedChatRead(chatId, userId);
        } catch {}
      },
      providesTags: (_result, _error, chatId) => [{ type: "Chat", id: `${chatId}:messages` }],
    }),
    getChatLibrary: builder.query<
      PaginatedResponse<ChatLibraryItem>,
      { chatId: string; section: "media" | "files" | "shared"; offset?: number; limit?: number }
    >({
      query: ({ chatId, section, offset = 0, limit = 24 }) => ({
        url: `/chats/${chatId}/library`,
        params: { section, offset, limit },
      }),
      transformResponse: (response: unknown) => asPaginatedResponse<ChatLibraryItem>(response),
      providesTags: (_result, _error, { chatId, section }) => [{ type: "Chat", id: `${chatId}:library:${section}` }],
    }),
    getGroupInviteLink: builder.query<ChatInviteLink, string>({
      query: (chatId) => ({ url: `/chats/${chatId}/invite-link` }),
      providesTags: (_result, _error, chatId) => [{ type: "Chat", id: `${chatId}:invite-link` }],
    }),
    refreshGroupInviteLink: builder.mutation<ChatInviteLink, { chatId: string; expiresInHours?: number }>({
      query: ({ chatId, expiresInHours = 48 }) => ({
        url: `/chats/${chatId}/invite-link`,
        method: "POST",
        data: { expires_in_hours: expiresInHours },
      }),
      invalidatesTags: (_result, _error, { chatId }) => [
        { type: "Chat", id: chatId },
        { type: "Chat", id: `${chatId}:invite-link` },
      ],
    }),
    updateGroupChat: builder.mutation<
      Chat,
      {
        chatId: string;
        name?: string;
        avatar?: string;
        description?: string;
        only_admins_can_edit?: boolean;
        only_admins_can_invite?: boolean;
      }
    >({
      query: ({ chatId, ...data }) => ({
        url: `/chats/${chatId}/group`,
        method: "PATCH",
        data,
      }),
      invalidatesTags: (_result, _error, { chatId }) => [
        { type: "Chat", id: "LIST" },
        { type: "Chat", id: chatId },
      ],
    }),
    updateChatPreferences: builder.mutation<Chat, { chatId: string; disappearing_hours?: number | null; theme_key?: string | null }>({
      query: ({ chatId, ...data }) => ({
        url: `/chats/${chatId}/preferences`,
        method: "PATCH",
        data,
      }),
      invalidatesTags: (_result, _error, { chatId }) => [
        { type: "Chat", id: "LIST" },
        { type: "Chat", id: chatId },
        ],
      }),
      clearChat: builder.mutation<{ ok: boolean }, string>({
        query: (chatId) => ({ url: `/chats/${chatId}/messages`, method: "DELETE" }),
        async onQueryStarted(chatId, { dispatch, getState, queryFulfilled }) {
          const userId = ((getState() as any).auth?.user?.user_id ?? undefined) as string | undefined;
          const patchMessages = dispatch(
            apiSlice.util.updateQueryData("getChatMessages", chatId, (draft) => {
              draft.items = [];
              draft.has_more = false;
              draft.next_before = null;
            })
          );
          const patchChat = dispatch(
            apiSlice.util.updateQueryData("getChat", chatId, (draft) => {
              draft.last_message = null;
              draft.unread_count = "0";
            })
          );
          const patchChats = dispatch(
            apiSlice.util.updateQueryData("getChats", undefined, (draft) => {
              draft.forEach((chat) => {
                if (chat.chat_id === chatId) {
                  chat.last_message = null;
                  chat.unread_count = "0";
                }
              });
            })
          );
          await clearCachedChatHistory(chatId, userId);
          try {
            await queryFulfilled;
          } catch {
            patchMessages.undo();
            patchChat.undo();
            patchChats.undo();
          }
        },
        invalidatesTags: (_result, _error, chatId) => [
          { type: "Chat", id: "LIST" },
          { type: "Chat", id: chatId },
          { type: "Chat", id: `${chatId}:messages` },
          { type: "Chat", id: `${chatId}:library:media` },
          { type: "Chat", id: `${chatId}:library:files` },
          { type: "Chat", id: `${chatId}:library:shared` },
        ],
      }),
    addGroupMembers: builder.mutation<Chat, { chatId: string; userIds: string[] }>({
      query: ({ chatId, userIds }) => ({
        url: `/chats/${chatId}/members`,
        method: "POST",
        data: { user_ids: userIds },
      }),
      invalidatesTags: (_result, _error, { chatId }) => [
        { type: "Chat", id: "LIST" },
        { type: "Chat", id: chatId },
      ],
    }),
    removeGroupMember: builder.mutation<{ ok: boolean; chat: Chat }, { chatId: string; userId: string }>({
      query: ({ chatId, userId }) => ({
        url: `/chats/${chatId}/members/${userId}`,
        method: "DELETE",
      }),
      invalidatesTags: (_result, _error, { chatId }) => [
        { type: "Chat", id: "LIST" },
        { type: "Chat", id: chatId },
      ],
    }),
    leaveGroupChat: builder.mutation<{ ok: boolean }, string>({
      query: (chatId) => ({ url: `/chats/${chatId}/leave`, method: "POST", data: {} }),
      invalidatesTags: (_result, _error, chatId) => [
        { type: "Chat", id: "LIST" },
        { type: "Chat", id: chatId },
      ],
    }),
    promoteGroupAdmin: builder.mutation<Chat, { chatId: string; userId: string }>({
      query: ({ chatId, userId }) => ({
        url: `/chats/${chatId}/admins/${userId}`,
        method: "POST",
        data: {},
      }),
      invalidatesTags: (_result, _error, { chatId }) => [
        { type: "Chat", id: "LIST" },
        { type: "Chat", id: chatId },
      ],
    }),
    demoteGroupAdmin: builder.mutation<Chat, { chatId: string; userId: string }>({
      query: ({ chatId, userId }) => ({
        url: `/chats/${chatId}/admins/${userId}`,
        method: "DELETE",
      }),
      invalidatesTags: (_result, _error, { chatId }) => [
        { type: "Chat", id: "LIST" },
        { type: "Chat", id: chatId },
      ],
    }),
    joinGroupByInvite: builder.mutation<Chat, string>({
      query: (inviteCode) => ({
        url: `/chats/join/${inviteCode}`,
        method: "POST",
        data: {},
      }),
      invalidatesTags: [{ type: "Chat", id: "LIST" }],
    }),
    getActiveChatCall: builder.query<ChatCall | null, string>({
      query: (chatId) => ({ url: `/chats/${chatId}/calls/active` }),
      providesTags: (_result, _error, chatId) => [{ type: "Chat", id: `${chatId}:call` }],
    }),
    startChatCall: builder.mutation<ChatCall, { chatId: string; mode: "voice" | "video" }>({
      query: ({ chatId, mode }) => ({
        url: `/chats/${chatId}/calls`,
        method: "POST",
        data: { mode },
      }),
      invalidatesTags: (_result, _error, { chatId }) => [
        { type: "Chat", id: chatId },
        { type: "Chat", id: `${chatId}:call` },
      ],
    }),
    respondChatCall: builder.mutation<ChatCall, { callId: string; accept: boolean; chatId: string }>({
      query: ({ callId, accept }) => ({
        url: `/calls/${callId}/respond`,
        method: "POST",
        data: { accept },
      }),
      invalidatesTags: (_result, _error, { chatId }) => [
        { type: "Chat", id: chatId },
        { type: "Chat", id: `${chatId}:call` },
      ],
    }),
    endChatCall: builder.mutation<ChatCall, { callId: string; chatId: string }>({
      query: ({ callId }) => ({
        url: `/calls/${callId}/end`,
        method: "POST",
        data: {},
      }),
      invalidatesTags: (_result, _error, { chatId }) => [
        { type: "Chat", id: chatId },
        { type: "Chat", id: `${chatId}:call` },
      ],
    }),
    getChatCallStreamAccess: builder.query<StageStreamAccess, string>({
      query: (callId) => ({ url: `/calls/${callId}/stream-access` }),
      providesTags: (_result, _error, callId) => [{ type: "Chat", id: `${callId}:call-stream` }],
    }),
    sendMessage: builder.mutation<
      ChatMessage,
      {
        chatId: string;
        text: string;
        attachments?: ChatMessage["attachments"];
        reply_to_message_id?: string | null;
        reply_to_message?: ChatMessage["reply_to_message"] | null;
        mentioned_user_ids?: string[];
        shared?: ChatMessage["shared"] | null;
        shared_preview?: ChatMessage["shared_preview"] | null;
        e2ee_enabled?: boolean;
        e2ee_payload?: Record<string, any> | null;
      }
    >({
      async queryFn(args, apiContext, _extraOptions, baseQuery) {
        try {
          const state = apiContext.getState() as any;
          const user = (state.auth?.user ?? null) as User | null;
          let e2eePayload = args.e2ee_payload ?? null;
          let e2eeEnabled = Boolean(args.e2ee_enabled && e2eePayload);

          if (!e2eePayload && user && args.text.trim()) {
            let chat = apiSlice.endpoints.getChat.select(args.chatId)(state)?.data as Chat | undefined;
            if (!chat) {
              const chatResult = await baseQuery({ url: `/chats/${args.chatId}` });
              if ("data" in chatResult) {
                chat = chatResult.data as Chat;
              }
            }
            if (chat?.type === "dm") {
              e2eePayload = await buildEncryptedDmPayload({ user, chat, text: args.text.trim() });
              e2eeEnabled = Boolean(e2eePayload);
            }
          }

          const result = await baseQuery({
            url: `/chats/${args.chatId}/messages`,
            method: "POST",
            data: {
              text: args.text,
              attachments: args.attachments ?? [],
              reply_to_message_id: args.reply_to_message_id ?? null,
              mentioned_user_ids: args.mentioned_user_ids ?? [],
              shared: args.shared ?? null,
              e2ee_enabled: e2eeEnabled,
              e2ee_payload: e2eePayload,
            },
          });
          return result as { data: ChatMessage } | { error: ApiError };
        } catch (error: any) {
          return {
            error: {
              status: 400,
              message: error?.message ?? "Encrypted send failed",
            },
          };
        }
      },
      async onQueryStarted(args, { dispatch, getState, queryFulfilled }) {
        const user = ((getState() as any).auth?.user ?? null) as User | null;
        const optimistic = createOptimisticMessage(args, user);
        const patch = dispatch(
          apiSlice.util.updateQueryData("getChatMessages", args.chatId, (draft) => {
            draft.items.push(optimistic);
          })
        );
        await mergeCachedMessage(args.chatId, optimistic, user?.user_id);
        try {
          const { data } = await queryFulfilled;
          dispatch(
            apiSlice.util.updateQueryData("getChatMessages", args.chatId, (draft) => {
              const index = draft.items.findIndex((message) => message.message_id === optimistic.message_id);
              if (index >= 0) {
                draft.items[index] = data;
              } else {
                draft.items.push(data);
              }
            })
          );
          await mergeCachedMessage(args.chatId, data, user?.user_id);
        } catch {
          patch.undo();
        }
      },
      invalidatesTags: (_result, _error, { chatId }) => [
        { type: "Chat", id: "LIST" },
        { type: "Chat", id: chatId },
        { type: "Chat", id: `${chatId}:messages` },
      ],
    }),
    deleteMessage: builder.mutation<{ ok: boolean }, { chatId: string; messageId: string; forEveryone?: boolean }>({
      query: ({ chatId, messageId, forEveryone = false }) => ({
        url: `/chats/${chatId}/messages/${messageId}`,
        method: "DELETE",
        data: { for_everyone: forEveryone },
      }),
      invalidatesTags: (_result, _error, { chatId }) => [
        { type: "Chat", id: "LIST" },
        { type: "Chat", id: chatId },
        { type: "Chat", id: `${chatId}:messages` },
      ],
    }),
    consumeViewOnceMessage: builder.mutation<ChatMessage, { chatId: string; messageId: string; attachmentIndex: number }>({
      query: ({ chatId, messageId, attachmentIndex }) => ({
        url: `/chats/${chatId}/messages/${messageId}/view-once`,
        method: "POST",
        data: { attachment_index: attachmentIndex },
      }),
      invalidatesTags: (_result, _error, { chatId }) => [
        { type: "Chat", id: chatId },
        { type: "Chat", id: `${chatId}:messages` },
      ],
    }),
    forwardMessage: builder.mutation<
      ChatMessage,
      { chatId: string; sourceChatId: string; messageId: string; note?: string }
    >({
      query: ({ chatId, sourceChatId, messageId, note = "" }) => ({
        url: `/chats/${chatId}/messages/forward`,
        method: "POST",
        data: { source_chat_id: sourceChatId, message_id: messageId, note },
      }),
      invalidatesTags: (_result, _error, { chatId }) => [
        { type: "Chat", id: "LIST" },
        { type: "Chat", id: chatId },
        { type: "Chat", id: `${chatId}:messages` },
      ],
    }),
    markMessagesRead: builder.mutation<{ ok: boolean }, { chatId: string; messageIds?: string[] }>({
      query: ({ chatId, messageIds = [] }) => ({
        url: `/chats/${chatId}/read`,
        method: "POST",
        data: { message_ids: messageIds },
      }),
    }),
    archiveChat: builder.mutation<{ ok: boolean }, string>({
      query: (chatId) => ({ url: `/chats/${chatId}/archive`, method: "POST", data: {} }),
      invalidatesTags: (_result, _error, chatId) => [
        { type: "Chat", id: "LIST" },
        { type: "Chat", id: chatId },
      ],
    }),
    unarchiveChat: builder.mutation<{ ok: boolean }, string>({
      query: (chatId) => ({ url: `/chats/${chatId}/archive`, method: "DELETE", data: {} }),
      invalidatesTags: (_result, _error, chatId) => [
        { type: "Chat", id: "LIST" },
        { type: "Chat", id: chatId },
      ],
    }),
    getLiveFeed: builder.query<LiveSession[], void>({
      query: () => ({ url: "/live" }),
      providesTags: (result) => [
        { type: "Live", id: "LIST" },
        ...(result?.map((live) => ({ type: "Live" as const, id: live.live_id })) ?? []),
      ],
    }),
    getLiveSession: builder.query<LiveSession, string>({
      query: (liveId) => ({ url: `/live/${liveId}` }),
      providesTags: (_result, _error, liveId) => [{ type: "Live", id: liveId }],
    }),
    getUserActiveLive: builder.query<LiveSession | null, string>({
      query: (userId) => ({ url: `/live/user/${userId}/active` }),
      providesTags: (_result, _error, userId) => [{ type: "Live", id: `user:${userId}` }],
    }),
    getLiveStreamAccess: builder.query<StageStreamAccess, string>({
      query: (liveId) => ({ url: `/live/${liveId}/stream-access` }),
      providesTags: (_result, _error, liveId) => [{ type: "Live", id: `${liveId}:stream` }],
    }),
    startLive: builder.mutation<LiveSession, { title?: string; topic?: string; cover_image?: string | null; comments_enabled?: boolean }>({
      query: (body) => ({ url: "/live/start", method: "POST", data: body }),
      invalidatesTags: (_result, _error, _body) => [
        { type: "Live", id: "LIST" },
        { type: "Live", id: "MINE" },
      ],
    }),
    endLive: builder.mutation<LiveSession, string>({
      query: (liveId) => ({ url: `/live/${liveId}/end`, method: "POST", data: {} }),
      invalidatesTags: (_result, _error, liveId) => [
        { type: "Live", id: "LIST" },
        { type: "Live", id: liveId },
      ],
    }),
    getLiveGuestRequests: builder.query<User[], string>({
      query: (liveId) => ({ url: `/live/${liveId}/guest-requests` }),
      providesTags: (_result, _error, liveId) => [{ type: "Live", id: `${liveId}:guests` }],
    }),
    requestLiveGuest: builder.mutation<{ ok: boolean; status: string }, string>({
      query: (liveId) => ({ url: `/live/${liveId}/guest-request`, method: "POST", data: {} }),
      invalidatesTags: (_result, _error, liveId) => [{ type: "Live", id: `${liveId}:guests` }],
    }),
    respondLiveGuestRequest: builder.mutation<
      { ok: boolean; status: string; guest_users: User[] },
      { liveId: string; userId: string; accept: boolean }
    >({
      query: ({ liveId, userId, accept }) => ({
        url: `/live/${liveId}/guest-requests/${userId}/respond`,
        method: "POST",
        data: { accept },
      }),
      invalidatesTags: (_result, _error, { liveId }) => [
        { type: "Live", id: `${liveId}:guests` },
        { type: "Live", id: liveId },
      ],
    }),
    getLiveStagesPage: builder.query<PaginatedResponse<StageSession>, { offset?: number; limit?: number } | void>({
      query: (arg) => ({
        url: "/stage/live",
        params: { offset: arg?.offset ?? 0, limit: arg?.limit ?? 12 },
      }),
      transformResponse: (response: unknown) => asPaginatedResponse<StageSession>(response),
      providesTags: (result) => [
        { type: "Stage", id: "LIVE" },
        ...(result?.items?.map((session) => ({ type: "Stage" as const, id: session.stage_id })) ?? []),
      ],
    }),
    getLiveStages: builder.query<StageSession[], void>({
      query: () => ({ url: "/stage/live" }),
      transformResponse: (response: unknown) => asPaginatedResponse<StageSession>(response).items,
      providesTags: (result) => [
        { type: "Stage", id: "LIVE" },
        ...(result?.map((session) => ({ type: "Stage" as const, id: session.stage_id })) ?? []),
      ],
    }),
    getMyStagesPage: builder.query<PaginatedResponse<StageSession>, { offset?: number; limit?: number } | void>({
      query: (arg) => ({
        url: "/stage/my",
        params: { offset: arg?.offset ?? 0, limit: arg?.limit ?? 12 },
      }),
      transformResponse: (response: unknown) => asPaginatedResponse<StageSession>(response),
      providesTags: (result) => [
        { type: "Stage", id: "MINE" },
        ...(result?.items?.map((session) => ({ type: "Stage" as const, id: session.stage_id })) ?? []),
      ],
    }),
    getMyStages: builder.query<StageSession[], void>({
      query: () => ({ url: "/stage/my" }),
      transformResponse: (response: unknown) => asPaginatedResponse<StageSession>(response).items,
      providesTags: (result) => [
        { type: "Stage", id: "MINE" },
        ...(result?.map((session) => ({ type: "Stage" as const, id: session.stage_id })) ?? []),
      ],
    }),
    getUserStagesPage: builder.query<PaginatedResponse<StageSession>, { userId: string; offset?: number; limit?: number }>({
      query: ({ userId, offset = 0, limit = 12 }) => ({
        url: `/stage/user/${userId}`,
        params: { offset, limit },
      }),
      transformResponse: (response: unknown) => asPaginatedResponse<StageSession>(response),
      providesTags: (result, _error, { userId }) => [
        { type: "Stage", id: `user:${userId}` },
        ...(result?.items?.map((session) => ({ type: "Stage" as const, id: session.stage_id })) ?? []),
      ],
    }),
    getStageByCode: builder.query<StageSession, string>({
      query: (code) => ({ url: `/stage/code/${code}` }),
      providesTags: (_result, _error, code) => [{ type: "StageCode", id: code }],
    }),
    getStage: builder.query<StageSession, string>({
      query: (stageId) => ({ url: `/stage/${stageId}` }),
      providesTags: (_result, _error, stageId) => [{ type: "Stage", id: stageId }],
    }),
    getStageStreamAccess: builder.query<StageStreamAccess, string>({
      query: (stageId) => ({ url: `/stage/${stageId}/stream-access` }),
    }),
    respondToStageInvite: builder.mutation<StageSession, { stageId: string; accept: boolean }>({
      query: ({ stageId, accept }) => ({
        url: `/stage/${stageId}/respond`,
        method: "POST",
        data: { accept },
      }),
      invalidatesTags: (_result, _error, { stageId }) => [
        { type: "Stage", id: "LIVE" },
        { type: "Stage", id: "MINE" },
        { type: "Stage", id: stageId },
        { type: "Activity", id: "LIST" },
      ],
    }),
    startStageNow: builder.mutation<StageSession, string>({
      query: (stageId) => ({
        url: `/stage/${stageId}/start-now`,
        method: "POST",
        data: {},
      }),
      invalidatesTags: (_result, _error, stageId) => [
        { type: "Stage", id: "LIVE" },
        { type: "Stage", id: "MINE" },
        { type: "Stage", id: stageId },
        { type: "Activity", id: "LIST" },
      ],
    }),
    rateStage: builder.mutation<
      StageSession,
      { stageId: string; targetUserId: string; score?: number; reaction?: string }
    >({
      query: ({ stageId, targetUserId, score, reaction }) => ({
        url: `/stage/${stageId}/rate`,
        method: "POST",
        data: { target_user_id: targetUserId, score, reaction },
      }),
      invalidatesTags: (_result, _error, { stageId }) => [{ type: "Stage", id: stageId }],
    }),
    endStage: builder.mutation<StageSession, string>({
      query: (stageId) => ({
        url: `/stage/${stageId}/end`,
        method: "POST",
        data: {},
      }),
      invalidatesTags: (_result, _error, stageId) => [
        { type: "Stage", id: "LIVE" },
        { type: "Stage", id: "MINE" },
        { type: "Stage", id: stageId },
        { type: "Activity", id: "LIST" },
      ],
    }),
  }),
});

export const {
  useAddMetricMutation,
  useAddPostCommentMutation,
  useAddWorkoutMutation,
  useArchivePostMutation,
  useArchiveChatMutation,
  useClearChatMutation,
  useConsumeViewOnceMessageMutation,
  useDeleteCommentMutation,
  useDeleteMessageMutation,
  useEndStageMutation,
  useGetActivityQuery,
  useGetChatMessagesQuery,
  useGetChatLibraryQuery,
  useGetGroupInviteLinkQuery,
  useGetIncomingMessageRequestsQuery,
  useGetChatQuery,
  useGetChatsQuery,
  useGetActiveChatCallQuery,
  useGetChatCallStreamAccessQuery,
  useGetChallengesQuery,
  useGetCommunitiesQuery,
  useGetDiscoverInsightsQuery,
  useGetFeedQuery,
  useGetFeedPageQuery,
  useGetFollowRequestsQuery,
  useGetLeaderboardQuery,
  useGetLiveFeedQuery,
  useGetLiveGuestRequestsQuery,
  useGetLiveRoomAnalyticsQuery,
  useGetLiveSessionQuery,
  useGetLiveStreamAccessQuery,
  useGetLiveStagesQuery,
  useGetLiveStagesPageQuery,
  useGetMetricsQuery,
  useGetMetricsPageQuery,
  useGetMetricsSummaryQuery,
  useGetMomentArchiveQuery,
  useGetMomentHighlightsQuery,
  useGetMomentsQuery,
  useGetMyChallengesQuery,
  useGetCommentReactionUsersQuery,
  useGetPostCommentsQuery,
  useGetPostCommentsPageQuery,
  useGetPostReactionUsersQuery,
  useGetPostQuery,
  useGetSuggestedProfilesQuery,
  useGetSavedPostsQuery,
  useGetSavedPostsPageQuery,
  useGetMutualCrewQuery,
  useGetMyStagesQuery,
  useGetMyStagesPageQuery,
  useGetStageByCodeQuery,
  useGetStageQuery,
  useGetStageStreamAccessQuery,
  useGetUserPostsPageQuery,
  useGetUserStagesPageQuery,
  useGetWorkoutsQuery,
  useGetWorkoutsPageQuery,
  useGetWorkoutsSummaryQuery,
  useGetUserActiveLiveQuery,
  useGetActivityPageQuery,
  useJoinChallengeMutation,
  useLazyGetStageByCodeQuery,
  useMarkActivityReadMutation,
  useMarkAllActivityReadMutation,
  useMarkMessagesReadMutation,
  useAddGroupMembersMutation,
  useCreateMomentHighlightMutation,
  useUpdateMomentHighlightMutation,
  useDeleteMomentHighlightMutation,
  useDeletePostMutation,
  useRateStageMutation,
  useReactToCommentMutation,
  useReactToPostMutation,
  useReportCommentMutation,
  useRequestLiveGuestMutation,
  useRespondLiveGuestRequestMutation,
  useRespondFollowRequestMutation,
  useRespondMessageRequestMutation,
  useRespondToStageInviteMutation,
  useSavePostMutation,
  useSharePostMutation,
  useSearchUsersQuery,
  useRefreshGroupInviteLinkMutation,
  useUpdateGroupChatMutation,
  useUpdateChatPreferencesMutation,
  usePromoteGroupAdminMutation,
  useDemoteGroupAdminMutation,
  useRemoveGroupMemberMutation,
  useLeaveGroupChatMutation,
  useSendMessageMutation,
  useJoinGroupByInviteMutation,
  useStartChatCallMutation,
  useRespondChatCallMutation,
  useEndChatCallMutation,
  useSendMessageRequestMutation,
  useStartLiveMutation,
  useStartStageNowMutation,
  useUnarchiveChatMutation,
  useUnsavePostMutation,
  useUpdateCommentMutation,
  useForwardMessageMutation,
  useEndLiveMutation,
} = apiSlice;
