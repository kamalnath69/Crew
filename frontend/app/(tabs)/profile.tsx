import React, { useEffect, useMemo, useState } from "react";
import {
  Alert,
  FlatList,
  Image,
  Linking,
  Share,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { BASE_URL, normalizeUser, Post, StageSession } from "../../src/lib/api";
import { theme } from "../../src/theme";
import { TierBadge } from "../../src/components/TierBadge";
import { useAuth } from "../../src/lib/auth";
import { ShareToChatSheet } from "../../src/components/ShareToChatSheet";
import { MediaRenderer } from "../../src/components/MediaRenderer";
import { ProfileHeroStats } from "../../src/components/ProfileHeroStats";
import { useGetMomentHighlightsQuery, useGetUserActiveLiveQuery, useGetUserPostsPageQuery, useGetUserStagesPageQuery } from "../../src/store/apiSlice";

type ProfileTab = "clicks" | "clips" | "articles" | "stages";
const PAGE_SIZE = 12;

function mergeUniqueById<T extends { post_id?: string; stage_id?: string }>(prev: T[], nextItems: T[], reset: boolean) {
  const next = reset
    ? nextItems
    : [...prev, ...nextItems.filter((item) => !prev.some((prevItem) => (prevItem.post_id ?? prevItem.stage_id) === (item.post_id ?? item.stage_id)))];
  if (
    prev.length === next.length &&
    prev.every((item, index) => (item.post_id ?? item.stage_id) === (next[index]?.post_id ?? next[index]?.stage_id))
  ) {
    return prev;
  }
  return next;
}

export default function Profile() {
  const { user } = useAuth();
  const router = useRouter();
  const [posts, setPosts] = useState<Post[]>([]);
  const [stages, setStages] = useState<StageSession[]>([]);
  const [tab, setTab] = useState<ProfileTab>("clicks");
  const [shareOpen, setShareOpen] = useState(false);
  const [postOffset, setPostOffset] = useState(0);
  const [stageOffset, setStageOffset] = useState(0);
  const { data: postsPage } = useGetUserPostsPageQuery(
    { userId: user?.user_id ?? "", offset: postOffset, limit: PAGE_SIZE },
    { skip: !user?.user_id }
  );
  const { data: stagesPage } = useGetUserStagesPageQuery(
    { userId: user?.user_id ?? "", offset: stageOffset, limit: PAGE_SIZE },
    { skip: !user?.user_id }
  );

  useEffect(() => {
    if (!postsPage) return;
    setPosts((prev) => mergeUniqueById(prev, postsPage.items, postOffset === 0));
  }, [postsPage, postOffset]);

  useEffect(() => {
    if (!stagesPage) return;
    setStages((prev) => mergeUniqueById(prev, stagesPage.items, stageOffset === 0));
  }, [stagesPage, stageOffset]);

  const profileUser = useMemo(() => (user ? normalizeUser(user) : null), [user]);
  const { data: activeLive } = useGetUserActiveLiveQuery(profileUser?.user_id ?? "", { skip: !profileUser?.user_id });
  const { data: momentHighlights = [] } = useGetMomentHighlightsQuery(profileUser?.user_id ?? "", {
    skip: !profileUser?.user_id,
  });
  const goals = useMemo(() => profileUser?.goals ?? [], [profileUser]);
  const statItems = useMemo(
    () =>
      !profileUser
        ? []
        : ([
            profileUser.profile_visibility?.show_click_count !== false
              ? { key: "clicks", label: "Clicks", value: `${posts.filter((post) => post.type === "post").length}` }
              : null,
            profileUser.profile_visibility?.show_crew_count !== false
              ? { key: "crew", label: "Crew", value: `${profileUser.crew_count}` }
              : null,
            profileUser.profile_visibility?.show_following_count !== false
              ? { key: "following", label: "Following", value: `${profileUser.following_count}` }
              : null,
          ].filter(Boolean) as { key: string; label: string; value: string }[]),
    [posts, profileUser]
  );

  const moments = useMemo(
    () => posts.filter((post) => post.type === "story" && post.is_active_story),
    [posts]
  );
  const metaParts = [
    profileUser?.account_type?.toUpperCase(),
    profileUser?.profile_category,
    profileUser?.profile_visibility?.show_location !== false ? profileUser?.location : null,
  ].filter(Boolean);

  const grid = useMemo(() => {
    if (tab === "clicks") return posts.filter((post) => post.type === "post");
    if (tab === "clips") return posts.filter((post) => post.type === "reel");
    if (tab === "articles") return posts.filter((post) => post.type === "article");
    return [];
  }, [posts, tab]);

  if (!profileUser) return null;

  const socialRows = [
    { key: "instagram", icon: "images-outline", value: profileUser.social_links.instagram, prefix: "https://instagram.com/" },
    { key: "tiktok", icon: "film-outline", value: profileUser.social_links.tiktok, prefix: "https://www.tiktok.com/@" },
    { key: "youtube", icon: "videocam-outline", value: profileUser.social_links.youtube, prefix: "https://youtube.com/" },
    { key: "x", icon: "at", value: profileUser.social_links.x, prefix: "https://x.com/" },
  ].filter((row) => !!row.value);

  const openUrl = async (value: string) => {
    try {
      await Linking.openURL(value.startsWith("http") ? value : `https://${value}`);
    } catch {
      Alert.alert("Couldn't open link");
    }
  };

  const shareProfileExternally = async () => {
    const target = `${BASE_URL}/profile/${profileUser.user_id}`;
    await Share.share({
      message: `${profileUser.name} (@${profileUser.username}) on Crew\n${profileUser.bio || "Check out this athlete profile"}\n${target}`,
    });
  };

  const openShareOptions = () => {
    Alert.alert("Share profile", "Choose how you want to share this profile.", [
      { text: "Cancel", style: "cancel" },
      { text: "Send in chat", onPress: () => setShareOpen(true) },
      { text: "External", onPress: shareProfileExternally },
    ]);
  };

  const createMoment = () => {
    router.push({ pathname: "/post/create", params: { type: "story" } } as any);
  };

  return (
    <SafeAreaView style={styles.container} edges={["top"]} testID="profile-screen">
      <ScrollView contentContainerStyle={{ paddingBottom: 40 }}>
        <View style={styles.headerRow}>
          <Text style={styles.handle}>@{profileUser.username}</Text>
          <View style={styles.headerActions}>
            <TouchableOpacity style={styles.headerIcon} onPress={openShareOptions}>
              <Ionicons name="share-social-outline" size={20} color={theme.text} />
            </TouchableOpacity>
            <TouchableOpacity style={styles.headerIcon} onPress={() => router.push("/settings")}>
              <Ionicons name="settings-outline" size={20} color={theme.text} />
            </TouchableOpacity>
          </View>
        </View>

        <View style={styles.profileTop}>
          <View style={styles.avatarWrap}>
            <Image source={{ uri: profileUser.avatar }} style={styles.avatar} />
            <TouchableOpacity
              style={styles.avatarEditBtn}
              onPress={() => router.push("/edit-profile")}
              testID="edit-profile-avatar-btn"
            >
              <Ionicons name="create" size={14} color={theme.text} />
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.avatarAddBtn}
              onPress={createMoment}
              testID="create-moment-from-profile"
            >
              <Ionicons name="add" size={16} color="#fff" />
            </TouchableOpacity>
          </View>
          {statItems.length > 0 ? (
            <View style={styles.statRail}>
              {statItems.map((item) => (
                <Stat key={item.key} label={item.label} value={item.value} />
              ))}
            </View>
          ) : (
            <View style={styles.statRailEmpty}>
              <Text style={styles.statRailEmptyText}>Profile counts are hidden</Text>
            </View>
          )}
        </View>

        <View style={styles.identityBlock}>
          <View style={styles.nameRow}>
            <Text style={styles.name}>{profileUser.name}</Text>
            {profileUser.verified_profile && <Ionicons name="shield-checkmark" size={18} color={theme.success} />}
          </View>
          <Text style={styles.metaLine}>
            {metaParts.join(" • ") || "Crew athlete"}
          </Text>
          <View style={styles.badgeRow}>
            <TierBadge tier={profileUser.tier} />
            {profileUser.is_trainer && profileUser.profile_visibility?.show_trainer_badge !== false && (
              <View style={styles.trainerBadge}>
                <Ionicons name="ribbon" size={11} color={theme.warning} />
                <Text style={styles.trainerText}>TRAINER</Text>
              </View>
            )}
          </View>
        </View>

        {(profileUser.profile_visibility?.show_wins_count !== false || profileUser.profile_visibility?.show_rating_count !== false) && (
          <ProfileHeroStats
            showWins={profileUser.profile_visibility?.show_wins_count !== false}
            wins={profileUser.wins}
            showRating={profileUser.profile_visibility?.show_rating_count !== false}
            rating={profileUser.rating}
          />
        )}

        {!!profileUser.bio && profileUser.profile_visibility?.show_bio !== false && <Text style={styles.bio}>{profileUser.bio}</Text>}
        <View style={styles.profileActionRow}>
          <TouchableOpacity
            style={[styles.liveActionBtn, activeLive ? styles.liveJoinBtn : styles.liveGoBtn]}
            onPress={() =>
              activeLive
                ? router.push(`/live/${activeLive.live_id}` as any)
                : router.push("/live" as any)
            }
          >
            <Ionicons name={activeLive ? "radio" : "radio-outline"} size={16} color="#fff" />
            <Text style={styles.liveActionText}>{activeLive ? "JOIN LIVE" : "GO LIVE"}</Text>
          </TouchableOpacity>
        </View>
        {!!profileUser.website && profileUser.profile_visibility?.show_website !== false && (
          <TouchableOpacity onPress={() => openUrl(profileUser.website)} style={styles.linkPill}>
            <Ionicons name="link-outline" size={14} color={theme.primary} />
            <Text style={styles.linkPillText}>{profileUser.website}</Text>
          </TouchableOpacity>
        )}

        {goals.length > 0 && profileUser.profile_visibility?.show_goals !== false && (
          <View style={styles.goalWrap}>
            {goals.map((goal) => (
              <View key={goal} style={styles.goalChip}>
                <Text style={styles.goalChipText}>{goal}</Text>
              </View>
            ))}
          </View>
        )}

        {socialRows.length > 0 && (
          <View style={styles.socialRow}>
            {socialRows.map((row) => (
              <TouchableOpacity key={row.key} style={styles.socialBtn} onPress={() => openUrl(`${row.prefix}${row.value}`)}>
                <Ionicons name={row.icon as any} size={16} color={theme.text} />
                <Text style={styles.socialText}>@{row.value}</Text>
              </TouchableOpacity>
            ))}
          </View>
        )}

        {!!moments.length && (
          <View style={styles.sectionBlock}>
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionTitle}>LIVE MOMENTS</Text>
              <TouchableOpacity onPress={() => router.push(`/moments/${profileUser.user_id}` as any)}>
                <Text style={styles.sectionAction}>Open</Text>
              </TouchableOpacity>
            </View>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 12 }}>
              {moments.map((moment) => (
                <TouchableOpacity
                  key={moment.post_id}
                  style={styles.momentCircleCard}
                  onPress={() => router.push(`/moments/${profileUser.user_id}` as any)}
                >
                  <View style={styles.momentRing}>
                    <MediaRenderer post={moment} style={styles.momentMedia} compact />
                  </View>
                  <Text style={styles.momentText} numberOfLines={1}>{moment.caption || "Moment"}</Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
          </View>
        )}

        {profileUser.profile_visibility?.show_highlights !== false && (
          <View style={styles.sectionBlock}>
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionTitle}>HIGHLIGHTS</Text>
              <TouchableOpacity onPress={() => router.push("/moments/highlights/manage" as any)}>
                <Text style={styles.sectionAction}>Manage</Text>
              </TouchableOpacity>
            </View>
            {momentHighlights.length ? (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 12 }}>
                {momentHighlights.map((highlight) => (
                  <TouchableOpacity
                    key={highlight.highlight_id}
                    style={styles.highlightCard}
                    onPress={() => router.push(`/moments/highlight/${highlight.highlight_id}` as any)}
                  >
                    <View style={styles.highlightRing}>
                      {highlight.cover_moment ? (
                        <MediaRenderer post={highlight.cover_moment} style={styles.momentMedia} compact />
                      ) : (
                        <View style={[styles.momentMedia, styles.highlightEmpty]}>
                          <Ionicons name="sparkles-outline" size={18} color={theme.textSecondary} />
                        </View>
                      )}
                    </View>
                    <Text style={styles.momentText} numberOfLines={1}>{highlight.title}</Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            ) : (
              <Text style={styles.highlightEmptyText}>Archived moments can be pinned here as highlights.</Text>
            )}
          </View>
        )}

        <View style={styles.tabs}>
          {([
            { key: "clicks", icon: "grid-outline" },
            { key: "clips", icon: "play-outline" },
            { key: "articles", icon: "document-text-outline" },
            { key: "stages", icon: "trophy-outline" },
          ] as const).map((currentTab) => (
            <TouchableOpacity
              key={currentTab.key}
              onPress={() => setTab(currentTab.key)}
              style={[styles.tab, tab === currentTab.key && styles.tabActive]}
              testID={`profile-tab-${currentTab.key}`}
            >
              <Ionicons
                name={currentTab.icon as any}
                size={20}
                color={tab === currentTab.key ? theme.text : theme.textSecondary}
              />
            </TouchableOpacity>
          ))}
        </View>

        {tab !== "stages" ? (
          <FlatList
            key={tab}
            data={grid}
            keyExtractor={(item) => item.post_id}
            numColumns={3}
            scrollEnabled={false}
            renderItem={({ item }) => (
              <TouchableOpacity
                style={styles.gridCard}
                onPress={() => router.push(`/post/${item.post_id}` as any)}
              >
                <MediaRenderer post={item} style={styles.gridMedia} compact />
                <View style={styles.gridOverlay}>
                  {item.type === "reel" && <Ionicons name="play" size={14} color="#fff" />}
                  {item.type === "article" && <Ionicons name="document-text" size={14} color="#fff" />}
                </View>
                <View style={styles.gridFooter}>
                  <Text style={styles.gridLabel} numberOfLines={1}>
                    {item.title || item.caption || (item.type === "article" ? "Article" : item.type === "reel" ? "Clip" : "Click")}
                  </Text>
                </View>
              </TouchableOpacity>
            )}
            ListEmptyComponent={<Text style={styles.emptyText}>No {tab} yet</Text>}
            ListFooterComponent={
              postsPage?.has_more ? (
                <TouchableOpacity style={styles.loadMoreBtn} onPress={() => setPostOffset(postsPage.next_offset)}>
                  <Text style={styles.loadMoreBtnText}>LOAD MORE</Text>
                </TouchableOpacity>
              ) : null
            }
          />
        ) : (
          <View style={{ paddingHorizontal: 16, paddingTop: 12 }}>
            {stages.length === 0 ? (
              <Text style={styles.emptyText}>No stage history</Text>
            ) : (
              stages.map((session) => (
                <TouchableOpacity
                  key={session.stage_id}
                  style={styles.stageRow}
                  onPress={() => router.push(`/stage/${session.stage_id}` as any)}
                >
                  <View>
                    <Text style={styles.stageOpponent}>
                      vs {session.host_id === profileUser.user_id ? session.opponent?.name : session.host?.name}
                    </Text>
                    <Text style={styles.stageMeta}>
                      {session.category} | {new Date(session.scheduled_at).toLocaleDateString()}
                    </Text>
                  </View>
                  <Text
                    style={[
                      styles.stageStatus,
                      {
                        color:
                          session.status === "live"
                            ? theme.primary
                            : session.winner_id === profileUser.user_id
                              ? theme.success
                              : session.winner_id
                                ? theme.textSecondary
                                : theme.warning,
                      },
                    ]}
                  >
                    {session.status === "live"
                      ? "LIVE"
                      : session.status === "ended"
                        ? session.winner_id === profileUser.user_id
                          ? "WON"
                          : session.winner_id
                            ? "LOST"
                            : "DRAW"
                        : session.status.toUpperCase()}
                  </Text>
                </TouchableOpacity>
              ))
            )}
            {stagesPage?.has_more && (
              <TouchableOpacity style={styles.loadMoreBtn} onPress={() => setStageOffset(stagesPage.next_offset)}>
                <Text style={styles.loadMoreBtnText}>LOAD MORE</Text>
              </TouchableOpacity>
            )}
          </View>
        )}
        <ShareToChatSheet
          visible={shareOpen}
          onClose={() => setShareOpen(false)}
          title={profileUser.name}
          subtitle={profileUser.bio || `@${profileUser.username}`}
          imageUrl={profileUser.avatar}
          shared={{ kind: "profile", id: profileUser.user_id }}
        />
      </ScrollView>
    </SafeAreaView>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.stat}>
      <Text style={styles.statValue}>{value}</Text>
      <Text style={styles.statLabel}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.bg },
  headerRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16, paddingVertical: 12 },
  handle: { color: theme.text, fontSize: 20, fontWeight: "900" },
  headerActions: { flexDirection: "row", gap: 8 },
  headerIcon: {
    width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center",
    backgroundColor: theme.bgSurface, borderWidth: 1, borderColor: theme.border,
  },
  profileTop: { flexDirection: "row", alignItems: "center", gap: 18, paddingHorizontal: 16, paddingTop: 8 },
  avatarWrap: { width: 96, height: 96, position: "relative" },
  avatar: { width: 96, height: 96, borderRadius: 48, backgroundColor: theme.bgSurface },
  avatarEditBtn: {
    position: "absolute",
    top: -2,
    right: -2,
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: theme.bgElevated,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: theme.border,
  },
  avatarAddBtn: {
    position: "absolute",
    right: -3,
    bottom: -3,
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: theme.primary,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 3,
    borderColor: theme.bg,
  },
  statRail: { flex: 1, flexDirection: "row", justifyContent: "space-between", gap: 8 },
  identityBlock: { paddingHorizontal: 16, paddingTop: 14 },
  nameRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  name: { color: theme.text, fontSize: 20, fontWeight: "900" },
  metaLine: { color: theme.textSecondary, fontSize: 12, marginTop: 4, lineHeight: 18 },
  badgeRow: { flexDirection: "row", gap: 8, marginTop: 10, flexWrap: "wrap" },
  trainerBadge: {
    flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 8, paddingVertical: 4,
    borderRadius: 6, backgroundColor: theme.warning + "22", borderWidth: 1, borderColor: theme.warning,
  },
  trainerText: { color: theme.warning, fontSize: 10, fontWeight: "800", letterSpacing: 1 },
  bio: { color: theme.text, paddingHorizontal: 16, fontSize: 14, lineHeight: 20, marginTop: 12 },
  profileActionRow: { paddingHorizontal: 16, marginTop: 12, flexDirection: "row" },
  liveActionBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 999,
  },
  liveGoBtn: { backgroundColor: theme.primary },
  liveJoinBtn: { backgroundColor: "#ff453a" },
  liveActionText: { color: "#fff", fontWeight: "900", letterSpacing: 1 },
  linkPill: {
    marginHorizontal: 16, marginTop: 12, alignSelf: "flex-start", flexDirection: "row", alignItems: "center",
    gap: 6, backgroundColor: theme.bgSurface, borderWidth: 1, borderColor: theme.border, borderRadius: 999,
    paddingHorizontal: 12, paddingVertical: 8,
  },
  linkPillText: { color: theme.primary, fontWeight: "700" },
  goalWrap: { flexDirection: "row", flexWrap: "wrap", gap: 8, paddingHorizontal: 16, marginTop: 12 },
  goalChip: { backgroundColor: theme.primary + "18", borderRadius: 999, paddingHorizontal: 12, paddingVertical: 8, borderWidth: 1, borderColor: theme.primary + "33" },
  goalChipText: { color: theme.text, fontWeight: "700", fontSize: 12 },
  socialRow: { flexDirection: "row", flexWrap: "wrap", gap: 8, paddingHorizontal: 16, marginTop: 12 },
  socialBtn: {
    flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: theme.bgSurface,
    borderWidth: 1, borderColor: theme.border, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 8,
  },
  socialText: { color: theme.text, fontWeight: "700", fontSize: 12 },
  stat: { flex: 1, alignItems: "center", minWidth: 58 },
  statValue: { color: theme.text, fontSize: 20, fontWeight: "900" },
  statLabel: { color: theme.textSecondary, fontSize: 11, fontWeight: "700", marginTop: 3 },
  statRailEmpty: {
    flex: 1,
    minHeight: 72,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: theme.border,
    backgroundColor: theme.bgSurface,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 14,
  },
  statRailEmptyText: { color: theme.textSecondary, fontWeight: "700", textAlign: "center" },
  sectionBlock: { paddingHorizontal: 16, marginTop: 18 },
  sectionHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 10 },
  sectionTitle: { color: theme.textMuted, fontSize: 11, fontWeight: "800", letterSpacing: 2, marginBottom: 10 },
  sectionAction: { color: theme.primary, fontSize: 12, fontWeight: "800" },
  momentCircleCard: { width: 78, alignItems: "center", gap: 8 },
  highlightCard: { width: 84, alignItems: "center", gap: 8 },
  momentRing: {
    width: 82,
    height: 82,
    borderRadius: 41,
    padding: 3,
    backgroundColor: theme.primary,
    alignItems: "center",
    justifyContent: "center",
  },
  highlightRing: {
    width: 82,
    height: 82,
    borderRadius: 41,
    padding: 3,
    backgroundColor: theme.bgSurface,
    borderWidth: 1,
    borderColor: theme.border,
    alignItems: "center",
    justifyContent: "center",
  },
  momentMedia: {
    width: 76, height: 76, borderRadius: 38, overflow: "hidden", backgroundColor: theme.bgSurface,
    borderWidth: 1, borderColor: theme.border,
  },
  highlightEmpty: { alignItems: "center", justifyContent: "center" },
  momentText: { color: theme.textSecondary, fontWeight: "700", fontSize: 11, textAlign: "center" },
  highlightEmptyText: { color: theme.textSecondary, fontSize: 12, lineHeight: 18 },
  tabs: { flexDirection: "row", borderTopWidth: 1, borderBottomWidth: 1, borderColor: theme.borderMuted, marginTop: 18 },
  tab: { flex: 1, alignItems: "center", paddingVertical: 12 },
  tabActive: { borderBottomWidth: 1.5, borderBottomColor: theme.text },
  gridCard: { width: "33.3333%", padding: 1, position: "relative" },
  gridMedia: { width: "100%", aspectRatio: 1, backgroundColor: theme.bgSurface },
  gridOverlay: {
    position: "absolute",
    top: 8,
    right: 8,
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: "rgba(0,0,0,0.35)",
    alignItems: "center",
    justifyContent: "center",
  },
  gridFooter: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: 8,
    paddingVertical: 8,
    backgroundColor: "rgba(0,0,0,0.28)",
  },
  gridLabel: { color: "#fff", fontSize: 11, fontWeight: "700" },
  emptyText: { color: theme.textSecondary, textAlign: "center", padding: 30 },
  stageRow: {
    flexDirection: "row", justifyContent: "space-between", alignItems: "center", padding: 14, backgroundColor: theme.bgElevated,
    borderRadius: 14, marginBottom: 8, borderWidth: 1, borderColor: theme.border,
  },
  stageOpponent: { color: theme.text, fontWeight: "800" },
  stageMeta: { color: theme.textSecondary, fontSize: 12, marginTop: 4 },
  stageStatus: { fontSize: 11, fontWeight: "900", letterSpacing: 1.5 },
  loadMoreBtn: {
    marginTop: 16,
    alignSelf: "center",
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 999,
    backgroundColor: theme.bgSurface,
    borderWidth: 1,
    borderColor: theme.border,
  },
  loadMoreBtnText: { color: theme.primary, fontWeight: "800", letterSpacing: 1.2, fontSize: 12 },
});
