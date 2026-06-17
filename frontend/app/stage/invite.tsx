import React, { useEffect, useState } from "react";
import { View, Text, StyleSheet, TextInput, TouchableOpacity, FlatList, Image, Alert, ActivityIndicator } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { api, User } from "../../src/lib/api";
import { theme } from "../../src/theme";
import { useAuth } from "../../src/lib/auth";

export default function StageInvite() {
  const router = useRouter();
  const { user } = useAuth();
  const [q, setQ] = useState("");
  const [users, setUsers] = useState<User[]>([]);
  const [opponent, setOpponent] = useState<User | null>(null);
  const [duration, setDuration] = useState(5);
  const [category, setCategory] = useState("Posing");
  const [commentsEnabled, setCommentsEnabled] = useState(true);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const t = setTimeout(async () => {
      const { data } = await api.get("/users/search", { params: { q } });
      setUsers(data.filter((u: User) => u.user_id !== user?.user_id));
    }, 300);
    return () => clearTimeout(t);
  }, [q, user?.user_id]);

  const submit = async () => {
    if (!opponent) return;
    setLoading(true);
    try {
      const { data } = await api.post("/stage/invite", {
        opponent_id: opponent.user_id,
        scheduled_at: new Date(Date.now() + 60 * 1000).toISOString(),
        duration_min: duration,
        category,
        comments_enabled: commentsEnabled,
      });
      Alert.alert("Invite sent!", `Code: ${data.code}`, [
        { text: "Enter Stage", onPress: () => router.replace(`/stage/${data.stage_id}` as any) },
      ]);
    } catch (e: any) {
      Alert.alert(e?.response?.data?.detail ?? "Failed");
    } finally { setLoading(false); }
  };

  return (
    <SafeAreaView style={styles.container} testID="stage-invite-screen">
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()}>
          <Ionicons name="close" size={26} color={theme.text} />
        </TouchableOpacity>
        <Text style={styles.title}>NEW STAGE</Text>
        <View style={{ width: 26 }} />
      </View>

      {!opponent ? (
        <>
          <View style={styles.searchBox}>
            <Ionicons name="search" size={18} color={theme.textSecondary} />
            <TextInput
              value={q}
              onChangeText={setQ}
              placeholder="Find opponent..."
              placeholderTextColor={theme.textMuted}
              style={styles.input}
              autoCapitalize="none"
              testID="invite-search"
            />
          </View>
          <FlatList
            data={users}
            keyExtractor={(u) => u.user_id}
            renderItem={({ item }) => (
              <TouchableOpacity
                style={styles.userRow}
                onPress={() => setOpponent(item)}
                testID={`pick-opponent-${item.user_id}`}
              >
                <Image source={{ uri: item.avatar }} style={{ width: 44, height: 44, borderRadius: 22 }} />
                <View style={{ flex: 1, marginLeft: 10 }}>
                  <Text style={{ color: theme.text, fontWeight: "700" }}>{item.name}</Text>
                  <Text style={{ color: theme.textSecondary, fontSize: 12 }}>
                    @{item.username} • {item.tier} • {item.wins} wins
                  </Text>
                </View>
                <Ionicons name="chevron-forward" size={18} color={theme.textMuted} />
              </TouchableOpacity>
            )}
          />
        </>
      ) : (
        <View style={{ padding: 20 }}>
          <Text style={styles.sectionLabel}>OPPONENT</Text>
          <View style={styles.opponentCard}>
            <Image source={{ uri: opponent.avatar }} style={{ width: 50, height: 50, borderRadius: 25 }} />
            <View style={{ flex: 1, marginLeft: 10 }}>
              <Text style={{ color: theme.text, fontWeight: "800" }}>{opponent.name}</Text>
              <Text style={{ color: theme.textSecondary, fontSize: 12 }}>@{opponent.username}</Text>
            </View>
            <TouchableOpacity onPress={() => setOpponent(null)}>
              <Text style={{ color: theme.primary, fontWeight: "800" }}>CHANGE</Text>
            </TouchableOpacity>
          </View>

          <Text style={styles.sectionLabel}>CATEGORY</Text>
          <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
            {["Posing", "Flex-Off", "Pushups", "Plank", "Strength"].map((c) => (
              <TouchableOpacity
                key={c}
                onPress={() => setCategory(c)}
                style={[styles.chip, category === c && styles.chipActive]}
                testID={`cat-${c}`}
              >
                <Text style={[styles.chipText, category === c && { color: "#fff" }]}>{c}</Text>
              </TouchableOpacity>
            ))}
          </View>

          <Text style={styles.sectionLabel}>DURATION (MIN)</Text>
          <View style={{ flexDirection: "row", gap: 8 }}>
            {[3, 5, 10, 15].map((n) => (
              <TouchableOpacity
                key={n}
                onPress={() => setDuration(n)}
                style={[styles.chip, duration === n && styles.chipActive]}
                testID={`dur-${n}`}
              >
              <Text style={[styles.chipText, duration === n && { color: "#fff" }]}>{n}m</Text>
              </TouchableOpacity>
            ))}
          </View>

          <Text style={styles.sectionLabel}>LIVE COMMENTS</Text>
          <TouchableOpacity style={styles.optionRow} onPress={() => setCommentsEnabled((prev) => !prev)} activeOpacity={0.85}>
            <View style={{ flex: 1 }}>
              <Text style={styles.optionLabel}>Audience chat</Text>
              <Text style={styles.optionHint}>
                {commentsEnabled ? "Viewers can react and comment during the stage." : "The invite controls a watch-only stage chat."}
              </Text>
            </View>
            <View style={[styles.optionPill, commentsEnabled ? styles.optionPillOn : styles.optionPillOff]}>
              <Text style={[styles.optionPillText, commentsEnabled ? styles.optionPillTextOn : styles.optionPillTextOff]}>
                {commentsEnabled ? "On" : "Off"}
              </Text>
            </View>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.submitBtn, loading && { opacity: 0.6 }]}
            onPress={submit}
            disabled={loading}
            testID="invite-submit"
          >
            {loading ? <ActivityIndicator color="#fff" /> : <Text style={styles.submitText}>SEND INVITE</Text>}
          </TouchableOpacity>
          <Text style={{ color: theme.textMuted, textAlign: "center", marginTop: 10, fontSize: 11 }}>
            Session auto-starts 1 minute after opponent accepts (demo).
          </Text>
        </View>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.bg },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", padding: 16 },
  title: { color: theme.text, fontSize: 16, fontWeight: "900", letterSpacing: 2 },
  searchBox: { flexDirection: "row", gap: 10, alignItems: "center", margin: 16, padding: 12, backgroundColor: theme.bgSurface, borderRadius: 12, borderWidth: 1, borderColor: theme.border },
  input: { flex: 1, color: theme.text },
  userRow: { flexDirection: "row", alignItems: "center", padding: 12, paddingHorizontal: 16 },
  sectionLabel: { color: theme.textMuted, fontSize: 11, fontWeight: "800", letterSpacing: 2, marginTop: 18, marginBottom: 8 },
  opponentCard: { flexDirection: "row", alignItems: "center", padding: 12, backgroundColor: theme.bgElevated, borderRadius: 12, borderWidth: 1, borderColor: theme.border },
  chip: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999, backgroundColor: theme.bgSurface, borderWidth: 1, borderColor: theme.border, marginBottom: 6 },
  chipActive: { backgroundColor: theme.primary, borderColor: theme.primary },
  chipText: { color: theme.textSecondary, fontWeight: "700", fontSize: 12 },
  optionRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 14,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: theme.border,
    backgroundColor: theme.bgElevated,
  },
  optionLabel: { color: theme.text, fontWeight: "800", fontSize: 14 },
  optionHint: { color: theme.textSecondary, fontSize: 12, marginTop: 4, lineHeight: 17 },
  optionPill: { minWidth: 74, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 999, alignItems: "center" },
  optionPillOn: { backgroundColor: theme.primary + "18", borderWidth: 1, borderColor: theme.primary + "44" },
  optionPillOff: { backgroundColor: theme.bgSurface, borderWidth: 1, borderColor: theme.border },
  optionPillText: { fontWeight: "900", fontSize: 12 },
  optionPillTextOn: { color: theme.primary },
  optionPillTextOff: { color: theme.textSecondary },
  submitBtn: { backgroundColor: theme.primary, paddingVertical: 16, borderRadius: 999, alignItems: "center", marginTop: 28 },
  submitText: { color: "#fff", fontWeight: "900", letterSpacing: 2 },
});
