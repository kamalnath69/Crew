import React, { useMemo, useState } from "react";
import {
  Alert,
  FlatList,
  Image,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { Chat } from "../../src/lib/api";
import { theme } from "../../src/theme";
import {
  useArchiveChatMutation,
  useGetChatsQuery,
  useGetCommunitiesQuery,
  useGetIncomingMessageRequestsQuery,
  useRespondMessageRequestMutation,
  useUnarchiveChatMutation,
} from "../../src/store/apiSlice";

type Mode = "chats" | "groups" | "communities";
type InboxMode = "active" | "archived";

export default function ChatTab() {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>("chats");
  const [inboxMode, setInboxMode] = useState<InboxMode>("active");
  const [query, setQuery] = useState("");
  const {
    data: chats = [],
    isFetching: chatsFetching,
    refetch: refetchChats,
  } = useGetChatsQuery(
    { q: query, mode: inboxMode },
    { refetchOnFocus: true, refetchOnReconnect: true }
  );
  const {
    data: communities = [],
    isFetching: communitiesFetching,
    refetch: refetchCommunities,
  } = useGetCommunitiesQuery(undefined, { refetchOnFocus: true, refetchOnReconnect: true });
  const {
    data: incomingRequests = [],
    isFetching: requestsFetching,
    refetch: refetchRequests,
  } = useGetIncomingMessageRequestsQuery(undefined, { refetchOnFocus: true, refetchOnReconnect: true });
  const [respondMessageRequest, { isLoading: isRespondingRequest }] = useRespondMessageRequestMutation();

  const onRefresh = async () => {
    await Promise.all([refetchChats(), refetchCommunities(), refetchRequests()]);
  };

  const dms = useMemo(() => chats.filter((c) => c.type === "dm"), [chats]);
  const groups = useMemo(() => chats.filter((c) => c.type === "group"), [chats]);
  const refreshing = chatsFetching || communitiesFetching || requestsFetching;

  const handleRespondRequest = async (requestId: string, accept: boolean) => {
    try {
      const response = await respondMessageRequest({ requestId, accept }).unwrap();
      if (accept && response.chat?.chat_id) {
        router.push(`/chat/${response.chat.chat_id}` as any);
      }
    } catch (error: any) {
      Alert.alert(
        "Couldn't update request",
        error?.data?.detail || error?.message || "Please try again."
      );
    }
  };

  return (
    <SafeAreaView style={styles.container} edges={["top"]} testID="chat-screen">
      <View style={styles.header}>
        <Text style={styles.title}>CHAT</Text>
        <View style={styles.headerActions}>
          {mode === "groups" && (
            <TouchableOpacity style={styles.secondaryHeaderBtn} onPress={() => router.push("/chat/join" as any)}>
              <Ionicons name="link-outline" size={18} color={theme.text} />
            </TouchableOpacity>
          )}
          <TouchableOpacity
            style={styles.iconBtn}
            onPress={() => router.push(mode === "communities" ? "/communities/new" : "/chat/new")}
            testID={mode === "communities" ? "new-community-btn" : "new-chat-btn"}
          >
            <Ionicons name="add" size={22} color="#fff" />
          </TouchableOpacity>
        </View>
      </View>

      <View style={styles.searchBox}>
        <Ionicons name="search" size={18} color={theme.textSecondary} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder={mode === "communities" ? "Search communities" : "Search chats, people, messages"}
          placeholderTextColor={theme.textMuted}
          style={styles.searchInput}
          testID="chat-search"
        />
        {!!query && (
          <TouchableOpacity onPress={() => setQuery("")}>
            <Ionicons name="close-circle" size={18} color={theme.textMuted} />
          </TouchableOpacity>
        )}
      </View>

      <View style={styles.segmented}>
        {(["chats", "groups", "communities"] as Mode[]).map((m) => (
          <TouchableOpacity
            key={m}
            onPress={() => setMode(m)}
            style={[styles.segBtn, mode === m && styles.segActive]}
            testID={`seg-${m}`}
          >
            <Text style={[styles.segText, mode === m && { color: "#fff" }]}>
              {m === "chats" ? "DIRECT" : m === "groups" ? "GROUPS" : "COMMUNITIES"}
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      {mode !== "communities" && (
        <View style={styles.secondaryTabs}>
          {(["active", "archived"] as InboxMode[]).map((value) => (
            <TouchableOpacity
              key={value}
              style={[styles.secondaryBtn, inboxMode === value && styles.secondaryActive]}
              onPress={() => setInboxMode(value)}
            >
              <Text style={[styles.secondaryText, inboxMode === value && { color: theme.text }]}>
                {value === "active" ? "Inbox" : "Archived"}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
      )}

      {mode === "communities" ? (
        <FlatList
          data={communities.filter((community) =>
            query.trim()
              ? `${community.name} ${community.description}`.toLowerCase().includes(query.trim().toLowerCase())
              : true
          )}
          keyExtractor={(c) => c.community_id}
          refreshControl={<RefreshControl tintColor={theme.primary} refreshing={refreshing} onRefresh={onRefresh} />}
          contentContainerStyle={{ padding: 12 }}
          renderItem={({ item }) => (
            <TouchableOpacity
              style={styles.communityCard}
              onPress={() => router.push(`/communities/${item.community_id}` as any)}
              testID={`community-${item.community_id}`}
            >
              <Image source={{ uri: item.cover }} style={styles.communityCover} />
              <View style={styles.communityOverlay}>
                <Text style={styles.communityName}>{item.name}</Text>
                <Text style={styles.communityMeta}>{item.member_count} members</Text>
              </View>
              {item.is_member && (
                <View style={styles.memberBadge}>
                  <Text style={styles.memberBadgeText}>JOINED</Text>
                </View>
              )}
            </TouchableOpacity>
          )}
          ListEmptyComponent={<Text style={styles.empty}>No communities match this search.</Text>}
        />
      ) : (
        <FlatList
          data={mode === "chats" ? dms : groups}
          keyExtractor={(c) => c.chat_id}
          refreshControl={<RefreshControl tintColor={theme.primary} refreshing={refreshing} onRefresh={onRefresh} />}
          ListHeaderComponent={
            mode === "chats" && inboxMode === "active" && incomingRequests.length ? (
              <View style={styles.requestSection}>
                <Text style={styles.requestSectionLabel}>Inbox Requests</Text>
                {incomingRequests.map((request) => (
                  <View key={request.request_id} style={styles.requestCard}>
                    <TouchableOpacity
                      style={{ flex: 1 }}
                      onPress={() => request.sender?.user_id && router.push(`/profile/${request.sender.user_id}` as any)}
                    >
                      <Text style={styles.requestName}>{request.sender?.name ?? "New request"}</Text>
                      <Text style={styles.requestMeta}>@{request.sender?.username ?? "user"}</Text>
                      <Text style={styles.requestText} numberOfLines={2}>
                        {request.text}
                      </Text>
                    </TouchableOpacity>
                    <View style={styles.requestActions}>
                      <TouchableOpacity
                        style={styles.requestDecline}
                        onPress={() => handleRespondRequest(request.request_id, false)}
                        disabled={isRespondingRequest}
                      >
                        <Text style={styles.requestDeclineText}>Decline</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={styles.requestAccept}
                        onPress={() => handleRespondRequest(request.request_id, true)}
                        disabled={isRespondingRequest}
                      >
                        <Text style={styles.requestAcceptText}>Accept</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                ))}
              </View>
            ) : (
              <View style={{ height: 8 }} />
            )
          }
          renderItem={({ item }) => <ChatRow chat={item} />}
          ListEmptyComponent={
            <Text style={styles.empty}>
              {inboxMode === "archived"
                ? "No archived chats."
                : mode === "chats"
                  ? "No direct messages yet. Tap + to start one."
                  : "No groups yet. Tap + to create one."}
            </Text>
          }
        />
      )}
    </SafeAreaView>
  );
}

function ChatRow({ chat }: { chat: Chat }) {
  const router = useRouter();
  const [archiveChat] = useArchiveChatMutation();
  const [unarchiveChat] = useUnarchiveChatMutation();

  const openActions = () => {
    Alert.alert(chat.display_name, chat.is_archived ? "This chat is archived." : "Chat actions", [
      { text: "Cancel", style: "cancel" },
      {
        text: chat.is_archived ? "Unarchive" : "Archive",
        onPress: async () => {
          if (chat.is_archived) {
            await unarchiveChat(chat.chat_id).unwrap();
          } else {
            await archiveChat(chat.chat_id).unwrap();
          }
        },
      },
    ]);
  };

  return (
    <TouchableOpacity
      style={styles.row}
      onPress={() => router.push(`/chat/${chat.chat_id}` as any)}
      onLongPress={openActions}
      testID={`chat-row-${chat.chat_id}`}
    >
      <View>
        <Image
          source={{ uri: chat.display_avatar || "https://images.pexels.com/photos/3912944/pexels-photo-3912944.jpeg?auto=compress&w=200" }}
          style={styles.rowAvatar}
        />
        {chat.unread_count !== "0" && (
          <View style={styles.unreadDot}>
            <Text style={styles.unreadText}>{chat.unread_count}</Text>
          </View>
        )}
      </View>
      <View style={{ flex: 1, marginLeft: 12 }}>
        <View style={styles.rowTop}>
          <Text style={styles.rowName}>{chat.display_name}</Text>
          {chat.is_archived && <Ionicons name="archive" size={15} color={theme.textMuted} />}
        </View>
        <Text style={styles.rowLast} numberOfLines={1}>
          {chat.last_message ?? "Tap to start chatting"}
        </Text>
      </View>
      <Text style={styles.rowTime}>
        {chat.last_message_at ? new Date(chat.last_message_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : ""}
      </Text>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.bg },
  header: {
    paddingHorizontal: 16,
    paddingVertical: 14,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderBottomWidth: 1,
    borderBottomColor: theme.borderMuted,
  },
  title: { color: theme.text, fontSize: 22, fontWeight: "900", letterSpacing: 3 },
  headerActions: { flexDirection: "row", alignItems: "center", gap: 8 },
  iconBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: theme.primary,
    alignItems: "center",
    justifyContent: "center",
  },
  secondaryHeaderBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: theme.bgSurface,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: theme.border,
  },
  searchBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    marginHorizontal: 12,
    marginTop: 12,
    backgroundColor: theme.bgSurface,
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: theme.border,
  },
  searchInput: { flex: 1, color: theme.text, fontSize: 14 },
  segmented: { flexDirection: "row", margin: 12, padding: 4, backgroundColor: theme.bgSurface, borderRadius: 999 },
  segBtn: { flex: 1, paddingVertical: 8, alignItems: "center", borderRadius: 999 },
  segActive: { backgroundColor: theme.primary },
  segText: { color: theme.textSecondary, fontWeight: "900", fontSize: 11, letterSpacing: 1.5 },
  secondaryTabs: { flexDirection: "row", paddingHorizontal: 12, gap: 8, marginTop: -4, marginBottom: 8 },
  secondaryBtn: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: theme.bgSurface,
    borderWidth: 1,
    borderColor: theme.border,
  },
  secondaryActive: { borderColor: theme.primary, backgroundColor: theme.primary + "18" },
  secondaryText: { color: theme.textSecondary, fontWeight: "700", fontSize: 12 },
  row: { flexDirection: "row", alignItems: "center", paddingHorizontal: 16, paddingVertical: 12 },
  rowAvatar: { width: 50, height: 50, borderRadius: 25, backgroundColor: theme.bgSurface },
  unreadDot: {
    position: "absolute",
    top: -4,
    right: -4,
    minWidth: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: theme.primary,
    paddingHorizontal: 6,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 2,
    borderColor: theme.bg,
  },
  unreadText: { color: "#fff", fontSize: 11, fontWeight: "900" },
  rowTop: { flexDirection: "row", alignItems: "center", gap: 6 },
  rowName: { color: theme.text, fontWeight: "700", fontSize: 15 },
  rowLast: { color: theme.textSecondary, fontSize: 13, marginTop: 2 },
  rowTime: { color: theme.textMuted, fontSize: 11, marginLeft: 10 },
  empty: { color: theme.textSecondary, textAlign: "center", padding: 40 },
  communityCard: {
    height: 140,
    marginBottom: 12,
    borderRadius: 16,
    overflow: "hidden",
    position: "relative",
  },
  communityCover: { ...StyleSheet.absoluteFillObject, width: "100%", height: "100%" },
  communityOverlay: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    padding: 14,
    backgroundColor: "rgba(0,0,0,0.55)",
  },
  communityName: { color: "#fff", fontWeight: "900", fontSize: 18, letterSpacing: 1 },
  communityMeta: { color: "#ccc", fontSize: 12, marginTop: 2 },
  memberBadge: {
    position: "absolute",
    top: 10,
    right: 10,
    backgroundColor: theme.success,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 6,
  },
  memberBadgeText: { color: "#fff", fontSize: 10, fontWeight: "900", letterSpacing: 1.5 },
  requestSection: {
    paddingHorizontal: 12,
    paddingTop: 4,
    paddingBottom: 8,
    gap: 10,
  },
  requestSectionLabel: {
    color: theme.textMuted,
    fontSize: 11,
    fontWeight: "800",
    letterSpacing: 2,
    paddingHorizontal: 4,
  },
  requestCard: {
    backgroundColor: theme.bgElevated,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: theme.border,
    padding: 14,
    gap: 10,
  },
  requestName: { color: theme.text, fontWeight: "800", fontSize: 15 },
  requestMeta: { color: theme.primary, fontWeight: "700", marginTop: 2 },
  requestText: { color: theme.textSecondary, marginTop: 8, lineHeight: 19 },
  requestActions: { flexDirection: "row", gap: 8 },
  requestDecline: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 11,
    borderRadius: 999,
    backgroundColor: theme.bgSurface,
    borderWidth: 1,
    borderColor: theme.border,
  },
  requestDeclineText: { color: theme.text, fontWeight: "800" },
  requestAccept: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 11,
    borderRadius: 999,
    backgroundColor: theme.primary,
  },
  requestAcceptText: { color: "#fff", fontWeight: "900" },
});
