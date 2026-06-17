import React, { useState } from "react";
import { Alert, View, Text, TouchableOpacity, Image, StyleSheet, Share } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { theme, reactionMeta } from "../theme";
import { TierBadge } from "./TierBadge";
import { BASE_URL, Post } from "../lib/api";
import { useAuth } from "../lib/auth";
import { PostReactionSheet } from "./PostReactionSheet";
import { ShareToChatSheet } from "./ShareToChatSheet";
import { MediaRenderer } from "./MediaRenderer";
import {
  useArchivePostMutation,
  useDeletePostMutation,
  useReactToPostMutation,
  useSavePostMutation,
  useSharePostMutation,
  useUnsavePostMutation,
} from "../store/apiSlice";

function timeAgo(iso: string | null) {
  if (!iso) return "now";
  const diffMs = Date.now() - new Date(iso).getTime();
  const diffMin = Math.max(1, Math.floor(diffMs / 60000));
  if (diffMin < 60) return `${diffMin}m`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) return `${diffDay}d`;
  return `${Math.floor(diffDay / 7)}w`;
}

export function PostCard({ post, onUpdate }: { post: Post; onUpdate?: (p: Post) => void }) {
  const router = useRouter();
  const { user } = useAuth();
  const [shareToChatOpen, setShareToChatOpen] = useState(false);
  const [reactionSheetOpen, setReactionSheetOpen] = useState(false);
  const [reactToPost] = useReactToPostMutation();
  const [archivePost] = useArchivePostMutation();
  const [deletePost] = useDeletePostMutation();
  const [savePost, { isLoading: isSaving }] = useSavePostMutation();
  const [unsavePost, { isLoading: isUnsaving }] = useUnsavePostMutation();
  const [sharePost, { isLoading: isSharing }] = useSharePostMutation();
  const isOwner = user?.user_id === post.user_id;
  const supportsLifecycle = post.type === "post" || post.type === "reel";
  const showReactionCounts = !post.hide_reaction_counts || isOwner;
  const showShareCount = !post.hide_share_count || isOwner;
  const commentsEnabled = post.comments_enabled !== false;

  const react = async (reaction: string) => {
    try {
      const data = await reactToPost({ postId: post.post_id, reaction }).unwrap();
      onUpdate?.(data);
    } catch {}
  };

  const toggleSave = async () => {
    try {
      if (post.is_saved) {
        await unsavePost(post.post_id).unwrap();
      } else {
        await savePost(post.post_id).unwrap();
      }
    } catch {}
  };

  const shareExternally = async () => {
    try {
      const data = await sharePost(post.post_id).unwrap();
      const shareTarget = BASE_URL ? `${BASE_URL}${data.share_url}` : data.share_url;
      await Share.share({
        message: `${post.author?.name ?? "Athlete"} on Crew\n${post.caption || post.title || "Check out this entry"}\n${shareTarget}`,
      });
    } catch {}
  };

  const share = () => {
    Alert.alert("Share entry", "Where do you want to share this?", [
      { text: "Cancel", style: "cancel" },
      { text: "Send in chat", onPress: () => setShareToChatOpen(true) },
      { text: "External", onPress: shareExternally },
    ]);
  };

  const openOwnerActions = () => {
    if (!user || !supportsLifecycle) return;
    Alert.alert(post.type === "reel" ? "Clip options" : "Click options", "Manage this entry.", [
      { text: "Cancel", style: "cancel" },
      {
        text: post.is_archived ? "Unarchive" : "Archive",
        onPress: async () => {
          try {
            const updated = await archivePost({
              postId: post.post_id,
              archived: !post.is_archived,
              userId: user.user_id,
            }).unwrap();
            onUpdate?.(updated);
          } catch (error: any) {
            Alert.alert("Couldn't update entry", error?.data?.detail ?? "Please try again.");
          }
        },
      },
      {
        text: "Delete permanently",
        style: "destructive",
        onPress: () =>
          Alert.alert(
            "Delete permanently?",
            `This ${post.type === "reel" ? "clip" : "click"} will be removed forever and cannot be recovered.`,
            [
              { text: "Cancel", style: "cancel" },
              {
                text: "Delete",
                style: "destructive",
                onPress: async () => {
                  try {
                    await deletePost({ postId: post.post_id, userId: user.user_id }).unwrap();
                  } catch (error: any) {
                    Alert.alert("Couldn't delete entry", error?.data?.detail ?? "Please try again.");
                  }
                },
              },
            ]
          ),
      },
    ]);
  };

  return (
    <View style={styles.card} testID={`post-card-${post.post_id}`}>
      <View style={styles.header}>
        <TouchableOpacity
          style={styles.headerIdentity}
          onPress={() => router.push(`/profile/${post.user_id}` as any)}
          testID={`post-author-${post.post_id}`}
        >
          <Image source={{ uri: post.author?.avatar }} style={styles.avatar} />
          <View style={{ flex: 1 }}>
            <View style={styles.nameRow}>
              <Text style={styles.name}>{post.author?.name}</Text>
              {post.author && <TierBadge tier={post.author.tier} compact />}
              {!!post.is_archived && <Text style={styles.archivedBadge}>ARCHIVED</Text>}
            </View>
            <Text style={styles.username}>
              @{post.author?.username} | {post.type === "reel" ? "Clip" : post.type === "article" ? "Article" : post.type === "story" ? "Moment" : "Click"} | {timeAgo(post.created_at)}
            </Text>
          </View>
        </TouchableOpacity>
        {isOwner && supportsLifecycle && (
          <TouchableOpacity style={styles.moreBtn} onPress={openOwnerActions}>
            <Ionicons name="ellipsis-horizontal" size={18} color={theme.text} />
          </TouchableOpacity>
        )}
      </View>

      <MediaRenderer post={post} style={styles.media} />

      {!!post.title && <Text style={styles.articleTitle}>{post.title}</Text>}
      {!!post.caption && post.type !== "article" && <Text style={styles.caption}>{post.caption}</Text>}
      {!!post.body && post.type === "article" && (
        <Text style={styles.articleBody} numberOfLines={5}>{post.body}</Text>
      )}
      {!!post.hashtags?.length && (
        <View style={styles.hashtagRow}>
          {post.hashtags.slice(0, 4).map((tag) => (
            <TouchableOpacity
              key={tag}
              style={styles.hashtagChip}
              onPress={() => router.push({ pathname: "/discover", params: { q: tag } } as any)}
            >
              <Text style={styles.hashtagText}>#{tag}</Text>
            </TouchableOpacity>
          ))}
        </View>
      )}
      {!!post.tagged_users?.length && (
        <View style={styles.tagRow}>
          {post.tagged_users.slice(0, 4).map((taggedUser) => (
            <TouchableOpacity
              key={taggedUser.user_id}
              style={styles.tagChip}
              onPress={() => router.push(`/profile/${taggedUser.user_id}` as any)}
            >
              <Ionicons name="at" size={12} color={theme.secondary} />
              <Text style={styles.tagText}>{taggedUser.username}</Text>
            </TouchableOpacity>
          ))}
        </View>
      )}

      {(!showReactionCounts || !commentsEnabled || !showShareCount) && (
        <View style={styles.metaRow}>
          {!showReactionCounts && <Text style={styles.metaText}>Reactions hidden</Text>}
          {!showReactionCounts && (!commentsEnabled || !showShareCount) ? <Text style={styles.metaDot}>|</Text> : null}
          {!commentsEnabled && <Text style={styles.metaText}>Comments off</Text>}
          {!commentsEnabled && !showShareCount ? <Text style={styles.metaDot}>|</Text> : null}
          {!showShareCount && <Text style={styles.metaText}>Shares hidden</Text>}
        </View>
      )}

      <View style={styles.reactions}>
        {reactionMeta.map((r) => {
          const active = post.user_reaction === r.key;
          const count = post.reaction_counts?.[r.key] ?? 0;
          return (
            <TouchableOpacity
              key={r.key}
              onPress={() => react(r.key)}
              style={[styles.reactBtn, active && { backgroundColor: r.color + "26", borderColor: r.color }]}
              testID={`reaction-${r.key}-${post.post_id}`}
            >
              <Ionicons name={r.icon as any} size={18} color={active ? r.color : theme.textSecondary} />
              {showReactionCounts ? (
                <Text style={[styles.reactCount, { color: active ? r.color : theme.textSecondary }]}>
                  {post.reaction_counts?.[r.key] ?? count}
                </Text>
              ) : null}
            </TouchableOpacity>
          );
        })}
        <TouchableOpacity
          onPress={() => commentsEnabled && router.push(`/post/${post.post_id}` as any)}
          style={[styles.reactBtn, !commentsEnabled && styles.reactBtnDisabled]}
          testID={`comments-${post.post_id}`}
          disabled={!commentsEnabled}
        >
          <Ionicons name="chatbubble-ellipses-outline" size={18} color={theme.textSecondary} />
          <Text style={styles.reactCount}>{commentsEnabled ? post.comment_count : "Off"}</Text>
        </TouchableOpacity>
        <TouchableOpacity
          onPress={toggleSave}
          disabled={isSaving || isUnsaving}
          style={[
            styles.reactBtn,
            post.is_saved && { backgroundColor: theme.primary + "20", borderColor: theme.primary },
          ]}
          testID={`save-${post.post_id}`}
        >
          <Ionicons
            name={post.is_saved ? "bookmark" : "bookmark-outline"}
            size={18}
            color={post.is_saved ? theme.primary : theme.textSecondary}
          />
          <Text style={[styles.reactCount, post.is_saved && { color: theme.primary }]}>
            {post.save_count}
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          onPress={share}
          disabled={isSharing}
          style={styles.reactBtn}
          testID={`share-${post.post_id}`}
        >
          <Ionicons name="paper-plane-outline" size={18} color={theme.textSecondary} />
          {showShareCount ? <Text style={styles.reactCount}>{post.share_count}</Text> : null}
        </TouchableOpacity>
      </View>
      <ShareToChatSheet
        visible={shareToChatOpen}
        onClose={() => setShareToChatOpen(false)}
        title={post.author?.name ?? "Shared post"}
        subtitle={post.caption || `@${post.author?.username ?? "athlete"}`}
        imageUrl={post.media_url}
        shared={{ kind: "post", id: post.post_id }}
      />
      <PostReactionSheet
        visible={reactionSheetOpen && showReactionCounts}
        postId={post.post_id}
        onClose={() => setReactionSheetOpen(false)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: theme.bgElevated,
    marginBottom: 12,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: theme.borderMuted,
  },
  header: { flexDirection: "row", alignItems: "center", gap: 10, padding: 12 },
  headerIdentity: { flexDirection: "row", alignItems: "center", gap: 10, flex: 1 },
  avatar: { width: 40, height: 40, borderRadius: 20, backgroundColor: theme.bgSurface },
  nameRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  name: { color: theme.text, fontWeight: "700", fontSize: 14 },
  username: { color: theme.textSecondary, fontSize: 12 },
  archivedBadge: {
    color: theme.warning,
    fontSize: 10,
    fontWeight: "900",
    letterSpacing: 0.9,
  },
  moreBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: "center",
    justifyContent: "center",
  },
  media: { width: "100%", aspectRatio: 1, backgroundColor: theme.bgSurface },
  articleTitle: { color: theme.text, paddingHorizontal: 12, paddingTop: 12, fontSize: 18, fontWeight: "900" },
  articleBody: { color: theme.textSecondary, paddingHorizontal: 12, paddingTop: 8, lineHeight: 20, fontSize: 14 },
  caption: { color: theme.text, padding: 12, fontSize: 14, lineHeight: 20 },
  hashtagRow: { flexDirection: "row", flexWrap: "wrap", gap: 8, paddingHorizontal: 12, paddingBottom: 12 },
  hashtagChip: {
    backgroundColor: theme.primary + "16",
    borderColor: theme.primary + "33",
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  hashtagText: { color: theme.primary, fontSize: 12, fontWeight: "700" },
  tagRow: { flexDirection: "row", flexWrap: "wrap", gap: 8, paddingHorizontal: 12, paddingBottom: 12 },
  tagChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    backgroundColor: theme.secondary + "16",
    borderColor: theme.secondary + "30",
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  tagText: { color: theme.secondary, fontSize: 12, fontWeight: "700" },
  metaRow: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12, paddingBottom: 12, flexWrap: "wrap" },
  metaText: { color: theme.textSecondary, fontSize: 12, fontWeight: "700" },
  metaLink: { color: theme.text },
  metaDot: { color: theme.textMuted, fontSize: 12 },
  reactions: { flexDirection: "row", gap: 8, paddingHorizontal: 12, paddingBottom: 14, flexWrap: "wrap" },
  reactBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: theme.bgSurface,
    borderWidth: 1,
    borderColor: theme.border,
  },
  reactCount: { fontSize: 13, fontWeight: "700", color: theme.textSecondary },
  reactBtnDisabled: {
    opacity: 0.65,
  },
});
