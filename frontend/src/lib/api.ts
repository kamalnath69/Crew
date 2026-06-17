import axios from "axios";
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";

const rawBaseUrl = process.env.EXPO_PUBLIC_BACKEND_URL?.trim();
export const BASE_URL = rawBaseUrl?.replace(/\/+$/, "") ?? "";
let authFailureHandler: (() => void | Promise<void>) | null = null;

const storage = {
  async getItem(key: string) {
    if (Platform.OS === "web") return AsyncStorage.getItem(key);
    try {
      return await SecureStore.getItemAsync(key);
    } catch {
      return AsyncStorage.getItem(key);
    }
  },
  async setItem(key: string, value: string) {
    if (Platform.OS === "web") return AsyncStorage.setItem(key, value);
    try {
      await SecureStore.setItemAsync(key, value);
    } catch {
      await AsyncStorage.setItem(key, value);
    }
  },
  async removeItem(key: string) {
    if (Platform.OS === "web") return AsyncStorage.removeItem(key);
    try {
      await SecureStore.deleteItemAsync(key);
    } catch {
      await AsyncStorage.removeItem(key);
    }
  },
};

export const tokenStore = {
  get: () => storage.getItem("sm_token"),
  set: (v: string) => storage.setItem("sm_token", v),
  clear: () => storage.removeItem("sm_token"),
};

export const api = axios.create({
  baseURL: BASE_URL ? `${BASE_URL}/api` : undefined,
  timeout: 20000,
});

