import React, { useEffect, useMemo, useState } from "react";
import {
  View, Text, StyleSheet, FlatList, RefreshControl, TouchableOpacity, Image, ScrollView,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { theme } from "../../src/theme";
import { PostCard } from "../../src/components/PostCard";
import { useAuth } from "../../src/lib/auth";
import { Post } from "../../src/lib/api";
import { useGetDiscoverInsightsQuery, useGetFeedPageQuery, useGetMomentsQuery, useGetWorkoutsSummaryQuery } from "../../src/store/apiSlice";

const PAGE_SIZE = 10;
type FeedRow =
  | { kind: "post"; post: Post }
  | { kind: "catch-up" }
  | { kind: "recommended-label" };

export default function Home() {
  const router = useRouter();
  const { user } = useAuth();
  const [followingOffset, setFollowingOffset] = useState(0);
  const [recommendedOffset, setRecommendedOffset] = useState(0);
  const [followingPosts, setFollowingPosts] = useState<Post[]>([]);
  const [recommendedPosts, setRecommendedPosts] = useState<Post[]>([]);
  const {
    data: followingPage,
    isFetching: isFetchingFollowing,
    refetch: refetchFollowing,
  } = useGetFeedPageQuery({ type: "click", scope: "following", offset: followingOffset, limit: PAGE_SIZE });
  const {
    data: recommendedPage,
    isFetching: isFetchingRecommended,
    refetch: refetchRecommended,
  } = useGetFeedPageQuery({ type: "click", scope: "recommended", offset: recommendedOffset, limit: PAGE_SIZE });
  const { data: moments = [] } = useGetMomentsQuery();
  const { data: discover } = useGetDiscoverInsightsQuery();
  const { data: workoutsSummary } = useGetWorkoutsSummaryQuery();

  useEffect(() => {
    if (!followingPage) return;
    setFollowingPosts((prev) =>
      followingOffset === 0
        ? followingPage.items
        : [...prev, ...followingPage.items.filter((item) => !prev.some((prevItem) => prevItem.post_id === item.post_id))]
    );
  }, [followingPage, followingOffset]);

  useEffect(() => {
    if (!recommendedPage) return;
    setRecommendedPosts((prev) =>
      recommendedOffset === 0
        ? recommendedPage.items
        : [...prev, ...recommendedPage.items.filter((item) => !prev.some((prevItem) => prevItem.post_id === item.post_id))]
    );
  }, [recommendedPage, recommendedOffset]);

  const momentGroups = useMemo(() => {
    const seen = new Set<string>();
    return moments.filter((moment) => {
      const authorId = moment.author?.user_id;
      if (!authorId || seen.has(authorId)) return false;
      seen.add(authorId);
      return true;
    });
  }, [moments]);

  const feedRows = useMemo<FeedRow[]>(() => {
    const rows: FeedRow[] = followingPosts.map((post) => ({ kind: "post" as const, post }));
    if (!followingPage?.has_more && followingPosts.length) {
      rows.push({ kind: "catch-up" });
      if (recommendedPosts.length) {
        rows.push({ kind: "recommended-label" });
      }
    }
    rows.push(...recommendedPosts.map((post) => ({ kind: "post" as const, post })));
    return rows;
  }, [followingPage?.has_more, followingPosts, recommendedPosts]);

  const onRefresh = () => {
    setFollowingOffset(0);
    setRecommendedOffset(0);
    refetchFollowing();
    refetchRecommended();
  };

  const loadMore = () => {
    if (followingPage?.has_more) {
      if (!isFetchingFollowing) {
        setFollowingOffset(followingPage.next_offset);
      }
      return;
    }
    if (recommendedPage?.has_more && !isFetchingRecommended) {
      setRecommendedOffset(recommendedPage.next_offset);
    }
  };

  return (
    <SafeAreaView style={styles.container} edges={["top"]} testID="home-screen">
      <View style={styles.header}>
        <View>
          <Text style={styles.brand}>CREW</Text>
          <Text style={styles.subtitle}>Welcome back, {user?.name?.split(" ")[0] ?? "athlete"}</Text>
        </View>
        <View style={{ flexDirection: "row", gap: 10 }}>
          <TouchableOpacity
            style={styles.iconBtn}
            onPress={() => router.push("/activity")}
            testID="activity-link"
          >
            <Ionicons name="notifications" size={20} color={theme.text} />
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.iconBtn}
            onPress={() => router.push("/discover")}
            testID="crew-link"
          >
            <Ionicons name="people" size={20} color={theme.text} />
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.iconBtn}
            onPress={() => router.push("/metrics")}
            testID="metrics-link"
          >
            <Ionicons name="analytics" size={20} color={theme.text} />
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.iconBtn, { borderColor: theme.primary + "55" }]}
            onPress={() => router.push("/live" as any)}
            testID="live-link"
          >
            <Ionicons name="radio" size={20} color={theme.primary} />
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.iconBtn, { backgroundColor: theme.primary }]}
            onPress={() => router.push("/post/create")}
            testID="create-post-link"
          >
            <Ionicons name="add" size={22} color="#fff" />
          </TouchableOpacity>
        </View>
      </View>

      <FlatList
        data={feedRows}
        keyExtractor={(item) => (item.kind === "post" ? item.post.post_id : item.kind)}
        ListHeaderComponent={
          <View style={styles.dashboard}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.storyStrip}>
              <TouchableOpacity
                style={styles.storyItem}
                onPress={() => {
                  const mine = momentGroups.find((moment) => moment.author?.user_id === user?.user_id);
                  router.push(mine ? (`/moments/${user?.user_id}` as any) : ({ pathname: "/post/create", params: { type: "story" } } as any));
                }}
              >
                <View style={[styles.storyAvatarWrap, styles.ownStoryAvatarWrap]}>
                  <Image source={{ uri: user?.avatar }} style={styles.storyAvatar} />
                  <View style={styles.addStoryBadge}>
                    <Ionicons name="add" size={12} color="#fff" />
                  </View>
                </View>
                <Text style={styles.storyName} numberOfLines={1}>Your moment</Text>
              </TouchableOpacity>

              {momentGroups
                .filter((moment) => moment.author?.user_id !== user?.user_id)
                .map((moment) => (
                  <TouchableOpacity
                    key={moment.author?.user_id}
                    style={styles.storyItem}
                    onPress={() => router.push(`/moments/${moment.author?.user_id}` as any)}
                  >
                    <View style={styles.storyAvatarWrap}>
                      <Image source={{ uri: moment.author?.avatar }} style={styles.storyAvatar} />
                    </View>
                    <Text style={styles.storyName} numberOfLines={1}>
                      {moment.author?.name?.split(" ")[0] ?? "Crew"}
                    </Text>
                  </TouchableOpacity>
                ))}
            </ScrollView>

            <TouchableOpacity style={styles.heroCard} onPress={() => router.push("/workouts")}>
              <View style={styles.heroBadge}>
                <Ionicons name="flame" size={16} color={theme.primary} />
                <Text style={styles.heroBadgeText}>Momentum</Text>
              </View>
              <Text style={styles.heroTitle}>{workoutsSummary?.totals.streak_days ?? 0} day streak</Text>
              <Text style={styles.heroText}>
                {workoutsSummary?.totals.sessions ?? 0} sessions logged with {workoutsSummary?.totals.minutes ?? 0} total minutes.
              </Text>
            </TouchableOpacity>

            <View style={styles.quickGrid}>
              <TouchableOpacity style={styles.quickCard} onPress={() => router.push("/discover")}>
                <Text style={styles.quickLabel}>Discover</Text>
                <Text style={styles.quickValue}>{discover?.recommended_users.length ?? 0}</Text>
                <Text style={styles.quickHint}>fresh people</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.quickCard} onPress={() => router.push("/metrics")}>
                <Text style={styles.quickLabel}>Check-ins</Text>
                <Text style={styles.quickValue}>{discover?.highlights.joined_challenges ?? 0}</Text>
                <Text style={styles.quickHint}>active challenges</Text>
              </TouchableOpacity>
            </View>
          </View>
        }
        renderItem={({ item }) => {
          if (item.kind === "post") {
            return <PostCard post={item.post} />;
          }
          if (item.kind === "catch-up") {
            return (
              <View style={styles.catchUpCard}>
                <View style={styles.catchUpBadge}>
                  <Ionicons name="checkmark-done" size={16} color={theme.success} />
                  <Text style={styles.catchUpBadgeText}>Caught up</Text>
                </View>
                <Text style={styles.catchUpTitle}>You caught everything from your crew today.</Text>
                <Text style={styles.catchUpText}>Fresh recommendations are lined up below so the feed keeps moving.</Text>
              </View>
            );
          }
          return (
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionEyebrow}>For You</Text>
              <Text style={styles.sectionTitle}>Recommended clicks</Text>
            </View>
          );
        }}
        refreshControl={<RefreshControl tintColor={theme.primary} refreshing={(isFetchingFollowing || isFetchingRecommended) && followingOffset === 0 && recommendedOffset === 0} onRefresh={onRefresh} />}
        onEndReached={loadMore}
        onEndReachedThreshold={0.5}
        ListEmptyComponent={
          <View style={{ padding: 40, alignItems: "center" }}>
            <Text style={{ color: theme.textSecondary }}>No clicks yet. Pull to refresh.</Text>
          </View>
        }
        ListFooterComponent={(followingPage?.has_more || recommendedPage?.has_more) ? <Text style={styles.loadingMore}>Loading more...</Text> : null}
        contentContainerStyle={{ paddingBottom: 40 }}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.bg },
  dashboard: { padding: 16, gap: 12 },
  header: {
    paddingHorizontal: 16, paddingVertical: 14, flexDirection: "row",
    alignItems: "center", justifyContent: "space-between",
    borderBottomWidth: 1, borderBottomColor: theme.borderMuted,
  },
  brand: { color: theme.text, fontSize: 22, fontWeight: "900", letterSpacing: 3 },
  subtitle: { color: theme.textSecondary, fontSize: 12, marginTop: 2 },
  iconBtn: {
    width: 38, height: 38, borderRadius: 19, backgroundColor: theme.bgSurface,
    alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: theme.border,
  },
  heroCard: {
    backgroundColor: theme.bgElevated,
    borderRadius: 22,
    padding: 16,
    borderWidth: 1,
    borderColor: theme.border,
  },
  heroBadge: {
    alignSelf: "flex-start",
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: `${theme.primary}16`,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
  },
  heroBadgeText: { color: theme.primary, fontWeight: "800", fontSize: 11, letterSpacing: 1.2 },
  heroTitle: { color: theme.text, fontSize: 26, fontWeight: "900", marginTop: 10 },
  heroText: { color: theme.textSecondary, lineHeight: 20, marginTop: 6 },
  quickGrid: { flexDirection: "row", gap: 12 },
  storyStrip: { gap: 12, paddingBottom: 6 },
  storyItem: { width: 78, alignItems: "center", gap: 7 },
  storyAvatarWrap: {
    width: 74,
    height: 74,
    borderRadius: 37,
    padding: 3,
    backgroundColor: theme.primary,
    alignItems: "center",
    justifyContent: "center",
  },
  ownStoryAvatarWrap: {
    backgroundColor: theme.bgSurface,
    borderWidth: 1,
    borderColor: theme.border,
  },
  storyAvatar: { width: 68, height: 68, borderRadius: 34, backgroundColor: theme.bgSurface },
  addStoryBadge: {
    position: "absolute",
    right: 3,
    bottom: 3,
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: theme.primary,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 2,
    borderColor: theme.bg,
  },
  storyName: { color: theme.textSecondary, fontSize: 11, fontWeight: "700", textAlign: "center" },
  quickCard: {
    flex: 1,
    backgroundColor: theme.bgElevated,
    borderRadius: 18,
    padding: 14,
    borderWidth: 1,
    borderColor: theme.border,
  },
  quickLabel: { color: theme.textMuted, fontSize: 11, fontWeight: "800", letterSpacing: 1.4 },
  quickValue: { color: theme.text, fontSize: 22, fontWeight: "900", marginTop: 8 },
  quickHint: { color: theme.textSecondary, fontSize: 12, marginTop: 4 },
  catchUpCard: {
    marginHorizontal: 16,
    marginBottom: 14,
    marginTop: 4,
    padding: 18,
    borderRadius: 22,
    backgroundColor: theme.bgElevated,
    borderWidth: 1,
    borderColor: theme.border,
  },
  catchUpBadge: {
    alignSelf: "flex-start",
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: `${theme.success}14`,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
  },
  catchUpBadgeText: { color: theme.success, fontSize: 11, fontWeight: "900", letterSpacing: 1.1 },
  catchUpTitle: { color: theme.text, fontSize: 18, fontWeight: "900", marginTop: 12 },
  catchUpText: { color: theme.textSecondary, fontSize: 13, lineHeight: 20, marginTop: 6 },
  sectionHeader: {
    paddingHorizontal: 16,
    paddingTop: 6,
    paddingBottom: 10,
  },
  sectionEyebrow: { color: theme.primary, fontSize: 11, fontWeight: "900", letterSpacing: 1.6 },
  sectionTitle: { color: theme.text, fontSize: 20, fontWeight: "900", marginTop: 4 },
  loadingMore: { color: theme.textSecondary, textAlign: "center", paddingVertical: 16 },
});
