import React, { useEffect, useState } from "react";
import { FlatList, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { PostCard } from "../src/components/PostCard";
import { Post } from "../src/lib/api";
import { theme } from "../src/theme";
import { useGetSavedPostsPageQuery } from "../src/store/apiSlice";

const PAGE_SIZE = 10;

export default function SavedScreen() {
  const router = useRouter();
  const [offset, setOffset] = useState(0);
  const [posts, setPosts] = useState<Post[]>([]);
  const { data: postsPage, isFetching, refetch } = useGetSavedPostsPageQuery({ offset, limit: PAGE_SIZE });

  useEffect(() => {
    if (!postsPage) return;
    setPosts((prev) =>
      offset === 0
        ? postsPage.items
        : [...prev, ...postsPage.items.filter((item) => !prev.some((prevItem) => prevItem.post_id === item.post_id))]
    );
  }, [postsPage, offset]);

  const onRefresh = () => {
    setOffset(0);
    refetch();
  };

  const loadMore = () => {
    if (!postsPage?.has_more || isFetching) return;
    setOffset(postsPage.next_offset);
  };

  return (
    <SafeAreaView style={styles.container} edges={["top"]}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()}>
          <Ionicons name="chevron-back" size={24} color={theme.text} />
        </TouchableOpacity>
        <Text style={styles.title}>Saved Clicks & Clips</Text>
        <View style={{ width: 24 }} />
      </View>

      <FlatList
        data={posts}
        keyExtractor={(item) => item.post_id}
        renderItem={({ item }) => <PostCard post={item} />}
        onRefresh={onRefresh}
        refreshing={isFetching && offset === 0}
        onEndReached={loadMore}
        onEndReachedThreshold={0.4}
        ListEmptyComponent={
          <View style={styles.emptyWrap}>
            <Ionicons name="bookmark-outline" size={34} color={theme.textMuted} />
            <Text style={styles.emptyTitle}>Nothing saved yet</Text>
            <Text style={styles.emptySubtitle}>Bookmark strong clicks, clips, workouts, and inspiration to revisit later.</Text>
          </View>
        }
        ListFooterComponent={postsPage?.has_more ? <Text style={styles.loadMoreText}>Loading more...</Text> : null}
        contentContainerStyle={{ paddingBottom: 40, flexGrow: posts.length ? 0 : 1 }}
      />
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
  title: { color: theme.text, fontSize: 18, fontWeight: "900" },
  emptyWrap: { flex: 1, alignItems: "center", justifyContent: "center", padding: 30 },
  emptyTitle: { color: theme.text, fontWeight: "900", fontSize: 18, marginTop: 14 },
  emptySubtitle: { color: theme.textSecondary, textAlign: "center", marginTop: 8, lineHeight: 20 },
  loadMoreText: { color: theme.textSecondary, textAlign: "center", paddingVertical: 16 },
});
