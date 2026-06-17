import React, { useState } from "react";
import { Alert, StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { theme } from "../../../src/theme";
import { useJoinGroupByInviteMutation } from "../../../src/store/apiSlice";

export default function JoinGroupScreen() {
  const router = useRouter();
  const [code, setCode] = useState("");
  const [joinGroupByInvite, { isLoading }] = useJoinGroupByInviteMutation();

  const join = async () => {
    if (!code.trim()) return;
    try {
      const chat = await joinGroupByInvite(code.trim()).unwrap();
      router.replace(`/chat/${chat.chat_id}` as any);
    } catch (error: any) {
      Alert.alert("Couldn't join group", error?.data?.detail ?? "Please check the invite code.");
    }
  };

  return (
    <SafeAreaView style={styles.container} edges={["top"]}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()}>
          <Ionicons name="chevron-back" size={24} color={theme.text} />
        </TouchableOpacity>
        <Text style={styles.title}>Join group</Text>
        <View style={{ width: 24 }} />
      </View>

      <View style={styles.card}>
        <Text style={styles.label}>Invite code</Text>
        <TextInput
          value={code}
          onChangeText={setCode}
          autoCapitalize="none"
          placeholder="crew-abc123"
          placeholderTextColor={theme.textMuted}
          style={styles.input}
        />
        <TouchableOpacity style={styles.joinBtn} onPress={join} disabled={isLoading}>
          <Text style={styles.joinText}>{isLoading ? "Joining..." : "Join group"}</Text>
        </TouchableOpacity>
      </View>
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
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: theme.borderMuted,
  },
  title: { color: theme.text, fontWeight: "900", fontSize: 18 },
  card: {
    margin: 16,
    padding: 18,
    borderRadius: 20,
    backgroundColor: theme.bgElevated,
    borderWidth: 1,
    borderColor: theme.border,
  },
  label: { color: theme.text, fontWeight: "800", marginBottom: 10 },
  input: {
    backgroundColor: theme.bgSurface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: theme.border,
    color: theme.text,
    paddingHorizontal: 14,
    paddingVertical: 13,
  },
  joinBtn: {
    marginTop: 14,
    borderRadius: 999,
    backgroundColor: theme.primary,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 14,
  },
  joinText: { color: "#fff", fontWeight: "900" },
});
