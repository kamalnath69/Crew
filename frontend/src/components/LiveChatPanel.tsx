import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { LiveComment, User, WS_BASE_URL, api, tokenStore } from "../lib/api";
import { reactionMeta, theme } from "../theme";
import { useAuth } from "../lib/auth";
import { useGetLiveRoomAnalyticsQuery } from "../store/apiSlice";

type Props = {
  roomType: "live" | "stage";
  roomId: string;
  title?: string;
  canModerate?: boolean;
  onViewerCountChange?: (count: number) => void;
  onLikeCountChange?: (count: number) => void;
  onPinnedCommentChange?: (comment: LiveComment | null) => void;
  onReactionBurst?: (reaction: string) => void;
  onGuestRequestCreated?: (user: User) => void;
  onGuestStateChange?: (payload: { acted_user_id: string; status: string; guest_users: User[] }) => void;
  emphasizeReactions?: boolean;
  commentsDisabled?: boolean;
  disabledCommentMessage?: string;
};

type LiveRoomEvent =
  | { type: "init"; comments: LiveComment[]; viewer_count: number; like_count?: number; pinned_comment?: LiveComment | null; guest_users?: User[] }
  | { type: "comment.created"; comment: LiveComment; viewer_count: number }
  | { type: "presence.state"; viewer_count: number }
  | { type: "reaction.burst"; reaction: string; like_count?: number | null; viewer_count: number }
  | { type: "pin.updated"; pinned_comment?: LiveComment | null }
  | { type: "guest.request.created"; user: User }
  | { type: "guest.state"; acted_user_id: string; status: string; guest_users: User[] }
  | { type: "error"; message: string };

