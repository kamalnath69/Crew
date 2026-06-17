import AsyncStorage from "@react-native-async-storage/async-storage";
import { api, type Post, type PostComment, type User } from "./api";
import { findCachedPost, loadCachedFeed, saveCachedFeed } from "./feedCache";

const POST_CACHE_PREFIX = "sm_cache_post_";
const COMMENT_CACHE_PREFIX = "sm_cache_comments_";
const SAVED_POSTS_KEY = "sm_cache_saved_posts";
const SOCIAL_QUEUE_KEY = "sm_social_queue";
const MAX_CACHED_COMMENTS = 120;
const MAX_QUEUED_ACTIONS = 200;

type OfflineReactionAction = {
  action_id: string;
  kind: "reaction";
  postId: string;
  reaction: string;
};

type OfflineSaveAction = {
  action_id: string;
  kind: "save" | "unsave";
  postId: string;
};

type OfflineCommentAction = {
  action_id: string;
  kind: "comment";
  postId: string;
  text: string;
  tempCommentId: string;
};

export type OfflineSocialAction =
  | OfflineReactionAction
  | OfflineSaveAction
  | OfflineCommentAction;

function postCacheKey(postId: string) {
  return `${POST_CACHE_PREFIX}${postId}`;
}

function commentCacheKey(postId: string) {
  return `${COMMENT_CACHE_PREFIX}${postId}`;
}

export function isLikelyOfflineError(error: any) {
  return !error?.status && !error?.data && !error?.response?.status;
}

export async function loadCachedPost(postId: string): Promise<Post | null> {
  try {
    const raw = await AsyncStorage.getItem(postCacheKey(postId));
    if (raw) return JSON.parse(raw) as Post;
  } catch {}
  return findCachedPost(postId);
}

export async function saveCachedPost(post: Post): Promise<void> {
  try {
    await AsyncStorage.setItem(postCacheKey(post.post_id), JSON.stringify(post));
  } catch {}
}

