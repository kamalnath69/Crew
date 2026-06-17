import React, { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Image,
  KeyboardAvoidingView,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import { PostComment } from "../../src/lib/api";
import { CommentReactionSheet } from "../../src/components/CommentReactionSheet";
import { PostCard } from "../../src/components/PostCard";
import { useAuth } from "../../src/lib/auth";
import { theme } from "../../src/theme";
import {
  useAddPostCommentMutation,
  useDeleteCommentMutation,
  useGetPostCommentsPageQuery,
  useGetPostQuery,
  useReactToCommentMutation,
  useReportCommentMutation,
  useSearchUsersQuery,
  useUpdateCommentMutation,
} from "../../src/store/apiSlice";

const PAGE_SIZE = 20;

function timeAgo(iso: string | null | undefined) {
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

function flattenComments(comments: PostComment[], depth = 0): (PostComment & { depth: number })[] {
  return comments.flatMap((comment) => [
    { ...comment, depth },
    ...flattenComments(comment.replies ?? [], depth + 1),
  ]);
}

export default function PostDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { user } = useAuth();
  const [text, setText] = useState("");
  const [replyTarget, setReplyTarget] = useState<PostComment | null>(null);
  const [editingComment, setEditingComment] = useState<PostComment | null>(null);
  const [offset, setOffset] = useState(0);
  const [comments, setComments] = useState<PostComment[]>([]);
  const [reactionSheetState, setReactionSheetState] = useState<{ commentId: string; reaction: string } | null>(null);
  const { data: post, isFetching: loadingPost } = useGetPostQuery(id ?? "", { skip: !id });
  const { data: commentsPage, isFetching: loadingComments, refetch } = useGetPostCommentsPageQuery(
    { postId: id ?? "", offset, limit: PAGE_SIZE },
    { skip: !id }
  );
  const [addComment, { isLoading: isSending }] = useAddPostCommentMutation();
  const [updateComment, { isLoading: isUpdating }] = useUpdateCommentMutation();
  const [deleteComment] = useDeleteCommentMutation();
  const [reportComment] = useReportCommentMutation();
  const [reactToComment] = useReactToCommentMutation();
  const commentsEnabled = post?.comments_enabled !== false;

  useEffect(() => {
    if (!commentsPage) return;
    setComments((prev) =>
      offset === 0
        ? commentsPage.items
        : [...prev, ...commentsPage.items.filter((item) => !prev.some((prevItem) => prevItem.comment_id === item.comment_id))]
    );
  }, [commentsPage, offset]);

  const flatComments = useMemo(() => flattenComments(comments), [comments]);
  const activeMention = useMemo(() => {
    const lastToken = text.split(/\s+/).pop() ?? "";
    return lastToken.startsWith("@");
  }, [text]);
  const mentionQuery = useMemo(() => {
    const lastToken = text.split(/\s+/).pop() ?? "";
    if (!lastToken.startsWith("@")) return "";
    return lastToken.slice(1).trim();
  }, [text]);
  const { data: mentionSuggestions = [] } = useSearchUsersQuery(activeMention ? mentionQuery : "", { skip: !activeMention });

  const submit = async () => {
    if (!id || !text.trim()) return;
    if (!commentsEnabled) {
      Alert.alert("Comments are off", "The creator turned off comments for this entry.");
      return;
    }
    try {
      if (editingComment) {
        await updateComment({ postId: id, commentId: editingComment.comment_id, text: text.trim() }).unwrap();
      } else {
        await addComment({ postId: id, text: text.trim(), parentCommentId: replyTarget?.comment_id ?? null }).unwrap();
      }
      setText("");
      setReplyTarget(null);
      setEditingComment(null);
    } catch (error: any) {
      Alert.alert(error?.data?.detail ?? (editingComment ? "Couldn't update comment" : "Couldn't post comment"));
    }
  };

  const openReactionSheet = (commentId: string, reaction = "all") => {
    setReactionSheetState({ commentId, reaction });
  };

  const handleCommentOptions = (comment: PostComment) => {
    const isAuthor = comment.user_id === user?.user_id;
    const isPostOwner = post?.user_id === user?.user_id;
    const buttons: { text: string; style?: "default" | "cancel" | "destructive"; onPress?: () => void }[] = [];

    if (isAuthor) {
      buttons.push({
        text: "Edit",
        onPress: () => {
          setEditingComment(comment);
          setReplyTarget(null);
          setText(comment.text);
        },
      });
    }

    if (isAuthor || isPostOwner) {
      buttons.push({
        text: "Delete",
        style: "destructive",
        onPress: () => {
          Alert.alert("Delete comment?", "This will remove the comment from the thread.", [
            { text: "Cancel", style: "cancel" },
            {
              text: "Delete",
              style: "destructive",
              onPress: async () => {
                try {
                  await deleteComment({ postId: id ?? "", commentId: comment.comment_id }).unwrap();
                  if (editingComment?.comment_id === comment.comment_id) {
                    setEditingComment(null);
                    setText("");
                  }
                  if (replyTarget?.comment_id === comment.comment_id) {
                    setReplyTarget(null);
                  }
                } catch (error: any) {
                  Alert.alert(error?.data?.detail ?? "Couldn't delete comment");
                }
              },
            },
          ]);
        },
      });
    }

    if (!isAuthor) {
      buttons.push({
        text: "Report",
        style: "destructive",
        onPress: async () => {
          try {
            await reportComment({ commentId: comment.comment_id }).unwrap();
            Alert.alert("Reported", "Thanks. We’ll review this comment.");
          } catch (error: any) {
            Alert.alert(error?.data?.detail ?? "Couldn't report comment");
          }
        },
      });
    }

    buttons.push({ text: "Cancel", style: "cancel" });
    Alert.alert("Comment options", "Choose what you want to do with this comment.", buttons);
  };

  const onRefresh = () => {
    setOffset(0);
    refetch();
  };

  const loadMore = () => {
    if (!commentsPage?.has_more || loadingComments) return;
    setOffset(commentsPage.next_offset);
  };

  return (
    <SafeAreaView style={styles.container} edges={["top"]}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : "height"} keyboardVerticalOffset={76}>
        <View style={styles.header}>
          <TouchableOpacity onPress={() => router.back()}>
            <Ionicons name="chevron-back" size={24} color={theme.text} />
          </TouchableOpacity>
          <Text style={styles.title}>{post?.type === "article" ? "Article" : post?.type === "story" ? "Moment" : "Click"}</Text>
          <View style={{ width: 24 }} />
        </View>

        {loadingPost && !post ? (
          <View style={styles.centered}>
            <ActivityIndicator color={theme.primary} />
          </View>
        ) : post ? (
          <FlatList
            data={flatComments}
            keyExtractor={(item) => item.comment_id}
            keyboardShouldPersistTaps="handled"
            ListHeaderComponent={
              <View>
                <PostCard post={post} />
                <View style={styles.threadHeader}>
                  <View>
                    <Text style={styles.threadTitle}>Conversation</Text>
                    <Text style={styles.threadSubtitle}>
                      {commentsEnabled
                        ? `${post.comment_count} comments, replies, and reactions`
                        : "Comments are turned off for this entry"}
                    </Text>
                  </View>
                    <View style={styles.threadBadge}>
                      <Ionicons name="chatbubbles-outline" size={14} color={theme.primary} />
                    <Text style={styles.threadBadgeText}>{post.comment_count}</Text>
                    </View>
                </View>
              </View>
            }
            onRefresh={onRefresh}
            refreshing={loadingComments && offset === 0}
            onEndReached={loadMore}
            onEndReachedThreshold={0.35}
            renderItem={({ item }) => (
              <View style={[styles.commentRow, { paddingLeft: 16 + item.depth * 18 }]}>
                {item.depth > 0 ? <View style={styles.replyRail} /> : null}
                <TouchableOpacity
                  style={[styles.commentTap, item.depth > 0 && styles.commentTapNested]}
                  onPress={() => item.author?.user_id && router.push(`/profile/${item.author.user_id}` as any)}
                  onLongPress={() => handleCommentOptions(item)}
                  delayLongPress={220}
                >
                  {item.author?.avatar ? (
                    <Image source={{ uri: item.author.avatar }} style={styles.commentAvatarImage} />
                  ) : (
                    <View style={styles.commentAvatar}>
                      <Text style={styles.commentAvatarText}>
                        {(item.author?.name ?? "A").slice(0, 1).toUpperCase()}
                      </Text>
                    </View>
                  )}
                  <View style={{ flex: 1 }}>
                    <View style={styles.commentMetaRow}>
                      <Text style={styles.commentName}>{item.author?.name ?? "Athlete"}</Text>
                      <Text style={styles.commentHandle}>@{item.author?.username ?? "crew"}</Text>
                      <Text style={styles.commentTime}>{timeAgo(item.created_at)}</Text>
                      {!!item.edited_at && <Text style={styles.commentEdited}>edited</Text>}
                    </View>
                    <Text style={styles.commentText}>{item.text}</Text>
                    {!!item.mentioned_users?.length && (
                      <View style={styles.mentionChipRow}>
                        {item.mentioned_users.map((user) => (
                          <TouchableOpacity
                            key={user.user_id}
                            style={styles.mentionChip}
                            onPress={() => router.push(`/profile/${user.user_id}` as any)}
                          >
                            <Text style={styles.mentionChipText}>@{user.username}</Text>
                          </TouchableOpacity>
                        ))}
                      </View>
                    )}
                    <View style={styles.commentActions}>
                      <TouchableOpacity onPress={() => setReplyTarget(item)} style={styles.replyBtn}>
                        <Text style={styles.replyText}>Reply</Text>
                      </TouchableOpacity>
                      {!!item.total_reactions && (
                        <TouchableOpacity style={styles.reactionSummaryBtn} onPress={() => openReactionSheet(item.comment_id, "all")}>
                          <Ionicons name="sparkles-outline" size={13} color={theme.textSecondary} />
                          <Text style={styles.reactionSummaryText}>{item.total_reactions}</Text>
                        </TouchableOpacity>
                      )}
                      {[
                        { key: "thumbs_up", icon: "thumbs-up-outline" },
                        { key: "heart", icon: "heart-outline" },
                        { key: "fire", icon: "flame-outline" },
                      ].map((reaction) => {
                        const active = item.user_reaction === reaction.key;
                        const count = item.reaction_counts?.[reaction.key] ?? "0";
                        return (
                          <TouchableOpacity
                            key={reaction.key}
                            style={[styles.commentReactionBtn, active && styles.commentReactionBtnActive]}
                            onPress={() => reactToComment({ postId: id, commentId: item.comment_id, reaction: reaction.key }).unwrap().catch(() => {})}
                            onLongPress={() => count !== "0" && openReactionSheet(item.comment_id, reaction.key)}
                            delayLongPress={180}
                          >
                            <Ionicons name={reaction.icon as any} size={14} color={active ? theme.primary : theme.textSecondary} />
                            {count !== "0" && (
                              <Text style={[styles.commentReactionCount, active && { color: theme.primary }]}>
                                {item.reaction_counts?.[reaction.key] ?? count}
                              </Text>
                            )}
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                  </View>
                </TouchableOpacity>
              </View>
            )}
            ListEmptyComponent={
              !loadingComments ? (
                <Text style={styles.emptyText}>
                  {commentsEnabled ? "No comments yet. Start the conversation." : "Comments are turned off for this entry."}
                </Text>
              ) : null
            }
            ListFooterComponent={commentsPage?.has_more ? <Text style={styles.loadMoreText}>Loading more comments...</Text> : null}
            contentContainerStyle={{ paddingBottom: 18 }}
          />
        ) : (
          <View style={styles.centered}>
            <Text style={styles.emptyText}>Entry not found.</Text>
          </View>
        )}

        <View style={styles.composer}>
          {!!replyTarget && (
            <View style={styles.replyPill}>
              <Text style={styles.replyPillText} numberOfLines={1}>
                Replying to {replyTarget.author?.name ?? "Athlete"}
              </Text>
              <TouchableOpacity onPress={() => setReplyTarget(null)}>
                <Ionicons name="close" size={14} color={theme.textSecondary} />
              </TouchableOpacity>
            </View>
          )}
          {!!editingComment && (
            <View style={styles.editPill}>
              <View style={styles.editPillLeft}>
                <Ionicons name="create-outline" size={14} color={theme.primary} />
                <Text style={styles.editPillText} numberOfLines={1}>
                  Editing your comment
                </Text>
              </View>
              <TouchableOpacity
                onPress={() => {
                  setEditingComment(null);
                  setText("");
                }}
              >
                <Ionicons name="close" size={14} color={theme.textSecondary} />
              </TouchableOpacity>
            </View>
          )}
          {mentionSuggestions.length > 0 && (
            <View style={styles.mentionPanel}>
              {mentionSuggestions.slice(0, 4).map((suggestedUser) => (
                <TouchableOpacity
                  key={suggestedUser.user_id}
                  style={styles.mentionRow}
                  onPress={() => {
                    setText((current) => current.replace(/@\w*$/, `@${suggestedUser.username} `));
                  }}
                >
                  <View style={styles.mentionRowLeft}>
                    {suggestedUser.avatar ? (
                      <Image source={{ uri: suggestedUser.avatar }} style={styles.mentionAvatar} />
                    ) : (
                      <View style={styles.mentionAvatarFallback}>
                        <Text style={styles.mentionAvatarFallbackText}>
                          {(suggestedUser.name ?? "A").slice(0, 1).toUpperCase()}
                        </Text>
                      </View>
                    )}
                    <View>
                      <Text style={styles.mentionRowPrimary}>{suggestedUser.name}</Text>
                      <Text style={styles.mentionRowSecondary}>@{suggestedUser.username}</Text>
                    </View>
                  </View>
                  <Ionicons name="at" size={16} color={theme.primary} />
                </TouchableOpacity>
              ))}
            </View>
          )}
          {commentsEnabled ? (
            <View style={styles.composerRow}>
              <TextInput
                value={text}
                onChangeText={setText}
                placeholder={editingComment ? "Edit your comment..." : replyTarget ? "Write a reply..." : "Write a comment... use @username"}
                placeholderTextColor={theme.textMuted}
                style={styles.input}
                multiline
              />
              <Text style={styles.counter}>{text.trim().length}/500</Text>
              <TouchableOpacity
                style={[styles.sendBtn, !text.trim() && { opacity: 0.5 }]}
                onPress={submit}
                disabled={isSending || isUpdating || !text.trim() || text.trim().length > 500}
              >
                <Ionicons name={editingComment ? "checkmark" : "send"} size={16} color="#fff" />
              </TouchableOpacity>
            </View>
          ) : (
            <View style={styles.commentsOffBox}>
              <Ionicons name="chatbox-ellipses-outline" size={16} color={theme.textMuted} />
              <Text style={styles.commentsOffText}>Comments are off for this entry.</Text>
            </View>
          )}
        </View>
      </KeyboardAvoidingView>
      <CommentReactionSheet
        visible={!!reactionSheetState}
        commentId={reactionSheetState?.commentId ?? ""}
        initialReaction={reactionSheetState?.reaction ?? "all"}
        onClose={() => setReactionSheetState(null)}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.bg },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: theme.borderMuted,
  },
  title: { color: theme.text, fontSize: 18, fontWeight: "900" },
  centered: { flex: 1, alignItems: "center", justifyContent: "center" },
  emptyText: { color: theme.textSecondary, textAlign: "center", padding: 20 },
  threadHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 12,
  },
  threadTitle: { color: theme.text, fontWeight: "900", fontSize: 16 },
  threadSubtitle: { color: theme.textSecondary, fontSize: 12, marginTop: 4 },
  threadBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: theme.primary + "14",
    borderWidth: 1,
    borderColor: theme.primary + "33",
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  threadBadgeText: { color: theme.primary, fontWeight: "900", fontSize: 12 },
  commentRow: {
    paddingRight: 16,
    paddingVertical: 7,
  },
  replyRail: {
    position: "absolute",
    left: 26,
    top: 8,
    bottom: 8,
    width: 2,
    borderRadius: 2,
    backgroundColor: theme.border,
  },
  commentTap: {
    flexDirection: "row",
    gap: 12,
    backgroundColor: theme.bgElevated,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: 18,
    padding: 12,
  },
  commentTapNested: {
    backgroundColor: theme.bgSurface,
  },
  commentAvatar: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: theme.primary + "22",
    alignItems: "center",
    justifyContent: "center",
  },
  commentAvatarImage: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: theme.bgSurface,
  },
  commentAvatarText: { color: theme.primary, fontWeight: "900" },
  commentMetaRow: { flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 6, flexWrap: "wrap" },
  commentName: { color: theme.text, fontWeight: "800" },
  commentHandle: { color: theme.primary, fontWeight: "700", fontSize: 12 },
  commentTime: { color: theme.textMuted, fontSize: 12, fontWeight: "700" },
  commentEdited: {
    color: theme.textMuted,
    fontSize: 11,
    fontWeight: "800",
    textTransform: "uppercase",
    letterSpacing: 0.8,
  },
  commentText: { color: theme.textSecondary, lineHeight: 19 },
  mentionChipRow: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 8 },
  mentionChip: {
    backgroundColor: theme.secondary + "14",
    borderWidth: 1,
    borderColor: theme.secondary + "30",
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  mentionChipText: { color: theme.secondary, fontWeight: "800", fontSize: 11 },
  commentActions: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 10, flexWrap: "wrap" },
  replyBtn: { alignSelf: "flex-start" },
  replyText: { color: theme.primary, fontWeight: "800", fontSize: 12 },
  reactionSummaryBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: theme.bgSurface,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 6,
  },
  reactionSummaryText: { color: theme.textSecondary, fontWeight: "800", fontSize: 11 },
  commentReactionBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: theme.bgSurface,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 6,
  },
  commentReactionBtnActive: { borderColor: theme.primary + "66", backgroundColor: theme.primary + "14" },
  commentReactionCount: { color: theme.textSecondary, fontWeight: "700", fontSize: 11 },
  composer: {
    padding: 14,
    backgroundColor: theme.bg,
    borderTopWidth: 1,
    borderTopColor: theme.border,
    gap: 10,
  },
  replyPill: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: theme.bgSurface,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  replyPillText: { color: theme.text, fontWeight: "700", flex: 1, marginRight: 8 },
  editPill: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: theme.primary + "12",
    borderWidth: 1,
    borderColor: theme.primary + "33",
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  editPillLeft: { flexDirection: "row", alignItems: "center", gap: 8, flex: 1, marginRight: 8 },
  editPillText: { color: theme.text, fontWeight: "800", flex: 1 },
  mentionPanel: {
    backgroundColor: theme.bgSurface,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: 16,
    overflow: "hidden",
    shadowColor: theme.cardShadow,
    shadowOpacity: 0.1,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: -2 },
    elevation: 4,
  },
  mentionRow: {
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderBottomWidth: 1,
    borderBottomColor: theme.borderMuted,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  mentionRowLeft: { flexDirection: "row", alignItems: "center", gap: 10, flex: 1 },
  mentionAvatar: { width: 36, height: 36, borderRadius: 18, backgroundColor: theme.bgElevated },
  mentionAvatarFallback: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: theme.primary + "18",
    alignItems: "center",
    justifyContent: "center",
  },
  mentionAvatarFallbackText: { color: theme.primary, fontWeight: "900" },
  mentionRowPrimary: { color: theme.text, fontWeight: "800", fontSize: 13 },
  mentionRowSecondary: { color: theme.textSecondary, fontSize: 12, marginTop: 2 },
  composerRow: { flexDirection: "row", alignItems: "flex-end", gap: 10 },
  counter: { color: theme.textMuted, fontSize: 11, alignSelf: "center", marginBottom: 2 },
  input: {
    flex: 1,
    minHeight: 48,
    maxHeight: 100,
    color: theme.text,
    backgroundColor: theme.bgSurface,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: 18,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  sendBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: theme.primary,
    alignItems: "center",
    justifyContent: "center",
  },
  commentsOffBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: theme.bgSurface,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  commentsOffText: { color: theme.textSecondary, fontWeight: "700" },
  loadMoreText: { color: theme.textSecondary, textAlign: "center", paddingVertical: 16 },
});