export function LiveChatPanel({
  roomType,
  roomId,
  title = "Live chat",
  canModerate = false,
  onViewerCountChange,
  onLikeCountChange,
  onPinnedCommentChange,
  onReactionBurst,
  onGuestRequestCreated,
  onGuestStateChange,
  emphasizeReactions = false,
  commentsDisabled = false,
  disabledCommentMessage = "Comments are turned off for this room.",
}: Props) {
  const { user } = useAuth();
  const [comments, setComments] = useState<LiveComment[]>([]);
  const [viewerCount, setViewerCount] = useState(0);
  const [pinnedComment, setPinnedComment] = useState<LiveComment | null>(null);
  const [text, setText] = useState("");
  const [loading, setLoading] = useState(true);
  const [connecting, setConnecting] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const socketRef = useRef<WebSocket | null>(null);
  const viewerCountRef = useRef(0);
  const onViewerCountChangeRef = useRef(onViewerCountChange);
  const onLikeCountChangeRef = useRef(onLikeCountChange);
  const onPinnedCommentChangeRef = useRef(onPinnedCommentChange);
  const onReactionBurstRef = useRef(onReactionBurst);
  const onGuestRequestCreatedRef = useRef(onGuestRequestCreated);
  const onGuestStateChangeRef = useRef(onGuestStateChange);
  const { data: analytics } = useGetLiveRoomAnalyticsQuery(
    { roomType, roomId },
    { skip: !roomId, pollingInterval: 15000, refetchOnFocus: true, refetchOnReconnect: true }
  );

  const sortedComments = useMemo(
    () =>
      [...comments].sort(
        (left, right) => new Date(left.created_at ?? 0).getTime() - new Date(right.created_at ?? 0).getTime()
      ),
    [comments]
  );

  useEffect(() => {
    onViewerCountChangeRef.current = onViewerCountChange;
    onLikeCountChangeRef.current = onLikeCountChange;
    onPinnedCommentChangeRef.current = onPinnedCommentChange;
    onReactionBurstRef.current = onReactionBurst;
    onGuestRequestCreatedRef.current = onGuestRequestCreated;
    onGuestStateChangeRef.current = onGuestStateChange;
  }, [
    onGuestRequestCreated,
    onGuestStateChange,
    onLikeCountChange,
    onPinnedCommentChange,
    onReactionBurst,
    onViewerCountChange,
  ]);

  const updateViewerCount = useCallback((count: number) => {
    viewerCountRef.current = count;
    setViewerCount(count);
    onViewerCountChangeRef.current?.(count);
  }, []);

  const updatePinnedComment = useCallback((comment: LiveComment | null) => {
    setPinnedComment(comment);
    onPinnedCommentChangeRef.current?.(comment);
  }, []);

  useEffect(() => {
    let cancelled = false;

    const boot = async () => {
      try {
        const [{ data }, token] = await Promise.all([
          api.get<LiveComment[]>(`/live-chat/${roomType}/${roomId}`),
          tokenStore.get(),
        ]);
        if (cancelled) return;
        setComments(data ?? []);
        setLoading(false);

        if (!token || !WS_BASE_URL) {
          setConnecting(false);
          return;
        }

        const socket = new WebSocket(
          `${WS_BASE_URL}/api/ws/live-chat/${roomType}/${roomId}?token=${encodeURIComponent(token)}`
        );
        socketRef.current = socket;

        socket.onmessage = (event) => {
          const payload = JSON.parse(event.data) as LiveRoomEvent;
          if (payload.type === "init") {
            setComments(payload.comments ?? []);
            updateViewerCount(payload.viewer_count ?? 0);
            if (typeof payload.like_count === "number") onLikeCountChangeRef.current?.(payload.like_count);
            updatePinnedComment(payload.pinned_comment ?? null);
            setConnecting(false);
            setError(null);
            return;
          }
          if (payload.type === "comment.created") {
            setComments((prev) =>
              prev.some((comment) => comment.comment_id === payload.comment.comment_id)
                ? prev
                : [...prev, payload.comment]
            );
            updateViewerCount(payload.viewer_count ?? 0);
            return;
          }
          if (payload.type === "presence.state") {
            updateViewerCount(payload.viewer_count ?? 0);
            return;
          }
          if (payload.type === "reaction.burst") {
            onReactionBurstRef.current?.(payload.reaction);
            updateViewerCount(payload.viewer_count ?? viewerCountRef.current);
            if (typeof payload.like_count === "number") onLikeCountChangeRef.current?.(payload.like_count);
            return;
          }
          if (payload.type === "pin.updated") {
            updatePinnedComment(payload.pinned_comment ?? null);
            return;
          }
          if (payload.type === "guest.request.created") {
            onGuestRequestCreatedRef.current?.(payload.user);
            return;
          }
          if (payload.type === "guest.state") {
            onGuestStateChangeRef.current?.(payload);
            return;
          }
          if (payload.type === "error") {
            setError(payload.message);
          }
        };

        socket.onopen = () => {
          setConnecting(false);
          setError(null);
        };

        socket.onclose = () => {
          if (!cancelled) {
            setConnecting(false);
          }
        };
      } catch (err: any) {
        if (!cancelled) {
          setLoading(false);
          setConnecting(false);
          setError(err?.response?.data?.detail ?? "Couldn't load live chat.");
        }
      }
    };

    boot();
    return () => {
      cancelled = true;
      socketRef.current?.close();
      socketRef.current = null;
    };
  }, [roomId, roomType, updatePinnedComment, updateViewerCount]);

  const sendSocketEvent = (payload: Record<string, unknown>) => {
    const socket = socketRef.current;
    if (!socket || socket.readyState !== WebSocket.OPEN) {
      setError("Live room is still connecting.");
      return false;
    }
    socket.send(JSON.stringify(payload));
    return true;
  };

  const send = () => {
    if (commentsDisabled) {
      setError(disabledCommentMessage);
      return;
    }
    const value = text.trim();
    if (!value) return;
    if (sendSocketEvent({ type: "comment", text: value })) {
      setText("");
    }
  };

  const react = (reaction: string) => {
    sendSocketEvent({ type: "reaction", reaction });
  };

  const maybePin = (comment: LiveComment) => {
    if (!canModerate) return;
    const isPinned = pinnedComment?.comment_id === comment.comment_id;
    Alert.alert(
      isPinned ? "Unpin message?" : "Pin message?",
      isPinned ? "This comment will be removed from the pinned banner." : "This comment will stay pinned for everyone watching.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: isPinned ? "Unpin" : "Pin",
          onPress: () => {
            sendSocketEvent({ type: "pin", comment_id: isPinned ? null : comment.comment_id });
          },
        },
      ]
    );
  };

  return (
    <View style={styles.card}>
      <View style={styles.header}>
        <Text style={styles.title}>{title}</Text>
        <View style={styles.headerMeta}>
          {connecting ? <ActivityIndicator color={theme.primary} size="small" /> : null}
          <Ionicons name="eye-outline" size={16} color={theme.textSecondary} />
          <Text style={styles.viewerText}>{viewerCount}</Text>
        </View>
      </View>

      {!!pinnedComment && (
        <View style={styles.pinnedBanner}>
          <Ionicons name="attach" size={14} color={theme.warning} />
          <View style={{ flex: 1 }}>
            <Text style={styles.pinnedLabel}>Pinned</Text>
            <Text style={styles.pinnedText} numberOfLines={2}>
              {pinnedComment.author?.name ?? "Host"}: {pinnedComment.text}
            </Text>
          </View>
          {canModerate && (
            <TouchableOpacity onPress={() => sendSocketEvent({ type: "pin", comment_id: null })}>
              <Ionicons name="close" size={16} color={theme.textSecondary} />
            </TouchableOpacity>
          )}
        </View>
      )}

      {!!analytics && (
        <View style={styles.analyticsCard}>
          <View style={styles.analyticsHeader}>
            <View>
              <Text style={styles.analyticsEyebrow}>AI CROWD READ</Text>
              <Text style={styles.analyticsTitle}>{analytics.audience_vibe} room</Text>
            </View>
            <View style={styles.analyticsScoreRow}>
              <View style={styles.analyticsScorePill}>
                <Ionicons name="pulse" size={13} color={theme.primary} />
                <Text style={styles.analyticsScoreText}>{analytics.engagement_score}</Text>
              </View>
              <View style={styles.analyticsScorePill}>
                <Ionicons name="happy-outline" size={13} color={theme.success} />
                <Text style={styles.analyticsScoreText}>{analytics.sentiment_score}</Text>
              </View>
            </View>
          </View>
          {!!analytics.top_topics.length && (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.analyticsChipRow}>
              {analytics.top_topics.map((topic) => (
                <View key={topic.label} style={styles.analyticsChip}>
                  <Text style={styles.analyticsChipText}>{topic.label}</Text>
                  <Text style={styles.analyticsChipCount}>{topic.count}</Text>
                </View>
              ))}
            </ScrollView>
          )}
          {!!analytics.host_suggestions[0] && <Text style={styles.analyticsHint}>{analytics.host_suggestions[0]}</Text>}
        </View>
      )}

      <ScrollView style={styles.commentList} contentContainerStyle={styles.commentListContent}>
        {loading ? (
          <ActivityIndicator color={theme.primary} />
        ) : sortedComments.length === 0 ? (
          <Text style={styles.emptyText}>No chat yet. Be the first to say something.</Text>
        ) : (
          sortedComments.map((comment) => {
            const mine = comment.user_id === user?.user_id;
            const isPinned = pinnedComment?.comment_id === comment.comment_id;
            return (
              <TouchableOpacity
                key={comment.comment_id}
                activeOpacity={canModerate ? 0.85 : 1}
                onLongPress={() => maybePin(comment)}
                style={[styles.commentBubble, mine && styles.commentBubbleMine, isPinned && styles.commentBubblePinned]}
              >
                <Text style={styles.commentAuthor}>{comment.author?.name ?? "Viewer"}</Text>
                <Text style={styles.commentText}>{comment.text}</Text>
              </TouchableOpacity>
            );
          })
        )}
      </ScrollView>

      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.reactionRow}>
        {reactionMeta.map((reaction) => (
          <TouchableOpacity
            key={reaction.key}
            style={[styles.reactionBtn, emphasizeReactions && styles.reactionBtnEmphasized]}
            onPress={() => react(reaction.key)}
          >
            <Ionicons name={reaction.icon as any} size={16} color={reaction.color} />
            {emphasizeReactions && <Text style={styles.reactionLabel}>{reaction.label}</Text>}
          </TouchableOpacity>
        ))}
      </ScrollView>

      {!!error && <Text style={styles.errorText}>{error}</Text>}

      {commentsDisabled ? (
        <View style={styles.disabledBox}>
          <Ionicons name="chatbox-ellipses-outline" size={16} color={theme.textMuted} />
          <Text style={styles.disabledText}>{disabledCommentMessage}</Text>
        </View>
      ) : (
        <View style={styles.inputRow}>
          <TextInput
            value={text}
            onChangeText={setText}
            placeholder="Send a message"
            placeholderTextColor={theme.textMuted}
            style={styles.input}
            multiline
          />
          <TouchableOpacity
            style={[styles.sendBtn, !text.trim() && styles.sendBtnDisabled]}
            onPress={send}
            disabled={!text.trim()}
          >
            <Ionicons name="send" size={16} color="#fff" />
          </TouchableOpacity>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: theme.bgElevated,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: 18,
    padding: 12,
    marginTop: 14,
  },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 10 },
  title: { color: theme.text, fontWeight: "900", fontSize: 14, letterSpacing: 1 },
  headerMeta: { flexDirection: "row", alignItems: "center", gap: 6 },
  viewerText: { color: theme.textSecondary, fontWeight: "700", fontSize: 12 },
  pinnedBanner: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
    padding: 10,
    borderRadius: 14,
    backgroundColor: theme.warning + "12",
    borderWidth: 1,
    borderColor: theme.warning + "44",
    marginBottom: 10,
  },
  pinnedLabel: { color: theme.warning, fontWeight: "900", fontSize: 11, letterSpacing: 1 },
  pinnedText: { color: theme.text, marginTop: 3, lineHeight: 18, fontSize: 13 },
  analyticsCard: {
    borderRadius: 16,
    padding: 12,
    marginBottom: 10,
    backgroundColor: theme.primary + "0F",
    borderWidth: 1,
    borderColor: theme.primary + "33",
  },
  analyticsHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 },
  analyticsEyebrow: { color: theme.textMuted, fontWeight: "900", fontSize: 10, letterSpacing: 1.8 },
  analyticsTitle: { color: theme.text, fontWeight: "900", fontSize: 16, marginTop: 4 },
  analyticsScoreRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  analyticsScorePill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: theme.bgElevated,
    borderWidth: 1,
    borderColor: theme.border,
  },
  analyticsScoreText: { color: theme.text, fontWeight: "800", fontSize: 12 },
  analyticsChipRow: { gap: 8, paddingTop: 10 },
  analyticsChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 7,
    backgroundColor: theme.bgElevated,
    borderWidth: 1,
    borderColor: theme.border,
  },
  analyticsChipText: { color: theme.text, fontWeight: "700", fontSize: 12 },
  analyticsChipCount: { color: theme.primary, fontWeight: "900", fontSize: 12 },
  analyticsHint: { color: theme.textSecondary, marginTop: 10, lineHeight: 18, fontSize: 12 },
  commentList: { maxHeight: 220 },
  commentListContent: { gap: 8, paddingVertical: 4 },
  commentBubble: {
    backgroundColor: theme.bgSurface,
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: theme.border,
  },
  commentBubbleMine: { borderColor: theme.primary + "55", backgroundColor: theme.primary + "12" },
  commentBubblePinned: { borderColor: theme.warning + "55" },
  commentAuthor: { color: theme.warning, fontWeight: "800", fontSize: 12, marginBottom: 4 },
  commentText: { color: theme.text, lineHeight: 18, fontSize: 13 },
  reactionRow: { gap: 8, paddingVertical: 8 },
  reactionBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: theme.bgSurface,
    borderWidth: 1,
    borderColor: theme.border,
  },
  reactionBtnEmphasized: {
    width: "auto",
    minWidth: 82,
    paddingHorizontal: 12,
    flexDirection: "row",
    gap: 8,
  },
  reactionLabel: { color: theme.text, fontSize: 12, fontWeight: "800" },
  emptyText: { color: theme.textSecondary, textAlign: "center", paddingVertical: 30 },
  errorText: { color: theme.primary, fontSize: 12, marginTop: 8 },
  inputRow: { flexDirection: "row", alignItems: "flex-end", gap: 8, marginTop: 10 },
  input: {
    flex: 1,
    minHeight: 42,
    maxHeight: 90,
    backgroundColor: theme.bgSurface,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: 18,
    paddingHorizontal: 14,
    paddingVertical: 10,
    color: theme.text,
  },
  sendBtn: {
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: theme.primary,
  },
  sendBtnDisabled: { opacity: 0.5 },
  disabledBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginTop: 10,
    backgroundColor: theme.bgSurface,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  disabledText: { color: theme.textSecondary, fontWeight: "700", flex: 1 },
});
