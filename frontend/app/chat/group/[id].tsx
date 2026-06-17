import React, { useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Image,
  Share,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import { BASE_URL, User } from "../../../src/lib/api";
import { theme } from "../../../src/theme";
import {
  useAddGroupMembersMutation,
  useClearChatMutation,
  useDemoteGroupAdminMutation,
  useGetChatQuery,
  useGetGroupInviteLinkQuery,
  useLeaveGroupChatMutation,
  usePromoteGroupAdminMutation,
  useRefreshGroupInviteLinkMutation,
  useRemoveGroupMemberMutation,
  useSearchUsersQuery,
  useUpdateGroupChatMutation,
  useUpdateChatPreferencesMutation,
} from "../../../src/store/apiSlice";
import { useAuth } from "../../../src/lib/auth";
import { CHAT_THEMES, getChatTheme } from "../../../src/lib/chatThemes";

export default function GroupSettingsScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { user } = useAuth();
  const chatId = id ?? "";
  const { data: chat, isLoading } = useGetChatQuery(chatId, { skip: !chatId });
  const { data: inviteLink } = useGetGroupInviteLinkQuery(chatId, { skip: !chatId });
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [memberSearch, setMemberSearch] = useState("");
  const { data: searchResults = [] } = useSearchUsersQuery(memberSearch, {
    skip: memberSearch.trim().length < 1,
  });
  const [updateGroupChat, { isLoading: saving }] = useUpdateGroupChatMutation();
  const [updateChatPreferences] = useUpdateChatPreferencesMutation();
  const [clearChat, { isLoading: clearingChat }] = useClearChatMutation();
  const [refreshGroupInviteLink, { isLoading: refreshingInvite }] = useRefreshGroupInviteLinkMutation();
  const [addGroupMembers] = useAddGroupMembersMutation();
  const [removeGroupMember] = useRemoveGroupMemberMutation();
  const [promoteGroupAdmin] = usePromoteGroupAdminMutation();
  const [demoteGroupAdmin] = useDemoteGroupAdminMutation();
  const [leaveGroupChat] = useLeaveGroupChatMutation();
  const selectedTheme = getChatTheme(chat?.settings?.theme_key);

  React.useEffect(() => {
    if (!chat) return;
    setName(chat.display_name);
    setDescription(chat.description ?? "");
  }, [chat]);

  const candidateUsers = useMemo(() => {
    if (!chat) return [];
    const participantIds = new Set(chat.participants);
    return searchResults.filter((candidate) => !participantIds.has(candidate.user_id));
  }, [chat, searchResults]);

  const shareInvite = async () => {
    const code = inviteLink?.invite_code ?? chat?.invite_code;
    if (!code || !chat) return;
    const url = BASE_URL ? `${BASE_URL}/join/group/${code}` : `crew://chat/join/${code}`;
    await Share.share({
      title: `Join ${chat.display_name}`,
      message: `Join ${chat.display_name} on Crew: ${url}`,
    });
  };

  const saveBasics = async () => {
    if (!chat) return;
    try {
      await updateGroupChat({
        chatId: chat.chat_id,
        name: name.trim(),
        description: description.trim(),
      }).unwrap();
      Alert.alert("Saved");
    } catch (error: any) {
      Alert.alert("Couldn't save group", error?.data?.detail ?? "Please try again.");
    }
  };

  const toggleSetting = async (field: "only_admins_can_edit" | "only_admins_can_invite", value: boolean) => {
    if (!chat) return;
    try {
      await updateGroupChat({ chatId: chat.chat_id, [field]: value }).unwrap();
    } catch (error: any) {
      Alert.alert("Couldn't update setting", error?.data?.detail ?? "Please try again.");
    }
  };

  const addMember = async (targetUserId: string) => {
    if (!chat) return;
    try {
      await addGroupMembers({ chatId: chat.chat_id, userIds: [targetUserId] }).unwrap();
      setMemberSearch("");
    } catch (error: any) {
      Alert.alert("Couldn't add member", error?.data?.detail ?? "Please try again.");
    }
  };

  const openMemberActions = (member: User) => {
    if (!chat || !user) return;
    const isAdmin = chat.admin_ids?.includes(member.user_id);
    const options: { text: string; style?: "cancel" | "destructive"; onPress?: () => void }[] = [{ text: "Cancel", style: "cancel" }];
    if (chat.is_group_admin && member.user_id !== user.user_id) {
      options.push({
        text: isAdmin ? "Remove admin" : "Make admin",
        onPress: async () => {
          try {
            if (isAdmin) {
              await demoteGroupAdmin({ chatId: chat.chat_id, userId: member.user_id }).unwrap();
            } else {
              await promoteGroupAdmin({ chatId: chat.chat_id, userId: member.user_id }).unwrap();
            }
          } catch (error: any) {
            Alert.alert("Couldn't update admin role", error?.data?.detail ?? "Please try again.");
          }
        },
      });
      options.push({
        text: "Remove from group",
        style: "destructive",
        onPress: async () => {
          try {
            await removeGroupMember({ chatId: chat.chat_id, userId: member.user_id }).unwrap();
          } catch (error: any) {
            Alert.alert("Couldn't remove member", error?.data?.detail ?? "Please try again.");
          }
        },
      });
    }
    Alert.alert(member.name, `@${member.username}`, options);
  };

  const leaveGroup = () => {
    if (!chat) return;
    Alert.alert("Leave group?", "You'll need a new invite to come back if the admins remove the link.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Leave",
        style: "destructive",
        onPress: async () => {
          try {
            await leaveGroupChat(chat.chat_id).unwrap();
            router.replace("/(tabs)/chat" as any);
          } catch (error: any) {
            Alert.alert("Couldn't leave group", error?.data?.detail ?? "Please try again.");
          }
        },
      },
    ]);
  };

  const pickTheme = () => {
    if (!chat) return;
    Alert.alert(
      "Group theme",
      "Pick the look for this group on this device.",
      [
        { text: "Cancel", style: "cancel" },
        ...CHAT_THEMES.map((entry) => ({
          text: entry.label + (entry.key === selectedTheme.key ? " ✓" : ""),
          onPress: () => updateChatPreferences({ chatId: chat.chat_id, theme_key: entry.key }),
        })),
      ]
    );
  };

  const confirmClearChat = () => {
    if (!chat) return;
    Alert.alert("Clear chat?", "This clears the group history only for you.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Clear",
        style: "destructive",
        onPress: async () => {
          try {
            await clearChat(chat.chat_id).unwrap();
          } catch (error: any) {
            Alert.alert("Couldn't clear chat", error?.data?.detail ?? "Please try again.");
          }
        },
      },
    ]);
  };

  if (isLoading || !chat) {
    return (
      <SafeAreaView style={[styles.container, styles.centered]}>
        <ActivityIndicator color={theme.primary} />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.container} edges={["top"]}>
        <View style={styles.header}>
          <TouchableOpacity onPress={() => (router.canGoBack() ? router.back() : router.replace("/(tabs)/chat" as any))}>
            <Ionicons name="chevron-back" size={24} color={theme.text} />
          </TouchableOpacity>
        <Text style={styles.headerTitle}>Group settings</Text>
        <TouchableOpacity onPress={saveBasics} disabled={saving}>
          <Text style={styles.headerSave}>{saving ? "Saving..." : "Save"}</Text>
        </TouchableOpacity>
      </View>

      <FlatList
        data={chat.participants_data}
        keyExtractor={(item) => item.user_id}
        ListHeaderComponent={
          <View style={styles.content}>
            <View style={styles.hero}>
              <Image source={{ uri: chat.display_avatar }} style={styles.heroAvatar} />
              <View style={{ flex: 1 }}>
                <TextInput
                  value={name}
                  onChangeText={setName}
                  style={styles.nameInput}
                  placeholder="Group name"
                  placeholderTextColor={theme.textMuted}
                />
                <TextInput
                  value={description}
                  onChangeText={setDescription}
                  style={styles.descriptionInput}
                  placeholder="What is this group about?"
                  placeholderTextColor={theme.textMuted}
                  multiline
                />
              </View>
            </View>

              <View style={styles.card}>
                <View style={styles.rowBetween}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.sectionTitle}>Invite link</Text>
                  <Text style={styles.helperText}>
                    {inviteLink?.invite_code ? `Temp code: ${inviteLink.invite_code}` : "Create a temp join link for this group."}
                  </Text>
                </View>
                <TouchableOpacity style={styles.primaryBtn} onPress={shareInvite}>
                  <Text style={styles.primaryBtnText}>Share</Text>
                </TouchableOpacity>
              </View>
                <TouchableOpacity
                  style={styles.ghostBtn}
                  onPress={() => refreshGroupInviteLink({ chatId: chat.chat_id, expiresInHours: 48 })}
                  disabled={refreshingInvite}
                >
                  <Text style={styles.ghostBtnText}>{refreshingInvite ? "Refreshing..." : "Refresh 48h link"}</Text>
                </TouchableOpacity>
              </View>

              <View style={styles.card}>
                <Text style={styles.sectionTitle}>Conversation</Text>
                <TouchableOpacity style={styles.utilityRow} onPress={pickTheme}>
                  <View>
                    <Text style={styles.toggleTitle}>Theme</Text>
                    <Text style={styles.helperText}>{selectedTheme.label}</Text>
                  </View>
                  <Ionicons name="chevron-forward" size={16} color={theme.textMuted} />
                </TouchableOpacity>
                <TouchableOpacity style={styles.utilityRow} onPress={confirmClearChat} disabled={clearingChat}>
                  <View>
                    <Text style={styles.toggleTitle}>Clear chat</Text>
                    <Text style={styles.helperText}>{clearingChat ? "Clearing..." : "Remove current history from your device."}</Text>
                  </View>
                  <Ionicons name="trash-outline" size={18} color={theme.primary} />
                </TouchableOpacity>
              </View>

              {chat.is_group_admin && (
              <View style={styles.card}>
                <Text style={styles.sectionTitle}>Admin controls</Text>
                <View style={styles.toggleRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.toggleTitle}>Only admins can edit</Text>
                    <Text style={styles.helperText}>Lock name and description changes to admins only.</Text>
                  </View>
                  <Switch
                    value={Boolean(chat.settings?.only_admins_can_edit)}
                    onValueChange={(value) => toggleSetting("only_admins_can_edit", value)}
                    trackColor={{ true: theme.primary, false: theme.border }}
                  />
                </View>
                <View style={styles.toggleRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.toggleTitle}>Only admins can invite</Text>
                    <Text style={styles.helperText}>Keep joins controlled by admins and temp links.</Text>
                  </View>
                  <Switch
                    value={Boolean(chat.settings?.only_admins_can_invite)}
                    onValueChange={(value) => toggleSetting("only_admins_can_invite", value)}
                    trackColor={{ true: theme.primary, false: theme.border }}
                  />
                </View>
              </View>
            )}

            {chat.is_group_admin && (
              <View style={styles.card}>
                <Text style={styles.sectionTitle}>Add people</Text>
                <TextInput
                  value={memberSearch}
                  onChangeText={setMemberSearch}
                  style={styles.searchInput}
                  placeholder="Search by name or username"
                  placeholderTextColor={theme.textMuted}
                />
                {candidateUsers.map((candidate) => (
                  <TouchableOpacity key={candidate.user_id} style={styles.searchRow} onPress={() => addMember(candidate.user_id)}>
                    <Image source={{ uri: candidate.avatar }} style={styles.memberAvatar} />
                    <View style={{ flex: 1 }}>
                      <Text style={styles.memberName}>{candidate.name}</Text>
                      <Text style={styles.memberMeta}>@{candidate.username}</Text>
                    </View>
                    <Ionicons name="person-add" size={20} color={theme.primary} />
                  </TouchableOpacity>
                ))}
              </View>
            )}

            <Text style={styles.sectionLabel}>Members</Text>
          </View>
        }
        contentContainerStyle={{ paddingBottom: 40 }}
        renderItem={({ item }) => {
          const isAdmin = chat.admin_ids?.includes(item.user_id);
          return (
            <TouchableOpacity style={styles.memberRow} onPress={() => openMemberActions(item)}>
              <Image source={{ uri: item.avatar }} style={styles.memberAvatar} />
              <View style={{ flex: 1 }}>
                <Text style={styles.memberName}>{item.name}</Text>
                <Text style={styles.memberMeta}>@{item.username}</Text>
              </View>
              {isAdmin && (
                <View style={styles.adminBadge}>
                  <Text style={styles.adminBadgeText}>ADMIN</Text>
                </View>
              )}
            </TouchableOpacity>
          );
        }}
        ListFooterComponent={
          <View style={styles.footer}>
            <TouchableOpacity style={styles.leaveBtn} onPress={leaveGroup}>
              <Text style={styles.leaveBtnText}>Leave group</Text>
            </TouchableOpacity>
          </View>
        }
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.bg },
  centered: { alignItems: "center", justifyContent: "center" },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: theme.borderMuted,
  },
  headerTitle: { color: theme.text, fontWeight: "900", fontSize: 18 },
  headerSave: { color: theme.primary, fontWeight: "800" },
  content: { padding: 16, gap: 14 },
  hero: { flexDirection: "row", gap: 14, alignItems: "flex-start" },
  heroAvatar: { width: 74, height: 74, borderRadius: 24, backgroundColor: theme.bgSurface },
  nameInput: {
    backgroundColor: theme.bgSurface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: theme.border,
    color: theme.text,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontWeight: "800",
  },
  descriptionInput: {
    marginTop: 10,
    minHeight: 84,
    backgroundColor: theme.bgSurface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: theme.border,
    color: theme.text,
    paddingHorizontal: 14,
    paddingVertical: 12,
    textAlignVertical: "top",
  },
  card: {
    backgroundColor: theme.bgElevated,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: theme.border,
    padding: 14,
    gap: 12,
  },
  rowBetween: { flexDirection: "row", alignItems: "center", gap: 12 },
  sectionTitle: { color: theme.text, fontWeight: "900", fontSize: 15 },
  helperText: { color: theme.textSecondary, marginTop: 4, lineHeight: 18, fontSize: 12 },
  primaryBtn: {
    backgroundColor: theme.primary,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  primaryBtnText: { color: "#fff", fontWeight: "900", fontSize: 12 },
  ghostBtn: {
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 999,
    paddingVertical: 11,
    backgroundColor: theme.bgSurface,
    borderWidth: 1,
    borderColor: theme.border,
  },
    ghostBtnText: { color: theme.text, fontWeight: "800" },
    utilityRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 12,
    },
    toggleRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  toggleTitle: { color: theme.text, fontWeight: "800" },
  searchInput: {
    backgroundColor: theme.bgSurface,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: theme.border,
    color: theme.text,
    paddingHorizontal: 12,
    paddingVertical: 11,
  },
  searchRow: { flexDirection: "row", alignItems: "center", gap: 12, paddingTop: 8 },
  sectionLabel: {
    color: theme.textMuted,
    fontWeight: "800",
    fontSize: 11,
    letterSpacing: 2,
    paddingHorizontal: 4,
    paddingTop: 4,
  },
  memberRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    marginHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: theme.borderMuted,
  },
  memberAvatar: { width: 44, height: 44, borderRadius: 22, backgroundColor: theme.bgSurface },
  memberName: { color: theme.text, fontWeight: "800" },
  memberMeta: { color: theme.textSecondary, fontSize: 12, marginTop: 2 },
  adminBadge: {
    backgroundColor: theme.primary + "18",
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderWidth: 1,
    borderColor: theme.primary + "44",
  },
  adminBadgeText: { color: theme.primary, fontWeight: "900", fontSize: 10, letterSpacing: 1 },
  footer: { padding: 16 },
  leaveBtn: {
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 14,
    borderRadius: 999,
    backgroundColor: theme.bgSurface,
    borderWidth: 1,
    borderColor: theme.primary + "44",
  },
  leaveBtnText: { color: theme.primary, fontWeight: "900" },
});
