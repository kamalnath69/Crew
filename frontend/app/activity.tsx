import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { ActivityNotification } from "../src/lib/api";
import { theme } from "../src/theme";
import {
  useGetActivityPageQuery,
  useGetFollowRequestsQuery,
  useMarkAllActivityReadMutation,
  useMarkActivityReadMutation,
  useRespondFollowRequestMutation,
} from "../src/store/apiSlice";

const PAGE_SIZE = 20;

function timeAgo(iso: string) {
  const diffMs = Date.now() - new Date(iso).getTime();
  const diffMin = Math.max(1, Math.floor(diffMs / 60000));
  if (diffMin < 60) return `${diffMin}m`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h`;
  return `${Math.floor(diffHr / 24)}d`;
}

function messageForNotification(notification: any) {
  const name = notification.actor?.name ?? "Someone";
  switch (notification.type) {
    case "follow_request":
      return `${name} requested to join your crew`;
    case "follow_started":
      return `${name} joined your crew`;
    case "follow_accepted":
      return `${name} approved your crew request`;
    case "post_comment":
      return `${name} commented on your click or clip: ${notification.comment_text || "Nice work"}`;
    case "post_tag":
      return `${name} tagged you in a click or clip`;
    case "comment_reply":
      return `${name} replied to your comment`;
    case "comment_mention":
      return `${name} mentioned you in a comment`;
    case "comment_reaction":
      return `${name} reacted to your comment`;
    case "post_reaction":
      return `${name} reacted to your click or clip`;
    case "stage_invite":
      return `${name} invited you to a stage battle`;
    case "stage_accept":
      return `${name} accepted your stage invite`;
    case "stage_decline":
      return `${name} declined your stage invite`;
    case "stage_live":
      return notification.message || `${name} started a live stage`;
    case "stage_result":
      return notification.message || "A stage battle finished";
    default:
      return "New activity";
  }
}

export default function ActivityScreen() {
  const router = useRouter();
  const [offset, setOffset] = useState(0);
  const [notifications, setNotifications] = useState<ActivityNotification[]>([]);
  const { data: activityPage, isFetching, refetch } = useGetActivityPageQuery({ offset, limit: PAGE_SIZE });
  const { data: requests = [] } = useGetFollowRequestsQuery();
  const [markAllRead, { isLoading: isMarkingAll }] = useMarkAllActivityReadMutation();
  const [markActivityRead] = useMarkActivityReadMutation();
  const [respondFollowRequest, { isLoading: isResponding }] = useRespondFollowRequestMutation();

  useEffect(() => {
    if (!activityPage) return;
    setNotifications((prev) =>
      offset === 0
        ? activityPage.items
        : [
            ...prev,
            ...activityPage.items.filter(
              (item) => !prev.some((prevItem) => prevItem.notification_id === item.notification_id)
            ),
          ]
    );
  }, [activityPage, offset]);

  const handleRespond = async (requestId: string, accept: boolean) => {
    try {
      await respondFollowRequest({ requestId, accept }).unwrap();
    } catch {
      Alert.alert("Couldn't update follow request");
    }
  };

  const handleMarkAll = async () => {
    try {
      await markAllRead().unwrap();
    } catch {
      Alert.alert("Couldn't mark activity as read");
    }
  };

  const onRefresh = () => {
    setOffset(0);
    refetch();
  };

  const loadMore = () => {
    if (!activityPage?.has_more || isFetching) return;
    setOffset(activityPage.next_offset);
  };

  return (
    <SafeAreaView style={styles.container} edges={["top"]}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()}>
          <Ionicons name="chevron-back" size={24} color={theme.text} />
        </TouchableOpacity>
        <Text style={styles.title}>Activity</Text>
        <TouchableOpacity onPress={handleMarkAll} disabled={isMarkingAll}>
          <Text style={styles.markAll}>{isMarkingAll ? "..." : "READ ALL"}</Text>
        </TouchableOpacity>
      </View>

      {isFetching && offset === 0 ? (
        <View style={styles.centered}>
          <ActivityIndicator color={theme.primary} />
        </View>
      ) : (
        <FlatList
          data={notifications}
          keyExtractor={(notification) => notification.notification_id}
          onRefresh={onRefresh}
          refreshing={isFetching && offset === 0}
          onEndReached={loadMore}
          onEndReachedThreshold={0.4}
          contentContainerStyle={styles.content}
          ListHeaderComponent={
            <View>
              <Text style={styles.section}>Follow Requests</Text>
              {requests.length === 0 ? (
                <Text style={styles.emptyText}>No pending requests.</Text>
              ) : (
                requests.map((request) => (
                  <View key={request.request_id} style={styles.card}>
                    <TouchableOpacity
                      style={{ flex: 1 }}
                      onPress={() => request.requester && router.push(`/profile/${request.requester.user_id}` as any)}
                    >
                      <Text style={styles.cardTitle}>{request.requester?.name ?? "Athlete"}</Text>
                      <Text style={styles.cardSubtitle}>
                        @{request.requester?.username ?? "user"} wants to join your crew
                      </Text>
                    </TouchableOpacity>
                    <View style={styles.requestActions}>
                      <TouchableOpacity
                        style={styles.acceptBtn}
                        onPress={() => handleRespond(request.request_id, true)}
                        disabled={isResponding}
                      >
                        <Text style={styles.acceptText}>Accept</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={styles.declineBtn}
                        onPress={() => handleRespond(request.request_id, false)}
                        disabled={isResponding}
                      >
                        <Text style={styles.declineText}>Decline</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                ))
              )}

              <Text style={styles.section}>Recent Activity</Text>
            </View>
          }
          renderItem={({ item: notification }) => (
            <TouchableOpacity
              style={[styles.card, !notification.is_read && styles.unreadCard]}
              onPress={async () => {
                if (!notification.is_read) {
                  try {
                    await markActivityRead(notification.notification_id).unwrap();
                  } catch {}
                }
                if (notification.post_id) {
                  router.push(`/post/${notification.post_id}` as any);
                } else if (notification.stage_id) {
                  router.push(`/stage/${notification.stage_id}` as any);
                } else if (notification.actor?.user_id) {
                  router.push(`/profile/${notification.actor.user_id}` as any);
                }
              }}
            >
              <View style={{ flex: 1 }}>
                <Text style={styles.cardTitle}>{messageForNotification(notification)}</Text>
                <Text style={styles.cardSubtitle}>{timeAgo(notification.created_at)} ago</Text>
              </View>
              {!notification.is_read && <View style={styles.unreadDot} />}
            </TouchableOpacity>
          )}
          ListEmptyComponent={<Text style={styles.emptyText}>No activity yet.</Text>}
          ListFooterComponent={activityPage?.has_more ? <Text style={styles.loadMoreText}>Loading more...</Text> : null}
        />
      )}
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
  markAll: { color: theme.primary, fontSize: 12, fontWeight: "900", letterSpacing: 1 },
  centered: { flex: 1, alignItems: "center", justifyContent: "center" },
  content: { padding: 16, paddingBottom: 40, gap: 10 },
  section: { color: theme.textMuted, fontSize: 11, fontWeight: "800", letterSpacing: 2, marginTop: 6 },
  card: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    backgroundColor: theme.bgElevated,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: 16,
    padding: 14,
  },
  unreadCard: { borderColor: theme.primary + "44" },
  unreadDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: theme.primary },
  cardTitle: { color: theme.text, fontWeight: "800", fontSize: 14 },
  cardSubtitle: { color: theme.textSecondary, fontSize: 12, marginTop: 4, lineHeight: 17 },
  emptyText: { color: theme.textSecondary, paddingVertical: 10 },
  requestActions: { flexDirection: "row", gap: 8 },
  acceptBtn: {
    backgroundColor: theme.primary,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  acceptText: { color: "#fff", fontWeight: "800" },
  declineBtn: {
    backgroundColor: theme.bgSurface,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: theme.border,
  },
  declineText: { color: theme.text, fontWeight: "800" },
  loadMoreText: { color: theme.textSecondary, textAlign: "center", paddingVertical: 16 },
});
