import React, { useEffect, useRef, useState } from "react";
import {
  FlatList, RefreshControl, StyleSheet, Text, TouchableOpacity, View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import { theme } from "../../src/theme";
import { Post } from "../../src/lib/api";
import { PostCard } from "../../src/components/PostCard";
import { useGetFeedPageQuery } from "../../src/store/apiSlice";

const PAGE_SIZE = 20;

export default function ExploreThread() {
  const router = useRouter();
  const { postId } = useLocalSearchParams<{ postId: string }>();
  const [offset, setOffset] = useState(0);
  const [items, setItems] = useState<Post[]>([]);
  const listRef = useRef<FlatList<Post>>(null);
  const {
    data: page,
    isFetching,
    refetch,
  } = useGetFeedPageQuery({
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
  }, [offset, page]);

  useEffect(() => {
    if (!items.length) return;
    const index = items.findIndex((item) => item.post_id === postId);
    if (index < 0) return;
    const timer = setTimeout(() => {
      listRef.current?.scrollToIndex({ index, animated: false });
    }, 50);
    return () => clearTimeout(timer);
  }, [items, postId]);

  const loadMore = () => {
    if (!page?.has_more || isFetching) return;
    setOffset(page.next_offset);
  };

  const onRefresh = () => {
    setOffset(0);
    refetch();
  };

  return (
    <SafeAreaView style={styles.container} edges={["top"]}>
      <View style={styles.header}>
        <TouchableOpacity style={styles.backBtn} onPress={() => router.back()}>
          <Ionicons name="arrow-back" size={22} color={theme.text} />
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text style={styles.title}>Explore thread</Text>
          <Text style={styles.subtitle}>Start from the selected click or clip and keep scrolling.</Text>
        </View>
      </View>

      <FlatList
        ref={listRef}
        data={items}
        keyExtractor={(item) => item.post_id}
        renderItem={({ item }) => <PostCard post={item} />}
        refreshControl={<RefreshControl tintColor={theme.primary} refreshing={isFetching && offset === 0} onRefresh={onRefresh} />}
        onEndReached={loadMore}
        onEndReachedThreshold={0.45}
        onScrollToIndexFailed={(info) => {
          setTimeout(() => {
            listRef.current?.scrollToOffset({
              offset: Math.max(0, info.averageItemLength * info.index),
              animated: false,
            });
          }, 80);
        }}
        ListFooterComponent={page?.has_more ? <Text style={styles.loading}>Loading more...</Text> : <View style={{ height: 24 }} />}
        contentContainerStyle={{ paddingBottom: 28 }}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.bg },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: theme.borderMuted,
  },
  backBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: theme.bgElevated,
    borderWidth: 1,
    borderColor: theme.border,
  },
  title: { color: theme.text, fontSize: 18, fontWeight: "900" },
  subtitle: { color: theme.textSecondary, fontSize: 12, marginTop: 3 },
  loading: { color: theme.textSecondary, textAlign: "center", paddingVertical: 16 },
});
