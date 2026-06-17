import React, { useEffect, useMemo, useState } from "react";
import {
  View, Text, StyleSheet, FlatList, TouchableOpacity, Image, RefreshControl,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { SafeAreaView } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { theme } from "../../src/theme";
import { Post } from "../../src/lib/api";
import { useGetFeedPageQuery } from "../../src/store/apiSlice";

const PAGE_SIZE = 24;

export default function Reels() {
  const router = useRouter();
  const [offset, setOffset] = useState(0);
  const [items, setItems] = useState<Post[]>([]);
  const { data: page, isFetching, refetch } = useGetFeedPageQuery({
    type: "explore",
    scope: "recommended",
    offset,
    limit: PAGE_SIZE,
  });

  useEffect(() => {
    if (!page) return;
    setItems((prev) =>
      offset === 0
        ? page.items
        : [...prev, ...page.items.filter((item) => !prev.some((prevItem) => prevItem.post_id === item.post_id))]
    );
  }, [page, offset]);

  const heroItem = items[0] ?? null;
  const gridItems = useMemo(() => items.slice(heroItem ? 1 : 0), [heroItem, items]);

  const loadMore = () => {
    if (!page?.has_more || isFetching) return;
    setOffset(page.next_offset);
  };

  const onRefresh = () => {
    setOffset(0);
    refetch();
  };

  return (
    <SafeAreaView style={styles.container} edges={["top"]} testID="reels-screen">
      <FlatList
        data={gridItems}
        numColumns={3}
        keyExtractor={(item) => item.post_id}
        columnWrapperStyle={styles.gridRow}
        refreshControl={<RefreshControl tintColor={theme.primary} refreshing={isFetching && offset === 0} onRefresh={onRefresh} />}
        onEndReached={loadMore}
        onEndReachedThreshold={0.45}
        ListHeaderComponent={(
          <View style={styles.headerWrap}>
            <View style={styles.header}>
              <View>
                <Text style={styles.eyebrow}>Discover</Text>
                <Text style={styles.title}>Clips + clicks</Text>
              </View>
              <TouchableOpacity style={styles.liveBtn} onPress={() => router.push("/live" as any)}>
                <Ionicons name="radio" size={18} color={theme.primary} />
                <Text style={styles.liveBtnText}>Live</Text>
              </TouchableOpacity>
            </View>
            <Text style={styles.subtitle}>
              Mixed discovery, like a real explore surface. Tap any tile and keep scrolling from there.
            </Text>

            {heroItem ? (
              <TouchableOpacity
                style={styles.heroCard}
                onPress={() => router.push(`/explore/${heroItem.post_id}` as any)}
                testID={`explore-hero-${heroItem.post_id}`}
              >
                <Image source={{ uri: heroItem.media_url }} style={styles.heroMedia} />
                <View style={styles.heroOverlay} />
                <View style={styles.heroMeta}>
                  <View style={styles.heroTypeChip}>
                    <Ionicons
                      name={heroItem.type === "reel" ? "play" : "grid"}
                      size={14}
                      color="#fff"
                    />
                    <Text style={styles.heroTypeText}>{heroItem.type === "reel" ? "Clip" : "Click"}</Text>
                  </View>
                  <Text style={styles.heroAuthor}>@{heroItem.author?.username}</Text>
                  <Text style={styles.heroCaption} numberOfLines={2}>
                    {heroItem.caption || heroItem.title || "Open this discovery thread"}
                  </Text>
                </View>
              </TouchableOpacity>
            ) : null}

            <View style={styles.sectionHeader}>
              <Text style={styles.sectionTitle}>For you now</Text>
              <Text style={styles.sectionText}>A mixed grid of clips and clicks ranked for discovery.</Text>
            </View>
          </View>
        )}
        renderItem={({ item }) => (
          <TouchableOpacity
            style={styles.tile}
            onPress={() => router.push(`/explore/${item.post_id}` as any)}
            testID={`explore-tile-${item.post_id}`}
          >
            <Image source={{ uri: item.media_url }} style={styles.tileMedia} />
            <View style={styles.tileBadge}>
              <Ionicons
                name={item.type === "reel" ? "play" : "images"}
                size={12}
                color="#fff"
              />
            </View>
          </TouchableOpacity>
        )}
        ListEmptyComponent={(
          <View style={styles.emptyState}>
            <Text style={styles.emptyTitle}>No discovery items yet.</Text>
            <Text style={styles.emptyText}>Pull to refresh once more clips and clicks are live.</Text>
          </View>
        )}
        ListFooterComponent={page?.has_more ? <Text style={styles.loading}>Loading more...</Text> : <View style={{ height: 24 }} />}
        contentContainerStyle={{ paddingBottom: 30 }}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.bg },
  headerWrap: { paddingHorizontal: 16, paddingTop: 10, paddingBottom: 14 },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  eyebrow: { color: theme.primary, fontSize: 11, fontWeight: "900", letterSpacing: 1.8 },
  title: { color: theme.text, fontSize: 30, fontWeight: "900", marginTop: 4 },
  subtitle: { color: theme.textSecondary, fontSize: 13, lineHeight: 20, marginTop: 8 },
  liveBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: theme.bgElevated,
    borderWidth: 1,
    borderColor: `${theme.primary}33`,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  liveBtnText: { color: theme.primary, fontSize: 12, fontWeight: "800" },
  heroCard: {
    marginTop: 18,
    borderRadius: 28,
    overflow: "hidden",
    backgroundColor: theme.bgSurface,
    height: 280,
  },
  heroMedia: { width: "100%", height: "100%" },
  heroOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "rgba(23, 17, 14, 0.18)",
  },
  heroMeta: {
    position: "absolute",
    left: 16,
    right: 16,
    bottom: 16,
    gap: 8,
  },
  heroTypeChip: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    gap: 6,
    backgroundColor: "rgba(10,10,10,0.44)",
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  heroTypeText: { color: "#fff", fontSize: 12, fontWeight: "800" },
  heroAuthor: { color: "#fff", fontSize: 13, fontWeight: "800" },
  heroCaption: { color: "#fff", fontSize: 18, fontWeight: "900", lineHeight: 24 },
  sectionHeader: { marginTop: 18, marginBottom: 10 },
  sectionTitle: { color: theme.text, fontSize: 18, fontWeight: "900" },
  sectionText: { color: theme.textSecondary, fontSize: 12, marginTop: 4 },
  gridRow: { paddingHorizontal: 16, justifyContent: "space-between" },
  tile: {
    width: "31.5%",
    aspectRatio: 0.9,
    marginBottom: 10,
    borderRadius: 18,
    overflow: "hidden",
    backgroundColor: theme.bgSurface,
  },
  tileMedia: { width: "100%", height: "100%" },
  tileBadge: {
    position: "absolute",
    right: 8,
    top: 8,
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: "rgba(0,0,0,0.4)",
    alignItems: "center",
    justifyContent: "center",
  },
  emptyState: { padding: 36, alignItems: "center" },
  emptyTitle: { color: theme.text, fontSize: 17, fontWeight: "900" },
  emptyText: { color: theme.textSecondary, fontSize: 13, marginTop: 8, textAlign: "center" },
  loading: { color: theme.textSecondary, textAlign: "center", paddingVertical: 16 },
});
