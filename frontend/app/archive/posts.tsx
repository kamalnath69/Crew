import React, { useEffect, useState } from "react";
import { ActivityIndicator, FlatList, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { PostCard } from "../../src/components/PostCard";
import { useAuth } from "../../src/lib/auth";
import { Post } from "../../src/lib/api";
import { useGetUserPostsPageQuery } from "../../src/store/apiSlice";
import { theme } from "../../src/theme";

const PAGE_SIZE = 12;

function mergeArchived(prev: Post[], nextItems: Post[], reset: boolean) {
  const filtered = nextItems.filter((post) => post.type === "post" || post.type === "reel");
  const next = reset
    ? filtered
    : [...prev, ...filtered.filter((item) => !prev.some((prevItem) => prevItem.post_id === item.post_id))];
  if (
    prev.length === next.length &&
    prev.every((item, index) => item.post_id === next[index]?.post_id && item.is_archived === next[index]?.is_archived)
  ) {
    return prev;
  }
  return next;
}

export default function ArchivedPostsScreen() {
  const router = useRouter();
  const { user } = useAuth();
  const [offset, setOffset] = useState(0);
  const [archivedPosts, setArchivedPosts] = useState<Post[]>([]);
  const { data, isLoading, isFetching } = useGetUserPostsPageQuery(
    { userId: user?.user_id ?? "", offset, limit: PAGE_SIZE, includeArchived: true },
    { skip: !user?.user_id }
  );

  useEffect(() => {
    setOffset(0);
    setArchivedPosts([]);
  }, [user?.user_id]);

  useEffect(() => {
    if (!data) return;
    setArchivedPosts((prev) => mergeArchived(prev, data.items.filter((post) => post.is_archived), offset === 0));
  }, [data, offset]);

  return (
    <SafeAreaView style={styles.container} edges={["top"]}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()}>
          <Ionicons name="chevron-back" size={24} color={theme.text} />
        </TouchableOpacity>
        <Text style={styles.title}>Archived Clicks & Clips</Text>
        <View style={{ width: 24 }} />
      </View>

      {isLoading && !archivedPosts.length ? (
        <View style={styles.centered}>
          <ActivityIndicator color={theme.primary} />
        </View>
      ) : (
        <FlatList
          data={archivedPosts}
          keyExtractor={(item) => item.post_id}
          renderItem={({ item }) => <PostCard post={item} />}
          contentContainerStyle={styles.content}
          onEndReached={() => {
            if (data?.has_more && !isFetching) {
              setOffset(data.next_offset);
            }
          }}
          onEndReachedThreshold={0.5}
          ListEmptyComponent={
            <View style={styles.emptyState}>
              <Ionicons name="archive-outline" size={26} color={theme.textMuted} />
              <Text style={styles.emptyTitle}>No archived clicks or clips</Text>
              <Text style={styles.emptyText}>
                When you archive a click or clip, it leaves public view but keeps its reactions and comments.
              </Text>
            </View>
          }
          ListFooterComponent={
            isFetching && archivedPosts.length ? (
              <View style={styles.footerLoader}>
                <ActivityIndicator color={theme.primary} size="small" />
              </View>
            ) : null
          }
        />
      )}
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
  centered: { flex: 1, alignItems: "center", justifyContent: "center" },
  content: { paddingVertical: 12, paddingBottom: 40 },
  emptyState: {
    margin: 20,
    padding: 20,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: theme.border,
    backgroundColor: theme.bgElevated,
    alignItems: "center",
  },
  emptyTitle: { color: theme.text, fontWeight: "900", fontSize: 16, marginTop: 10 },
  emptyText: { color: theme.textSecondary, textAlign: "center", marginTop: 8, lineHeight: 20 },
  footerLoader: { paddingVertical: 16 },
});