export async function loadCachedComments(postId: string): Promise<PostComment[]> {
  try {
    const raw = await AsyncStorage.getItem(commentCacheKey(postId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export async function saveCachedComments(postId: string, comments: PostComment[]): Promise<void> {
  try {
    await AsyncStorage.setItem(commentCacheKey(postId), JSON.stringify(comments.slice(0, MAX_CACHED_COMMENTS)));
  } catch {}
}

export async function loadCachedSavedPosts(): Promise<Post[]> {
  try {
    const raw = await AsyncStorage.getItem(SAVED_POSTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export async function saveCachedSavedPosts(posts: Post[]): Promise<void> {
  try {
    await AsyncStorage.setItem(SAVED_POSTS_KEY, JSON.stringify(posts));
  } catch {}
}

async function updateCachedFeedType(type: "post" | "reel", postId: string, updater: (post: Post) => Post | null) {
  const posts = await loadCachedFeed(type);
  let changed = false;
  const next = posts
    .map((post) => {
      if (post.post_id !== postId) return post;
      changed = true;
      return updater(post);
    })
    .filter(Boolean) as Post[];
  if (changed) {
    await saveCachedFeed(type, next);
  }
}

export async function mutateCachedPost(postId: string, updater: (post: Post) => Post | null): Promise<Post | null> {
  let updated: Post | null = null;
  await Promise.all([
    updateCachedFeedType("post", postId, (post) => {
      const next = updater(post);
      if (next) updated = next;
      return next;
    }),
    updateCachedFeedType("reel", postId, (post) => {
      const next = updater(post);
      if (next) updated = next;
      return next;
    }),
  ]);

  const cachedPost = await loadCachedPost(postId);
  if (cachedPost) {
    const next = updater(cachedPost);
    updated = next;
    if (next) {
      await saveCachedPost(next);
    }
  }

  const savedPosts = await loadCachedSavedPosts();
  if (savedPosts.some((post) => post.post_id === postId)) {
    const nextSaved = savedPosts
      .map((post) => (post.post_id === postId ? updater(post) : post))
      .filter(Boolean) as Post[];
    await saveCachedSavedPosts(nextSaved);
  }
  return updated;
}

export async function cacheFetchedPosts(type: string, posts: Post[]): Promise<void> {
  await saveCachedFeed(type, posts);
  await Promise.all(posts.map((post) => saveCachedPost(post)));
}

export async function cacheSavedPosts(posts: Post[]): Promise<void> {
  await saveCachedSavedPosts(posts);
  await Promise.all(posts.map((post) => saveCachedPost(post)));
}

export async function addCachedSavedPost(post: Post): Promise<void> {
  const current = await loadCachedSavedPosts();
  const next = [post, ...current.filter((item) => item.post_id !== post.post_id)];
  await saveCachedSavedPosts(next);
}

export async function removeCachedSavedPost(postId: string): Promise<void> {
  const current = await loadCachedSavedPosts();
  await saveCachedSavedPosts(current.filter((item) => item.post_id !== postId));
}

function dedupeQueue(actions: OfflineSocialAction[]): OfflineSocialAction[] {
  const comments = actions.filter((action) => action.kind === "comment");
  const postActions = new Map<string, OfflineReactionAction | OfflineSaveAction>();
  for (const action of actions) {
    if (action.kind === "comment") continue;
    postActions.set(`${action.kind === "reaction" ? "reaction" : "save"}:${action.postId}`, action as any);
  }
  return [...comments, ...postActions.values()].slice(-MAX_QUEUED_ACTIONS);
}

export async function loadOfflineSocialQueue(): Promise<OfflineSocialAction[]> {
  try {
    const raw = await AsyncStorage.getItem(SOCIAL_QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function saveOfflineSocialQueue(queue: OfflineSocialAction[]): Promise<void> {
  try {
    await AsyncStorage.setItem(SOCIAL_QUEUE_KEY, JSON.stringify(dedupeQueue(queue)));
  } catch {}
}

export async function queueOfflineSocialAction(action: OfflineSocialAction): Promise<void> {
  const current = await loadOfflineSocialQueue();
  await saveOfflineSocialQueue([...current, action]);
}

export async function createOfflineComment(postId: string, text: string, user: User | null): Promise<PostComment> {
  return {
    comment_id: `temp_comment_${Date.now()}`,
    post_id: postId,
    user_id: user?.user_id ?? "me",
    text,
    created_at: new Date().toISOString(),
    author: user,
    parent_comment_id: null,
    mentioned_users: [],
    reaction_counts: { thumbs_up: "0", heart: "0", fire: "0", beast_mode: "0" },
    total_reactions: "0",
    user_reaction: null,
    replies: [],
  };
}

export async function addCachedComment(postId: string, comment: PostComment): Promise<void> {
  const current = await loadCachedComments(postId);
  const next = [comment, ...current.filter((item) => item.comment_id !== comment.comment_id)].slice(0, MAX_CACHED_COMMENTS);
  await saveCachedComments(postId, next);
}

export async function replaceCachedComment(postId: string, tempCommentId: string, comment: PostComment): Promise<void> {
  const current = await loadCachedComments(postId);
  const next = current.map((item) => (item.comment_id === tempCommentId ? comment : item));
  await saveCachedComments(postId, next);
}

export async function drainOfflineSocialQueue(): Promise<void> {
  const queue = await loadOfflineSocialQueue();
  if (!queue.length) return;

  const remaining: OfflineSocialAction[] = [];
  for (const action of queue) {
    try {
      if (action.kind === "reaction") {
        const response = await api.post<Post>(`/posts/${action.postId}/react`, { reaction: action.reaction });
        await mutateCachedPost(action.postId, () => response.data);
      } else if (action.kind === "save") {
        await api.post(`/posts/${action.postId}/save`);
      } else if (action.kind === "unsave") {
        await api.delete(`/posts/${action.postId}/save`);
      } else if (action.kind === "comment") {
        const response = await api.post<PostComment>(`/posts/${action.postId}/comments`, { text: action.text });
        await replaceCachedComment(action.postId, action.tempCommentId, response.data);
      }
    } catch (error) {
      if (isLikelyOfflineError(error)) {
        remaining.push(action);
        remaining.push(...queue.slice(queue.indexOf(action) + 1));
        break;
      }
    }
  }

  await saveOfflineSocialQueue(remaining);
}