export const WS_BASE_URL = BASE_URL
  ? BASE_URL.replace(/^http:\/\//, "ws://").replace(/^https:\/\//, "wss://")
  : "";

export function setAuthFailureHandler(handler: (() => void | Promise<void>) | null) {
  authFailureHandler = handler;
}

api.interceptors.request.use(async (config) => {
  if (!BASE_URL) {
    throw new Error(
      "Missing EXPO_PUBLIC_BACKEND_URL. Set it in frontend/.env and restart Expo with 'npx expo start -c'."
    );
  }
  const token = await tokenStore.get();
  if (token) {
    config.headers = config.headers ?? {};
    (config.headers as any).Authorization = `Bearer ${token}`;
  }
  config.headers = config.headers ?? {};
  (config.headers as any)["X-App-Platform"] = Platform.OS;
  return config;
});

api.interceptors.response.use(
  (response) => response,
  async (error) => {
    if (error?.response?.status === 401 && authFailureHandler) {
      await authFailureHandler();
    }
    return Promise.reject(error);
  }
);

export type User = {
  user_id: string;
  email: string;
  email_verified?: boolean;
  two_factor_enabled?: boolean;
  username: string;
  name: string;
  phone?: string;
  avatar: string;
  bio: string;
  pronouns: string;
  location: string;
  website: string;
  social_links: SocialLinks;
  profile_visibility?: {
    show_click_count: boolean;
    show_crew_count: boolean;
    show_following_count: boolean;
    show_wins_count: boolean;
    show_rating_count: boolean;
    show_points_count?: boolean;
    show_bio: boolean;
    show_goals: boolean;
    show_location: boolean;
    show_website: boolean;
    show_trainer_badge: boolean;
    show_highlights: boolean;
  };
  goals: string[];
  is_trainer: boolean;
  account_type?: "personal" | "creator" | "business";
  profile_category?: string;
  verified_profile?: boolean;
  chat_public_key?: string;
  tier: "Beginner" | "Intermediate" | "Advanced" | "Elite";
  rating: string;
  points?: string;
  wins: string;
  crew_count: string;
  following_count: string;
  profile_reaction_counts?: Record<string, string>;
  profile_total_reactions?: string;
  user_profile_reaction?: string | null;
  is_private?: boolean;
  is_following?: boolean;
  has_requested_follow?: boolean;
  is_crew_mate?: boolean;
};

export type PaginatedResponse<T> = {
  items: T[];
  offset: number;
  next_offset: number;
  has_more: boolean;
  total: number;
};

export const EMPTY_SOCIAL_LINKS: SocialLinks = {
  instagram: "",
  tiktok: "",
  youtube: "",
  x: "",
};

export function normalizeUser(user: User): User {
  return {
    ...user,
    email_verified: Boolean(user.email_verified),
    two_factor_enabled: Boolean(user.two_factor_enabled),
    avatar: user.avatar ?? "",
    bio: user.bio ?? "",
    pronouns: user.pronouns ?? "",
    location: user.location ?? "",
    website: user.website ?? "",
    phone: user.phone ?? "",
    goals: Array.isArray(user.goals) ? user.goals : [],
    rating: `${(user as any).rating ?? user.points ?? 0}`,
    wins: `${user.wins ?? 0}`,
    crew_count: `${user.crew_count ?? 0}`,
    following_count: `${user.following_count ?? 0}`,
    profile_visibility: {
      show_click_count: true,
      show_crew_count: true,
      show_following_count: true,
      show_wins_count: true,
      show_rating_count: true,
      show_points_count: true,
      show_bio: true,
      show_goals: true,
      show_location: true,
      show_website: true,
      show_trainer_badge: true,
      show_highlights: true,
      ...(user.profile_visibility ?? {}),
    },
    account_type: (user.account_type as any) ?? "personal",
    profile_category: user.profile_category ?? "",
    verified_profile: Boolean(user.verified_profile),
    chat_public_key: user.chat_public_key ?? "",
    is_private: Boolean(user.is_private),
    is_crew_mate: Boolean(user.is_crew_mate),
    has_requested_follow: Boolean(user.has_requested_follow),
    profile_reaction_counts: user.profile_reaction_counts ?? {
      thumbs_up: "0",
      heart: "0",
      fire: "0",
      beast_mode: "0",
    },
    profile_total_reactions: `${user.profile_total_reactions ?? 0}`,
    user_profile_reaction: user.user_profile_reaction ?? null,
    social_links: {
      ...EMPTY_SOCIAL_LINKS,
      ...(user.social_links ?? {}),
    },
  };
}

export type Post = {
  post_id: string;
  user_id: string;
  media_url: string;
  caption: string;
  title?: string;
  body?: string;
  hashtags: string[];
  type: "post" | "reel" | "article" | "story";
  media_kind?: "image" | "video" | "article";
  author: User;
  tagged_users?: User[];
  reaction_counts: Record<string, string>;
  total_reactions: string;
  user_reaction: string | null;
  comment_count: string;
  save_count: string;
  share_count: string;
  comments_enabled?: boolean;
  hide_reaction_counts?: boolean;
  hide_share_count?: boolean;
  is_saved: boolean;
  is_archived?: boolean;
  archived_at?: string | null;
  is_active_story?: boolean;
  created_at: string | null;
};

export type MomentHighlight = {
  highlight_id: string;
  user_id: string;
  title: string;
  moment_ids: string[];
  moments: Post[];
  cover_moment: Post | null;
  created_at: string | null;
  updated_at: string | null;
};

export type SuggestedProfile = User & {
  mutual_count: number;
};

export type ReactionViewer = {
  user: User;
  reaction: "thumbs_up" | "heart" | "fire" | "beast_mode";
  is_crew_mate: boolean;
};

export type PostReactionPage = PaginatedResponse<ReactionViewer> & {
  reaction_counts: Record<string, string>;
};

export type PostComment = {
  comment_id: string;
  post_id: string;
  user_id: string;
  text: string;
  created_at: string;
  edited_at?: string | null;
  author: User | null;
  parent_comment_id?: string | null;
  mentioned_users?: User[];
  reaction_counts: Record<string, string>;
  total_reactions: string;
  user_reaction: string | null;
  replies?: PostComment[];
};

export type FollowRequest = {
  request_id: string;
  requester_id: string;
  target_id: string;
  status: "pending" | "accepted" | "declined";
  created_at: string;
  requester: User | null;
};

export type ActivityNotification = {
  notification_id: string;
  user_id: string;
  type:
    | "follow_request"
    | "follow_started"
    | "follow_accepted"
    | "post_reaction"
    | "post_comment"
    | "post_tag"
    | "comment_reply"
    | "comment_mention"
    | "comment_reaction"
    | "stage_invite"
    | "stage_accept"
    | "stage_decline"
    | "stage_live"
    | "stage_result";
  actor_id?: string | null;
  actor?: User | null;
  post_id?: string | null;
  stage_id?: string | null;
  request_id?: string | null;
  comment_text?: string;
  message?: string;
  is_read: boolean;
  created_at: string;
};

export type StageStreamAccess = {
  enabled: boolean;
  reason?: string;
  app_id?: string;
  channel: string;
  uid?: number;
  token?: string;
  role: "host" | "audience";
  expires_at?: number;
};

export type MetricEntry = {
  metric_id: string;
  user_id: string;
  weight_kg?: number | null;
  body_fat?: number | null;
  muscle_mass?: number | null;
  note?: string;
  created_at: string;
};

export type WorkoutExercise = {
  name: string;
  sets?: number;
  reps?: number;
  weight?: number;
};

export type WorkoutEntry = {
  workout_id: string;
  user_id: string;
  name: string;
  exercises: WorkoutExercise[];
  duration_min: number;
  calories: number;
  note: string;
  created_at: string;
};

export type Challenge = {
  challenge_id: string;
  title: string;
  description: string;
  category: string;
  metric_type: string;
  goal_value: number;
  duration_days: number;
  reward_points: number;
  difficulty: string;
  banner: string;
  is_active: boolean;
  joined: boolean;
  joined_at?: string | null;
  progress_value: number;
  progress_ratio: number;
  completed: boolean;
  reward_claimed: boolean;
};

export type LeaderboardUser = User & {
  rank: number;
  weekly_score?: number;
  weekly_workouts?: number;
  weekly_stage_wins?: number;
};

export type DiscoverInsights = {
  highlights: {
    active_streak_days: number;
    workouts_this_week: number;
    latest_weight_kg?: number | null;
    joined_challenges: number;
  };
  ai_brief?: {
    summary: string;
    energy_score: number;
    focus_tags: string[];
    smart_actions: Array<{
      title: string;
      body: string;
      route: string;
    }>;
  };
  user_reasons?: Record<string, string>;
  challenge_reasons?: Record<string, string>;
  community_reasons?: Record<string, string>;
  recommended_users: User[];
  trainer_spotlight: User[];
  rival_spotlight: User[];
  trending_communities: Community[];
  leaderboard_preview: LeaderboardUser[];
  challenge_preview: Challenge[];
};

export type LeaderboardPayload = {
  overall: LeaderboardUser[];
  weekly: LeaderboardUser[];
  me?: LeaderboardUser | null;
};

export type MetricsSummary = {
  latest_entry?: MetricEntry | null;
  previous_entry?: MetricEntry | null;
  entries_count: number;
  entries_last_30_days: number;
  logging_streak_days: number;
  ai_insights?: {
    momentum_score: number;
    consistency_score: number;
    summary: string;
    wins: string[];
    recommendations: string[];
    risk_flags: Array<{
      title: string;
      detail: string;
      severity: "low" | "medium" | "high";
    }>;
    next_milestone: string;
  };
  change_since_start: {
    weight_kg?: number | null;
    body_fat?: number | null;
    muscle_mass?: number | null;
  };
  change_since_previous: {
    weight_kg?: number | null;
    body_fat?: number | null;
    muscle_mass?: number | null;
  };
  timeline: {
    label: string;
    weight_kg?: number | null;
    body_fat?: number | null;
    muscle_mass?: number | null;
  }[];
};

export type WorkoutsSummary = {
  totals: {
    sessions: number;
    minutes: number;
    calories: number;
    streak_days: number;
  };
  weekly: {
    date: string;
    minutes: number;
    sessions: number;
  }[];
  top_focus: {
    name: string;
    count: number;
  }[];
  personal_bests: {
    name: string;
    weight: number;
  }[];
  active_challenges: Challenge[];
  recent: WorkoutEntry[];
};

export type StageSession = {
  stage_id: string;
  code: string;
  host_id: string;
  opponent_id: string;
  category: string;
  scheduled_at: string;
  duration_min: number;
  status: "pending" | "accepted" | "declined" | "live" | "ended";
  winner_id: string | null;
  host: User;
  opponent: User;
  host_avg: number;
  opponent_avg: number;
  host_raters: number;
  opponent_raters: number;
  host_reaction_counts?: Record<string, string>;
  opponent_reaction_counts?: Record<string, string>;
  host_total_reactions?: string;
  opponent_total_reactions?: string;
  user_host_reaction?: string | null;
  user_opponent_reaction?: string | null;
  comments_enabled?: boolean;
};

export type LiveSession = {
  live_id: string;
  host_id: string;
  title: string;
  topic: string;
  cover_image?: string | null;
  status: "live" | "ended";
  viewer_count: string;
  like_count: string;
  comment_count: string;
  comments_enabled?: boolean;
  started_at: string | null;
  ended_at?: string | null;
  host: User | null;
  guest_users?: User[];
  is_host?: boolean;
};

export type LiveComment = {
  comment_id: string;
  room_type: "live" | "stage";
  room_id: string;
  user_id: string;
  text: string;
  created_at: string | null;
  author: User | null;
};

export type LiveRoomAnalytics = {
  room_type: "live" | "stage";
  room_id: string;
  sample_size: number;
  audience_vibe: string;
  sentiment_score: number;
  engagement_score: number;
  top_topics: Array<{
    label: string;
    count: number;
  }>;
  audience_intents: Array<{
    label: string;
    count: number;
  }>;
  host_suggestions: string[];
  moderation_notes: string[];
  highlight_comment?: string | null;
};

export type Chat = {
  chat_id: string;
  type: "dm" | "group";
  participants: string[];
  participants_data: User[];
  display_name: string;
  display_avatar: string;
  other_user_id?: string;
  last_message: string | null;
  last_message_at: string;
  unread_count: string;
  is_archived?: boolean;
  description?: string;
  admin_ids?: string[];
  is_group_admin?: boolean;
  invite_code?: string | null;
  invite_link_expires_at?: string | null;
    settings?: {
      only_admins_can_edit: boolean;
      only_admins_can_invite: boolean;
      disappearing_hours?: number | null;
      theme_key?: string | null;
    };
  created_by: string;
  created_at: string;
};

export type MessageRequest = {
  request_id: string;
  sender_id: string;
  recipient_id: string;
  text: string;
  status: "pending" | "accepted" | "declined";
  created_at: string;
  responded_at?: string | null;
  sender?: User | null;
  recipient?: User | null;
};

export type Message = {
  message_id: string;
  sender_id: string;
  sender_name: string;
  text: string;
  attachments: MessageAttachment[];
  created_at: string | null;
};

export type MessageAttachment = {
  kind: "image" | "video" | "file" | "audio";
  url: string | null;
  name: string;
  mime_type?: string | null;
  size_bytes?: number | null;
  thumbnail_url?: string | null;
  public_id?: string | null;
  resource_type?: string | null;
  view_once?: boolean;
  view_once_consumed?: boolean;
  opened_by_user_ids?: string[];
  opened_at?: string | null;
};

export type SharedContentRef = {
  kind: "post" | "profile";
  id: string;
};

export type SharedContentPreview = {
  kind: "post" | "profile";
  id: string;
  title: string;
  subtitle?: string | null;
  image_url?: string | null;
  username?: string | null;
};

export type ChatMessage = {
  message_id: string;
  chat_id: string;
  sender_id: string;
  text: string;
  e2ee_enabled?: boolean;
  e2ee_payload?: Record<string, any> | null;
  media_url: string | null;
  attachments: MessageAttachment[];
  sender?: User | null;
  mentioned_users?: User[];
  reply_to_message_id?: string | null;
  reply_to_message?: MessageReply | null;
  shared?: SharedContentRef | null;
  shared_preview?: SharedContentPreview | null;
  forwarded_from_message_id?: string | null;
  forwarded_from_chat_id?: string | null;
  forwarded_by_user_id?: string | null;
  is_deleted?: boolean;
  deleted_for_everyone?: boolean;
  deleted_at?: string | null;
  delivered_by?: string[];
  read_by: string[];
  created_at: string;
};

export type ChatMessagesPage = {
  items: ChatMessage[];
  has_more: boolean;
  next_before: string | null;
};

export type ChatLibrarySection = "media" | "files" | "shared";

export type ChatLibraryMediaItem = {
  type: "media";
  id: string;
  message_id: string;
  created_at: string | null;
  sender: User | null;
  attachment: MessageAttachment;
};

export type ChatLibraryFileItem = {
  type: "file";
  id: string;
  message_id: string;
  created_at: string | null;
  sender: User | null;
  attachment: MessageAttachment;
};

export type ChatLibrarySharedItem = {
  type: "shared";
  id: string;
  message_id: string;
  created_at: string | null;
  sender: User | null;
  preview: SharedContentPreview;
};

export type ChatLibraryItem = ChatLibraryMediaItem | ChatLibraryFileItem | ChatLibrarySharedItem;

export type ChatInviteLink = {
  chat_id: string;
  invite_code: string | null;
  expires_at: string | null;
};

export type ChatCall = {
  call_id: string;
  chat_id: string;
  mode: "voice" | "video";
  participants: string[];
  created_by: string;
  status: "ringing" | "active" | "declined" | "ended";
  answered_by_user_ids: string[];
  created_at: string | null;
  started_at: string | null;
  ended_at: string | null;
  can_join?: boolean;
  participant_count?: number;
};

export type SocialLinks = {
  instagram: string;
  tiktok: string;
  youtube: string;
  x: string;
};

export type UserSettings = {
  private_account: boolean;
  allow_dm_from_non_crew: boolean;
  show_activity_status: boolean;
  push_notifications_enabled: boolean;
  email_notifications_enabled: boolean;
  autoplay_videos: boolean;
  workout_reminders_enabled: boolean;
  login_alerts_enabled: boolean;
  discoverable_by_email: boolean;
  comment_filter_enabled: boolean;
  manual_tag_approval: boolean;
  allow_mentions_from_non_crew: boolean;
  remix_enabled: boolean;
  allow_group_invites: boolean;
  read_receipts_enabled: boolean;
  live_alerts_enabled: boolean;
  promo_alerts_enabled: boolean;
  content_sensitivity_reduced: boolean;
  focus_mode_enabled: boolean;
  daily_reminder_enabled: boolean;
  notification_limit_enabled: boolean;
  data_saver_enabled: boolean;
  high_quality_uploads_enabled: boolean;
  captions_enabled: boolean;
  reduced_motion_enabled: boolean;
  creator_tools_enabled: boolean;
  partner_content_enabled: boolean;
  quick_replies_enabled: boolean;
  linked_sharing_enabled: boolean;
  allow_post_tags: boolean;
  allow_comment_replies: boolean;
  moment_archive_enabled: boolean;
};

export type AccountStatusSummary = {
  standing: "clear" | "review";
  warning_count: number;
  restriction_count: number;
  verified_profile: boolean;
  account_type: "personal" | "creator" | "business";
  community_message: string;
};

export type TwoFactorStatus = {
  enabled: boolean;
  delivery: "email";
  email: string;
};

export type AuthSessionRecord = {
  session_id: string;
  user_id: string;
  email: string;
  auth_method: string;
  platform: string;
  device_name: string;
  user_agent: string;
  ip_address: string;
  created_at: string | null;
  last_seen_at: string | null;
  revoked_at: string | null;
  is_current: boolean;
};

export type MessageReply = {
  message_id: string;
  sender_id: string;
  sender_name: string;
  text: string;
  attachments: MessageAttachment[];
  created_at: string | null;
};

export type ChatSocketEvent =
  | { type: "message.created"; chat_id: string; message: ChatMessage }
  | { type: "message.updated"; chat_id: string; message: ChatMessage }
  | { type: "message.delivered"; chat_id: string; user_id: string; message_ids: string[] }
  | { type: "message.read"; chat_id: string; user_id: string; message_ids: string[] }
  | { type: "typing"; chat_id: string; user_id: string; is_typing: boolean }
  | { type: "chat.updated"; chat_id: string; chat: Chat }
  | { type: "call.created"; chat_id: string; call: ChatCall }
  | { type: "call.updated"; chat_id: string; call: ChatCall }
  | { type: "presence.state"; chat_id: string; online_user_ids: string[] }
  | { type: "presence.joined"; chat_id: string; user_id: string; online_user_ids: string[] }
  | { type: "presence.left"; chat_id: string; user_id: string; online_user_ids: string[] };

export type Community = {
  community_id: string;
  name: string;
  description: string;
  cover: string;
  is_public: boolean;
  members: string[];
  member_count: string;
  is_member?: boolean;
  created_by: string;
  created_at: string;
};
