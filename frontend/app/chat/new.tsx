import React, { useEffect, useState } from "react";
import {
  View, Text, StyleSheet, TextInput, FlatList, TouchableOpacity, Image, Alert, ScrollView,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import { api, User } from "../../src/lib/api";
import { theme } from "../../src/theme";
import { useAuth } from "../../src/lib/auth";

export default function NewChat() {
  const router = useRouter();
  const params = useLocalSearchParams<{ mode?: string; seedUserId?: string }>();
  const { user } = useAuth();
  const [q, setQ] = useState("");
  const [users, setUsers] = useState<User[]>([]);
  const [picked, setPicked] = useState<User[]>([]);
  const [groupName, setGroupName] = useState("");
  const forceGroupMode = params.mode === "group";

  useEffect(() => {
    const t = setTimeout(async () => {
      const { data } = await api.get("/users/search", { params: { q } });
      setUsers(data.filter((u: User) => u.user_id !== user?.user_id));
    }, 300);
    return () => clearTimeout(t);
  }, [q, user?.user_id]);

  useEffect(() => {
    if (!params.seedUserId || !user?.user_id) return;
    let cancelled = false;
    (async () => {
      try {
        const { data } = await api.get(`/users/${params.seedUserId}`);
        if (cancelled) return;
        setPicked((prev) => (prev.some((entry) => entry.user_id === data.user_id) ? prev : [...prev, data]));
      } catch {}
    })();
    return () => {
      cancelled = true;
    };
  }, [params.seedUserId, user?.user_id]);

  const toggle = (u: User) => {
    setPicked((prev) =>
      prev.find((x) => x.user_id === u.user_id) ? prev.filter((x) => x.user_id !== u.user_id) : [...prev, u]
    );
  };

  const start = async () => {
    if (picked.length === 0) return;
    try {
      const isGroup = forceGroupMode || picked.length > 1;
      const { data } = await api.post("/chats", {
        type: isGroup ? "group" : "dm",
        participant_ids: picked.map((u) => u.user_id),
        name: isGroup ? (groupName.trim() || picked.map((u) => u.name.split(" ")[0]).join(", ")) : null,
      });
      router.replace(`/chat/${data.chat_id}` as any);
    } catch (e: any) {
      Alert.alert(e?.response?.data?.detail ?? "Failed");
    }
  };

  const isGroup = forceGroupMode || picked.length > 1;

  return (
    <SafeAreaView style={styles.container} testID="new-chat-screen">
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()}>
          <Ionicons name="close" size={26} color={theme.text} />
        </TouchableOpacity>
        <Text style={styles.title}>{isGroup ? "NEW GROUP" : "NEW MESSAGE"}</Text>
        <TouchableOpacity onPress={start} disabled={picked.length === 0} testID="start-chat">
          <Text style={[styles.startText, picked.length === 0 && { color: theme.textMuted }]}>START</Text>
        </TouchableOpacity>
      </View>

      {isGroup && (
        <TextInput
          value={groupName}
          onChangeText={setGroupName}
          placeholder="Group name (optional)"
          placeholderTextColor={theme.textMuted}
          style={styles.groupInput}
          testID="group-name"
        />
      )}

      {picked.length > 0 && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.pickedRow}
          style={styles.pickedStrip}
        >
          {picked.map((item) => (
            <TouchableOpacity key={item.user_id} onPress={() => toggle(item)} style={styles.pickedChip}>
              <Image source={{ uri: item.avatar }} style={styles.pickedAvatar} />
              <Text style={styles.pickedName}>{item.name.split(" ")[0]}</Text>
              <Ionicons name="close-circle" size={16} color={theme.textSecondary} />
            </TouchableOpacity>
          ))}
        </ScrollView>
      )}

      <View style={styles.searchBox}>
        <Ionicons name="search" size={18} color={theme.textSecondary} />
        <TextInput
          value={q}
          onChangeText={setQ}
          placeholder="Search users..."
          placeholderTextColor={theme.textMuted}
          style={styles.input}
          autoCapitalize="none"
          testID="chat-user-search"
        />
      </View>
      <FlatList
        data={users}
        keyExtractor={(u) => u.user_id}
        renderItem={({ item }) => {
          const selected = !!picked.find((x) => x.user_id === item.user_id);
          return (
            <TouchableOpacity
              style={styles.userRow}
              onPress={() => toggle(item)}
              testID={`pick-user-${item.user_id}`}
            >
              <Image source={{ uri: item.avatar }} style={{ width: 44, height: 44, borderRadius: 22 }} />
              <View style={{ flex: 1, marginLeft: 12 }}>
                <Text style={{ color: theme.text, fontWeight: "700" }}>{item.name}</Text>
                <Text style={{ color: theme.textSecondary, fontSize: 12 }}>@{item.username}</Text>
              </View>
              <View style={[styles.checkbox, selected && { backgroundColor: theme.primary, borderColor: theme.primary }]}>
                {selected && <Ionicons name="checkmark" size={14} color="#fff" />}
              </View>
            </TouchableOpacity>
          );
        }}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.bg },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", padding: 16 },
  title: { color: theme.text, fontWeight: "900", letterSpacing: 2 },
  startText: { color: theme.primary, fontWeight: "900" },
  groupInput: {
    backgroundColor: theme.bgSurface, color: theme.text, marginHorizontal: 16,
    paddingHorizontal: 14, paddingVertical: 12, borderRadius: 12, borderWidth: 1, borderColor: theme.border,
  },
  pickedStrip: { maxHeight: 58 },
  pickedRow: { paddingHorizontal: 14, gap: 8, paddingVertical: 8 },
  pickedChip: {
    flexDirection: "row", alignItems: "center", gap: 6,
    backgroundColor: theme.bgSurface, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 6,
    borderWidth: 1, borderColor: theme.border,
  },
  pickedAvatar: { width: 24, height: 24, borderRadius: 12 },
  pickedName: { color: theme.text, fontSize: 12, fontWeight: "700" },
  searchBox: {
    flexDirection: "row", alignItems: "center", gap: 10, margin: 16,
    backgroundColor: theme.bgSurface, padding: 12, borderRadius: 12,
    borderWidth: 1, borderColor: theme.border,
  },
  input: { flex: 1, color: theme.text },
  userRow: { flexDirection: "row", alignItems: "center", padding: 12, paddingHorizontal: 16 },
  checkbox: {
    width: 24, height: 24, borderRadius: 6, borderWidth: 2, borderColor: theme.border,
    alignItems: "center", justifyContent: "center",
  },
});
