import React, { useMemo, useState } from "react";
import { Dimensions, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import { MediaRenderer } from "../../src/components/MediaRenderer";
import { useGetMomentsQuery } from "../../src/store/apiSlice";

const { width } = Dimensions.get("window");

export default function MomentViewer() {
  const router = useRouter();
  const { userId } = useLocalSearchParams<{ userId: string }>();
  const { data: moments = [] } = useGetMomentsQuery();
  const userMoments = useMemo(
    () => moments.filter((moment) => moment.author?.user_id === userId),
    [moments, userId]
  );
  const [index, setIndex] = useState(0);

  const moment = userMoments[index];
  if (!moment) {
    return (
      <SafeAreaView style={styles.container}>
        <View style={styles.header}>
          <TouchableOpacity onPress={() => router.back()}>
            <Ionicons name="close" size={28} color="#fff" />
          </TouchableOpacity>
        </View>
        <View style={styles.emptyState}>
          <Text style={styles.emptyText}>No active moments right now.</Text>
        </View>
      </SafeAreaView>
    );
  }

  const next = () => {
    if (index >= userMoments.length - 1) {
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
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()}>
          <Ionicons name="close" size={28} color="#fff" />
        </TouchableOpacity>
        <View style={styles.headerMeta}>
          <Text style={styles.name}>{moment.author?.name ?? "Moment"}</Text>
          <Text style={styles.subtitle}>@{moment.author?.username ?? "crew"}</Text>
        </View>
      </View>

      <View style={styles.progressRow}>
        {userMoments.map((item, itemIndex) => (
          <View key={item.post_id} style={styles.progressTrack}>
            <View style={[styles.progressFill, itemIndex <= index && styles.progressFillActive]} />
          </View>
        ))}
      </View>

      <View style={styles.mediaWrap}>
        <MediaRenderer post={moment} style={styles.media} />
        <View style={styles.captionOverlay}>
          <Text style={styles.caption} numberOfLines={4}>{moment.caption || "Moment"}</Text>
        </View>
        <TouchableOpacity style={styles.hitLeft} onPress={previous} />
        <TouchableOpacity style={styles.hitRight} onPress={next} />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#000" },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 16,
    paddingBottom: 10,
  },
  headerMeta: { flex: 1 },
  name: { color: "#fff", fontSize: 15, fontWeight: "800" },
  subtitle: { color: "rgba(255,255,255,0.72)", fontSize: 12, marginTop: 2 },
  progressRow: { flexDirection: "row", gap: 6, paddingHorizontal: 16, paddingBottom: 12 },
  progressTrack: { flex: 1, height: 3, borderRadius: 999, backgroundColor: "rgba(255,255,255,0.2)", overflow: "hidden" },
  progressFill: { width: "100%", height: "100%", backgroundColor: "rgba(255,255,255,0.36)" },
  progressFillActive: { backgroundColor: "#fff" },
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
  caption: { color: "#fff", fontSize: 15, fontWeight: "700", lineHeight: 22 },
  hitLeft: { position: "absolute", left: 0, top: 0, bottom: 0, width: width * 0.33 },
  hitRight: { position: "absolute", right: 0, top: 0, bottom: 0, width: width * 0.33 },
  emptyState: { flex: 1, alignItems: "center", justifyContent: "center" },
  emptyText: { color: "rgba(255,255,255,0.75)", fontSize: 15 },
});
