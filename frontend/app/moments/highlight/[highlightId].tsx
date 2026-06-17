import React, { useMemo, useState } from "react";
import { Dimensions, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import { MediaRenderer } from "../../../src/components/MediaRenderer";
import { useAuth } from "../../../src/lib/auth";
import { useGetMomentHighlightsQuery } from "../../../src/store/apiSlice";

const { width } = Dimensions.get("window");

export default function MomentHighlightViewer() {
  const router = useRouter();
  const { user } = useAuth();
  const { highlightId } = useLocalSearchParams<{ highlightId: string }>();
  const userId = user?.user_id ?? "";
  const { data: highlights = [] } = useGetMomentHighlightsQuery(userId, { skip: !userId });
  const highlight = useMemo(
    () => highlights.find((item) => item.highlight_id === highlightId) ?? null,
    [highlights, highlightId]
  );
  const [index, setIndex] = useState(0);
  const moments = highlight?.moments ?? [];
  const moment = moments[index];

  if (!highlight || !moment) {
    return (
      <SafeAreaView style={styles.container} edges={["top"]}>
        <View style={styles.header}>
          <TouchableOpacity onPress={() => router.back()}>
            <Ionicons name="close" size={28} color="#fff" />
          </TouchableOpacity>
        </View>
        <View style={styles.emptyState}>
          <Text style={styles.emptyTitle}>No highlight moments yet.</Text>
          <Text style={styles.emptyText}>Archive a few moments and pin them into a highlight from your profile.</Text>
        </View>
      </SafeAreaView>
    );
  }

  const next = () => {
    if (index >= moments.length - 1) {
      router.back();
      return;
    }
    setIndex((current) => current + 1);
  };

  const previous = () => {
    if (index === 0) {
      router.back();
      return;
    }
    setIndex((current) => current - 1);
  };

  return (
    <SafeAreaView style={styles.container} edges={["top"]}>
      <View style={styles.progressRow}>
        {moments.map((item, itemIndex) => (
          <View key={item.post_id} style={styles.progressTrack}>
            <View style={[styles.progressFill, itemIndex <= index && styles.progressFillActive]} />
          </View>
        ))}
      </View>

      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()}>
          <Ionicons name="close" size={28} color="#fff" />
        </TouchableOpacity>
        <View style={styles.headerMeta}>
          <Text style={styles.name}>{highlight.title}</Text>
          <Text style={styles.subtitle}>
            {moment.author?.name ?? "Crew"} · Highlight moment {index + 1} of {moments.length}
          </Text>
        </View>
      </View>

      <View style={styles.mediaWrap}>
        <MediaRenderer post={moment} style={styles.media} />
        <View style={styles.captionOverlay}>
          <Text style={styles.captionTitle}>{highlight.title}</Text>
          {!!moment.caption && (
            <Text style={styles.caption} numberOfLines={4}>
              {moment.caption}
            </Text>
          )}
        </View>
        <TouchableOpacity style={styles.hitLeft} onPress={previous} />
        <TouchableOpacity style={styles.hitRight} onPress={next} />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#000" },
  progressRow: { flexDirection: "row", gap: 6, paddingHorizontal: 16, paddingBottom: 12 },
  progressTrack: {
    flex: 1,
    height: 3,
    borderRadius: 999,
    backgroundColor: "rgba(255,255,255,0.2)",
    overflow: "hidden",
  },
  progressFill: { width: "100%", height: "100%", backgroundColor: "rgba(255,255,255,0.36)" },
  progressFillActive: { backgroundColor: "#fff" },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 16,
    paddingBottom: 12,
  },
  headerMeta: { flex: 1 },
  name: { color: "#fff", fontSize: 15, fontWeight: "800" },
  subtitle: { color: "rgba(255,255,255,0.72)", fontSize: 12, marginTop: 2 },
  mediaWrap: { flex: 1, position: "relative" },
  media: { width: "100%", height: "100%" },
  captionOverlay: {
    position: "absolute",
    left: 16,
    right: 16,
    bottom: 24,
    padding: 16,
    borderRadius: 20,
    backgroundColor: "rgba(0,0,0,0.35)",
  },
  captionTitle: { color: "#fff", fontSize: 16, fontWeight: "800", marginBottom: 4 },
  caption: { color: "#fff", fontSize: 15, fontWeight: "700", lineHeight: 22 },
  hitLeft: { position: "absolute", left: 0, top: 0, bottom: 0, width: width * 0.33 },
  hitRight: { position: "absolute", right: 0, top: 0, bottom: 0, width: width * 0.33 },
  emptyState: { flex: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: 24 },
  emptyTitle: { color: "#fff", fontSize: 18, fontWeight: "800", marginBottom: 8 },
  emptyText: { color: "rgba(255,255,255,0.72)", fontSize: 14, textAlign: "center", lineHeight: 20 },
});
