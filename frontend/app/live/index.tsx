import React, { useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Image,
  Modal,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { theme } from "../../src/theme";
import { useAuth } from "../../src/lib/auth";
import { useGetLiveFeedQuery, useGetUserActiveLiveQuery, useStartLiveMutation } from "../../src/store/apiSlice";

export default function LiveFeedScreen() {
  const router = useRouter();
  const { user } = useAuth();
  const { data: lives = [], isFetching } = useGetLiveFeedQuery();
  const { data: myLive } = useGetUserActiveLiveQuery(user?.user_id ?? "", { skip: !user?.user_id });
  const [startLive, { isLoading: startingLive }] = useStartLiveMutation();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [topic, setTopic] = useState("");
  const [commentsEnabled, setCommentsEnabled] = useState(true);

  const heroLive = myLive ?? lives[0] ?? null;

  const start = async () => {
    try {
      const created = await startLive({
        title: title.trim(),
        topic: topic.trim(),
        cover_image: user?.avatar ?? null,
        comments_enabled: commentsEnabled,
      }).unwrap();
      setOpen(false);
      setTitle("");
      setTopic("");
      setCommentsEnabled(true);
      router.push(`/live/${created.live_id}` as any);
    } catch {}
  };

  return (
    <SafeAreaView style={styles.container} edges={["top"]}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()}>
          <Ionicons name="chevron-back" size={24} color={theme.text} />
        </TouchableOpacity>
        <Text style={styles.title}>LIVE</Text>
        <TouchableOpacity
          style={styles.goLiveBtn}
          onPress={() => (myLive ? router.push(`/live/${myLive.live_id}` as any) : setOpen(true))}
        >
          <Ionicons name="radio-outline" size={16} color="#fff" />
          <Text style={styles.goLiveText}>{myLive ? "JOIN" : "GO LIVE"}</Text>
        </TouchableOpacity>
      </View>

      {heroLive ? (
        <TouchableOpacity style={styles.hero} onPress={() => router.push(`/live/${heroLive.live_id}` as any)}>
          <Image source={{ uri: heroLive.cover_image || heroLive.host?.avatar }} style={styles.heroImage} />
          <View style={styles.heroOverlay}>
            <View style={styles.liveBadge}>
              <View style={styles.liveDot} />
              <Text style={styles.liveBadgeText}>LIVE NOW</Text>
            </View>
            <Text style={styles.heroTitle}>{heroLive.title}</Text>
            <Text style={styles.heroMeta}>
              {heroLive.host?.name ?? "Creator"} • {heroLive.viewer_count} watching
            </Text>
          </View>
        </TouchableOpacity>
      ) : null}

      <Text style={styles.sectionTitle}>Scroll live sessions</Text>

      {isFetching && !lives.length ? (
        <View style={styles.centered}>
          <ActivityIndicator color={theme.primary} />
        </View>
      ) : (
        <FlatList
          data={lives}
          keyExtractor={(item) => item.live_id}
          renderItem={({ item }) => (
            <TouchableOpacity style={styles.card} onPress={() => router.push(`/live/${item.live_id}` as any)}>
              <Image source={{ uri: item.cover_image || item.host?.avatar }} style={styles.cardImage} />
              <View style={{ flex: 1 }}>
                <View style={styles.cardTopRow}>
                  <Text style={styles.cardTitle} numberOfLines={1}>{item.title}</Text>
                  <View style={styles.cardLiveChip}>
                    <View style={styles.liveDot} />
                    <Text style={styles.cardLiveChipText}>LIVE</Text>
                  </View>
                </View>
                <Text style={styles.cardSubtitle} numberOfLines={2}>
                  {item.topic || "Live with the crew"}
                </Text>
                <Text style={styles.cardMeta}>
                  {item.host?.name ?? "Creator"} • {item.viewer_count} watching • {item.comment_count} chat
                </Text>
              </View>
            </TouchableOpacity>
          )}
          ListEmptyComponent={
            <View style={styles.emptyState}>
              <Text style={styles.emptyTitle}>No one is live right now</Text>
              <Text style={styles.emptyText}>Start the first live session and bring the room to life.</Text>
            </View>
          }
          contentContainerStyle={{ padding: 16, paddingBottom: 40, gap: 12 }}
        />
      )}

      <Modal visible={open} animationType="slide" transparent onRequestClose={() => setOpen(false)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Start live</Text>
            <TextInput
              value={title}
              onChangeText={setTitle}
              placeholder="Live title"
              placeholderTextColor={theme.textMuted}
              style={styles.input}
            />
            <TextInput
              value={topic}
              onChangeText={setTopic}
              placeholder="What's this live about?"
              placeholderTextColor={theme.textMuted}
              style={[styles.input, { minHeight: 90 }]}
              multiline
            />
            <TouchableOpacity style={styles.toggleRow} onPress={() => setCommentsEnabled((prev) => !prev)} activeOpacity={0.85}>
              <View style={{ flex: 1 }}>
                <Text style={styles.toggleLabel}>Live comments</Text>
                <Text style={styles.toggleHint}>{commentsEnabled ? "Audience chat stays on" : "Viewers can watch without commenting"}</Text>
              </View>
              <View style={[styles.togglePill, commentsEnabled ? styles.togglePillOn : styles.togglePillOff]}>
                <Text style={[styles.togglePillText, commentsEnabled ? styles.togglePillTextOn : styles.togglePillTextOff]}>
                  {commentsEnabled ? "On" : "Off"}
                </Text>
              </View>
            </TouchableOpacity>
            <View style={styles.modalActions}>
              <TouchableOpacity style={[styles.modalBtn, styles.modalGhostBtn]} onPress={() => setOpen(false)}>
                <Text style={styles.modalGhostText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.modalBtn, styles.modalPrimaryBtn]} onPress={start} disabled={startingLive}>
                {startingLive ? <ActivityIndicator color="#fff" size="small" /> : <Text style={styles.modalPrimaryText}>Start live</Text>}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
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
  title: { color: theme.text, fontWeight: "900", fontSize: 18, letterSpacing: 2 },
  goLiveBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: theme.primary,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 999,
  },
  goLiveText: { color: "#fff", fontWeight: "900", fontSize: 12, letterSpacing: 1 },
  hero: { margin: 16, borderRadius: 24, overflow: "hidden", backgroundColor: theme.bgSurface },
  heroImage: { width: "100%", height: 220, backgroundColor: theme.bgSurface },
  heroOverlay: { position: "absolute", left: 0, right: 0, bottom: 0, padding: 18, backgroundColor: "rgba(0,0,0,0.35)" },
  liveBadge: { flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "flex-start", backgroundColor: "rgba(255,59,48,0.18)", borderRadius: 999, paddingHorizontal: 10, paddingVertical: 6 },
  liveDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: theme.primary },
  liveBadgeText: { color: "#fff", fontWeight: "900", fontSize: 11, letterSpacing: 1.2 },
  heroTitle: { color: "#fff", fontWeight: "900", fontSize: 24, marginTop: 12 },
  heroMeta: { color: "rgba(255,255,255,0.78)", marginTop: 6, fontSize: 13 },
  sectionTitle: { color: theme.textMuted, fontSize: 11, fontWeight: "800", letterSpacing: 2, paddingHorizontal: 16 },
  centered: { flex: 1, alignItems: "center", justifyContent: "center" },
  card: {
    flexDirection: "row",
    gap: 12,
    backgroundColor: theme.bgElevated,
    borderRadius: 18,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: theme.border,
  },
  cardImage: { width: 120, height: 120, backgroundColor: theme.bgSurface },
  cardTopRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10, paddingTop: 12, paddingRight: 12 },
  cardTitle: { color: theme.text, fontWeight: "900", fontSize: 15, flex: 1 },
  cardSubtitle: { color: theme.textSecondary, marginTop: 8, lineHeight: 18, paddingRight: 12 },
  cardMeta: { color: theme.textMuted, marginTop: 10, fontSize: 12, paddingRight: 12 },
  cardLiveChip: { flexDirection: "row", alignItems: "center", gap: 5, backgroundColor: theme.primary + "18", borderRadius: 999, paddingHorizontal: 8, paddingVertical: 5, marginRight: 12 },
  cardLiveChipText: { color: theme.primary, fontWeight: "900", fontSize: 10, letterSpacing: 1 },
  emptyState: { alignItems: "center", paddingVertical: 60 },
  emptyTitle: { color: theme.text, fontWeight: "900", fontSize: 18 },
  emptyText: { color: theme.textSecondary, marginTop: 8, textAlign: "center", lineHeight: 20, maxWidth: 280 },
  modalBackdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.55)", justifyContent: "flex-end", padding: 16 },
  modalCard: { backgroundColor: theme.bgElevated, borderRadius: 24, borderWidth: 1, borderColor: theme.border, padding: 18 },
  modalTitle: { color: theme.text, fontWeight: "900", fontSize: 18, marginBottom: 12 },
  input: {
    backgroundColor: theme.bgSurface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: theme.border,
    color: theme.text,
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginBottom: 12,
  },
  toggleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 14,
    backgroundColor: theme.bgSurface,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: 16,
    marginBottom: 12,
  },
  toggleLabel: { color: theme.text, fontWeight: "800", fontSize: 14 },
  toggleHint: { color: theme.textSecondary, fontSize: 12, marginTop: 4 },
  togglePill: { minWidth: 70, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 8, alignItems: "center" },
  togglePillOn: { backgroundColor: theme.primary + "18", borderWidth: 1, borderColor: theme.primary + "44" },
  togglePillOff: { backgroundColor: theme.bgElevated, borderWidth: 1, borderColor: theme.border },
  togglePillText: { fontWeight: "900", fontSize: 12 },
  togglePillTextOn: { color: theme.primary },
  togglePillTextOff: { color: theme.textSecondary },
  modalActions: { flexDirection: "row", gap: 10 },
  modalBtn: { flex: 1, borderRadius: 999, paddingVertical: 14, alignItems: "center", justifyContent: "center" },
  modalGhostBtn: { backgroundColor: theme.bgSurface, borderWidth: 1, borderColor: theme.border },
  modalPrimaryBtn: { backgroundColor: theme.primary },
  modalGhostText: { color: theme.text, fontWeight: "800" },
  modalPrimaryText: { color: "#fff", fontWeight: "900" },
});
