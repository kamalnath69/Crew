import React, { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Image,
  Linking,
  Alert,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import { ChatLibraryItem, User } from "../../../src/lib/api";
import { useAuth } from "../../../src/lib/auth";
import { theme } from "../../../src/theme";
import { getChatTheme, CHAT_THEMES } from "../../../src/lib/chatThemes";
import { useClearChatMutation, useGetChatLibraryQuery, useGetChatQuery, useUpdateChatPreferencesMutation } from "../../../src/store/apiSlice";

type LibraryTab = "media" | "files" | "shared";

const TABS: { key: LibraryTab; label: string; icon: keyof typeof Ionicons.glyphMap }[] = [
  { key: "media", label: "Media", icon: "images-outline" },
  { key: "files", label: "Files", icon: "document-text-outline" },
  { key: "shared", label: "Shared", icon: "share-social-outline" },
];

export default function ChatDetailsScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { user } = useAuth();
  const chatId = id ?? "";
  const [tab, setTab] = useState<LibraryTab>("media");
  const [offset, setOffset] = useState(0);
  const [libraryItems, setLibraryItems] = useState<ChatLibraryItem[]>([]);
  const { data: chat, isLoading: loadingChat } = useGetChatQuery(chatId, { skip: !chatId });
  const [updateChatPreferences, { isLoading: updatingPreferences }] = useUpdateChatPreferencesMutation();
  const [clearChat, { isLoading: clearingChat }] = useClearChatMutation();
  const { data: libraryPage, isLoading: loadingLibrary, isFetching } = useGetChatLibraryQuery(
    { chatId, section: tab, offset, limit: 24 },
    { skip: !chatId }
  );

  const otherUser = useMemo(
    () => chat?.participants_data.find((participant) => participant.user_id !== user?.user_id) ?? null,
    [chat, user?.user_id]
  );

  useEffect(() => {
    setOffset(0);
    setLibraryItems([]);
  }, [chatId, tab]);

  useEffect(() => {
    if (!libraryPage) return;
    setLibraryItems((prev) => {
      if (offset === 0) return libraryPage.items;
      const seen = new Set(prev.map((item) => item.id));
      return [...prev, ...libraryPage.items.filter((item) => !seen.has(item.id))];
    });
  }, [libraryPage, offset]);

  const openProfile = (target?: User | null) => {
    if (!target?.user_id) return;
    router.push(`/profile/${target.user_id}` as any);
  };

  const openPlaceholder = (title: string, subtitle: string) => {
    router.push({
      pathname: "/control-hub/inbox",
      params: { title, subtitle },
    } as any);
  };

  const disappearingLabel = chat?.settings?.disappearing_hours
    ? `${chat.settings.disappearing_hours} hour${chat.settings.disappearing_hours === 1 ? "" : "s"}`
    : "Off";
  const selectedTheme = getChatTheme(chat?.settings?.theme_key);

  const openDisappearingPicker = () => {
    if (!chatId) return;
    Alert.alert("Disappearing messages", "New messages in this chat can disappear automatically after a set time.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Off",
        onPress: () => updateChatPreferences({ chatId, disappearing_hours: null }),
      },
      {
        text: "24 hours",
        onPress: () => updateChatPreferences({ chatId, disappearing_hours: 24 }),
      },
      {
        text: "48 hours",
        onPress: () => updateChatPreferences({ chatId, disappearing_hours: 48 }),
      },
      {
        text: "7 days",
        onPress: () => updateChatPreferences({ chatId, disappearing_hours: 168 }),
      },
    ]);
  };

  const openThemePicker = () => {
    if (!chatId) return;
    Alert.alert(
      "Chat theme",
      "Pick the look for this conversation on this device.",
      [
        { text: "Cancel", style: "cancel" },
        ...CHAT_THEMES.map((entry) => ({
          text: entry.label + (entry.key === selectedTheme.key ? " ✓" : ""),
          onPress: () => updateChatPreferences({ chatId, theme_key: entry.key }),
        })),
      ]
    );
  };

  const confirmClearChat = () => {
    if (!chatId) return;
    Alert.alert("Clear chat?", "This removes messages from your device view only. Other people will still keep them.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Clear",
        style: "destructive",
        onPress: async () => {
          try {
            await clearChat(chatId).unwrap();
          } catch (error: any) {
            Alert.alert("Couldn't clear chat", error?.data?.detail ?? "Please try again.");
          }
        },
      },
    ]);
  };

  return (
    <SafeAreaView style={styles.container} edges={["top"]}>
        <View style={styles.header}>
          <TouchableOpacity onPress={() => (router.canGoBack() ? router.back() : router.replace("/(tabs)/chat" as any))}>
            <Ionicons name="chevron-back" size={24} color={theme.text} />
          </TouchableOpacity>
        <Text style={styles.headerTitle}>Chat details</Text>
        <View style={{ width: 24 }} />
      </View>

      {loadingChat || !chat ? (
        <View style={styles.centered}>
          <ActivityIndicator color={theme.primary} />
        </View>
      ) : (
        <FlatList
          data={libraryItems}
          keyExtractor={(item) => item.id}
          numColumns={tab === "media" ? 3 : 1}
          key={tab}
          contentContainerStyle={styles.content}
          columnWrapperStyle={tab === "media" ? styles.mediaRow : undefined}
          renderItem={({ item }) => <LibraryItemCard item={item} tab={tab} onOpenProfile={openProfile} />}
          ListHeaderComponent={
            <View>
              <View style={styles.hero}>
                <Image source={{ uri: chat.display_avatar }} style={styles.heroAvatar} />
                <Text style={styles.heroName}>{chat.display_name}</Text>
                {!!otherUser && <Text style={styles.heroHandle}>@{otherUser.username}</Text>}
              </View>

              <View style={styles.quickActions}>
                <QuickAction icon="person-outline" label="Profile" onPress={() => openProfile(otherUser)} />
                <QuickAction icon="search-outline" label="Search" onPress={() => openPlaceholder("Search", "Message search view can be added next.")} />
                <QuickAction icon="notifications-off-outline" label="Mute" onPress={() => openPlaceholder("Mute", "Per-chat mute controls can be connected next.")} />
                <QuickAction icon="ellipsis-horizontal" label="Options" onPress={() => openPlaceholder("Options", "More per-chat controls can be connected here.")} />
              </View>

                <View style={styles.optionList}>
                  <OptionRow
                    icon="color-palette-outline"
                    title="Theme"
                    subtitle={selectedTheme.label}
                    onPress={openThemePicker}
                  />
                  <OptionRow
                    icon="timer-outline"
                    title="Disappearing messages"
                    subtitle={updatingPreferences ? "Updating..." : disappearingLabel}
                    onPress={openDisappearingPicker}
                  />
                  <OptionRow
                    icon="trash-outline"
                    title="Clear chat"
                    subtitle={clearingChat ? "Clearing..." : "Hide the current history from your side only."}
                    onPress={confirmClearChat}
                  />
                  <OptionRow icon="lock-closed-outline" title="Privacy & safety" subtitle="Shared media, files, and links stay grouped below." />
                <OptionRow
                  icon="people-outline"
                  title="Create a group chat"
                  subtitle="Start a new group with this contact and more people."
                  onPress={() =>
                    router.push({
                      pathname: "/chat/new",
                      params: otherUser?.user_id ? { mode: "group", seedUserId: otherUser.user_id } : { mode: "group" },
                    } as any)
                  }
                />
              </View>

              <View style={styles.tabRow}>
                {TABS.map((entry) => (
                  <TouchableOpacity
                    key={entry.key}
                    style={[styles.tabBtn, tab === entry.key && styles.tabBtnActive]}
                    onPress={() => {
                      setTab(entry.key);
                      setOffset(0);
                    }}
                  >
                    <Ionicons name={entry.icon} size={16} color={tab === entry.key ? "#fff" : theme.textSecondary} />
                    <Text style={[styles.tabText, tab === entry.key && styles.tabTextActive]}>{entry.label}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>
          }
          onEndReached={() => {
            if (libraryPage?.has_more && !isFetching) {
              setOffset(libraryPage.next_offset);
            }
          }}
          onEndReachedThreshold={0.4}
          ListEmptyComponent={
            loadingLibrary ? (
              <View style={styles.centeredBlock}>
                <ActivityIndicator color={theme.primary} />
              </View>
            ) : (
              <View style={styles.emptyState}>
                <Ionicons name={tab === "media" ? "images-outline" : tab === "files" ? "document-text-outline" : "share-social-outline"} size={28} color={theme.textMuted} />
                <Text style={styles.emptyTitle}>Nothing here yet</Text>
                <Text style={styles.emptyText}>
                  {tab === "media"
                    ? "Photos and videos sent in this chat will collect here."
                    : tab === "files"
                      ? "Documents sent in this chat will collect here."
                      : "Shared clicks, clips, and profiles will collect here."}
                </Text>
              </View>
            )
          }
          ListFooterComponent={
            isFetching && libraryItems.length ? (
              <View style={styles.footerLoader}>
                <ActivityIndicator color={theme.primary} size="small" />
              </View>
            ) : null
          }
        />
      )}
    </SafeAreaView>
  );
}

function QuickAction({
  icon,
  label,
  onPress,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  onPress: () => void;
}) {
  return (
    <TouchableOpacity style={styles.quickAction} onPress={onPress}>
      <View style={styles.quickIcon}>
        <Ionicons name={icon} size={22} color={theme.text} />
      </View>
      <Text style={styles.quickLabel}>{label}</Text>
    </TouchableOpacity>
  );
}

function OptionRow({
  icon,
  title,
  subtitle,
  onPress,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  subtitle: string;
  onPress?: () => void;
}) {
  return (
    <TouchableOpacity style={styles.optionRow} activeOpacity={onPress ? 0.85 : 1} onPress={onPress}>
      <Ionicons name={icon} size={22} color={theme.text} />
      <View style={{ flex: 1 }}>
        <Text style={styles.optionTitle}>{title}</Text>
        <Text style={styles.optionSubtitle}>{subtitle}</Text>
      </View>
      {!!onPress && <Ionicons name="chevron-forward" size={16} color={theme.textMuted} />}
    </TouchableOpacity>
  );
}

function LibraryItemCard({
  item,
  tab,
  onOpenProfile,
}: {
  item: ChatLibraryItem;
  tab: LibraryTab;
  onOpenProfile: (user?: User | null) => void;
}) {
  const router = useRouter();

  if (tab === "media" && item.type === "media") {
    const imageUri = item.attachment.thumbnail_url ?? item.attachment.url ?? "";
    return (
      <TouchableOpacity style={styles.mediaTile} onPress={() => item.attachment.url && Linking.openURL(item.attachment.url)}>
        <Image source={{ uri: imageUri }} style={styles.mediaThumb} />
        {item.attachment.kind === "video" && (
          <View style={styles.mediaVideoBadge}>
            <Ionicons name="play" size={14} color="#fff" />
          </View>
        )}
      </TouchableOpacity>
    );
  }

  if (tab === "files" && item.type === "file") {
    return (
      <TouchableOpacity style={styles.listCard} onPress={() => item.attachment.url && Linking.openURL(item.attachment.url)}>
        <Ionicons name="document-text-outline" size={22} color={theme.primary} />
        <View style={{ flex: 1 }}>
          <Text style={styles.listTitle} numberOfLines={1}>{item.attachment.name}</Text>
          <Text style={styles.listSubtitle}>
            {item.sender?.name ?? "Crew"} | {new Date(item.created_at ?? "").toLocaleDateString()}
          </Text>
        </View>
      </TouchableOpacity>
    );
  }

  if (tab === "shared" && item.type === "shared") {
    return (
      <TouchableOpacity
        style={styles.listCard}
        onPress={() =>
          item.preview.kind === "profile"
            ? onOpenProfile({ user_id: item.preview.id } as User)
            : router.push(`/post/${item.preview.id}` as any)
        }
      >
        {!!item.preview.image_url ? (
          <Image source={{ uri: item.preview.image_url }} style={styles.sharedThumb} />
        ) : (
          <View style={styles.sharedThumbFallback}>
            <Ionicons name={item.preview.kind === "post" ? "sparkles-outline" : "person-outline"} size={18} color={theme.text} />
          </View>
        )}
        <View style={{ flex: 1 }}>
          <Text style={styles.listTitle} numberOfLines={1}>{item.preview.title}</Text>
          <Text style={styles.listSubtitle} numberOfLines={2}>
            {item.preview.kind === "post" ? "Shared click/clip" : "Shared profile"} | {item.preview.subtitle || "Open shared item"}
          </Text>
        </View>
      </TouchableOpacity>
    );
  }

  return null;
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
  headerTitle: { color: theme.text, fontWeight: "900", fontSize: 18 },
  centered: { flex: 1, alignItems: "center", justifyContent: "center" },
  content: { padding: 16, paddingBottom: 40 },
  hero: { alignItems: "center", paddingTop: 6, paddingBottom: 18 },
  heroAvatar: { width: 92, height: 92, borderRadius: 46, backgroundColor: theme.bgSurface },
  heroName: { color: theme.text, fontSize: 28, fontWeight: "900", marginTop: 16 },
  heroHandle: { color: theme.textSecondary, fontSize: 13, marginTop: 6 },
  quickActions: { flexDirection: "row", justifyContent: "space-between", marginBottom: 18 },
  quickAction: { alignItems: "center", gap: 8, width: "23%" },
  quickIcon: {
    width: 52,
    height: 52,
    borderRadius: 26,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: theme.bgSurface,
    borderWidth: 1,
    borderColor: theme.border,
  },
  quickLabel: { color: theme.text, fontSize: 12, fontWeight: "700", textAlign: "center" },
  optionList: {
    borderRadius: 20,
    backgroundColor: theme.bgElevated,
    borderWidth: 1,
    borderColor: theme.border,
    overflow: "hidden",
    marginBottom: 18,
  },
  optionRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 16,
    borderBottomWidth: 1,
    borderBottomColor: theme.borderMuted,
  },
  optionTitle: { color: theme.text, fontWeight: "800", fontSize: 15 },
  optionSubtitle: { color: theme.textSecondary, marginTop: 4, fontSize: 12, lineHeight: 18 },
  tabRow: { flexDirection: "row", gap: 8, marginBottom: 16 },
  tabBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingVertical: 12,
    borderRadius: 14,
    backgroundColor: theme.bgSurface,
    borderWidth: 1,
    borderColor: theme.border,
  },
  tabBtnActive: {
    backgroundColor: theme.primary,
    borderColor: theme.primary,
  },
  tabText: { color: theme.textSecondary, fontWeight: "800", fontSize: 13 },
  tabTextActive: { color: "#fff" },
  mediaRow: { gap: 8 },
  mediaTile: {
    flex: 1 / 3,
    aspectRatio: 1,
    borderRadius: 14,
    overflow: "hidden",
    marginBottom: 8,
    backgroundColor: theme.bgSurface,
  },
  mediaThumb: { width: "100%", height: "100%" },
  mediaVideoBadge: {
    position: "absolute",
    right: 8,
    bottom: 8,
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(0,0,0,0.55)",
  },
  listCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    padding: 14,
    borderRadius: 18,
    backgroundColor: theme.bgElevated,
    borderWidth: 1,
    borderColor: theme.border,
    marginBottom: 10,
  },
  listTitle: { color: theme.text, fontWeight: "800", fontSize: 14 },
  listSubtitle: { color: theme.textSecondary, marginTop: 4, fontSize: 12, lineHeight: 18 },
  sharedThumb: { width: 52, height: 52, borderRadius: 12, backgroundColor: theme.bgSurface },
  sharedThumbFallback: {
    width: 52,
    height: 52,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: theme.bgSurface,
  },
  centeredBlock: { paddingVertical: 36 },
  emptyState: {
    alignItems: "center",
    paddingVertical: 36,
    paddingHorizontal: 20,
  },
  emptyTitle: { color: theme.text, fontWeight: "900", fontSize: 16, marginTop: 12 },
  emptyText: { color: theme.textSecondary, textAlign: "center", marginTop: 8, lineHeight: 20 },
  footerLoader: { paddingVertical: 16 },
});
