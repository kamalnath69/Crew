import React, { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Image,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Challenge, Community, LeaderboardUser, User } from "../src/lib/api";
import { theme } from "../src/theme";
import { TierBadge } from "../src/components/TierBadge";
import {
  useGetDiscoverInsightsQuery,
  useJoinChallengeMutation,
  useSearchUsersQuery,
} from "../src/store/apiSlice";

export default function Discover() {
  const router = useRouter();
  const params = useLocalSearchParams<{ q?: string }>();
  const [q, setQ] = useState("");
  const { data, isFetching, refetch } = useGetDiscoverInsightsQuery();
  const { data: searchResults = [], isFetching: isSearching } = useSearchUsersQuery(q, {
    skip: q.trim().length === 0,
  });
  const [joinChallenge, { isLoading: isJoining }] = useJoinChallengeMutation();

  const filteredSearch = useMemo(
    () => searchResults.filter((item) => item.user_id),
    [searchResults]
  );

  useEffect(() => {
    if (typeof params.q === "string" && params.q !== q) {
      setQ(params.q.replace(/^#/, ""));
    }
  }, [params.q, q]);

  return (
    <SafeAreaView style={styles.container} edges={["top"]} testID="discover-screen">
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl tintColor={theme.primary} refreshing={isFetching} onRefresh={refetch} />}
      >
        <View style={styles.hero}>
          <Text style={styles.title}>DISCOVER YOUR NEXT EDGE</Text>
          <Text style={styles.subtitle}>
            Find rivals, coaches, communities, and fresh motivation built around your current phase.
          </Text>
          <View style={styles.searchRow}>
            <Ionicons name="search" size={18} color={theme.textSecondary} />
            <TextInput
              testID="discover-search-input"
              value={q}
              onChangeText={setQ}
              placeholder="Search athletes, trainers, crews..."
              placeholderTextColor={theme.textMuted}
              style={styles.searchInput}
              autoCapitalize="none"
            />
            {!!q && (
              <TouchableOpacity onPress={() => setQ("")}>
                <Ionicons name="close-circle" size={18} color={theme.textMuted} />
              </TouchableOpacity>
            )}
          </View>
        </View>

        {q.trim().length > 0 ? (
          <View style={styles.section}>
            <SectionHeader title="Search Results" eyebrow={isSearching ? "Searching" : `${filteredSearch.length} found`} />
            {isSearching && filteredSearch.length === 0 ? (
              <ActivityIndicator color={theme.primary} style={{ paddingVertical: 20 }} />
            ) : filteredSearch.length === 0 ? (
              <EmptyCard
                title="No matches yet"
                body="Try another handle, coach name, or goal keyword."
              />
            ) : (
              filteredSearch.map((item) => (
                <UserCard
                  key={item.user_id}
                  user={item}
                  onPress={() => router.push(`/profile/${item.user_id}` as any)}
                  cta={item.is_following ? "VIEW" : item.has_requested_follow ? "REQUESTED" : "PROFILE"}
                />
              ))
            )}
          </View>
        ) : (
          <>
            <View style={styles.section}>
              {!!data?.ai_brief && (
                <View style={styles.aiHero}>
                  <View style={styles.aiHeroTop}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.aiEyebrow}>AI DISCOVERY BRIEF</Text>
                      <Text style={styles.aiTitle}>Energy score {data.ai_brief.energy_score}</Text>
                    </View>
                    <View style={styles.aiScoreBadge}>
                      <Ionicons name="sparkles" size={16} color={theme.warning} />
                      <Text style={styles.aiScoreText}>{data.ai_brief.energy_score}</Text>
                    </View>
                  </View>
                  <Text style={styles.aiSummary}>{data.ai_brief.summary}</Text>
                  {!!data.ai_brief.focus_tags.length && (
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.aiTagRow}>
                      {data.ai_brief.focus_tags.map((tag) => (
                        <View key={tag} style={styles.aiTag}>
                          <Text style={styles.aiTagText}>{tag}</Text>
                        </View>
                      ))}
                    </ScrollView>
                  )}
                  <View style={styles.aiActionList}>
                    {data.ai_brief.smart_actions.map((action) => (
                      <TouchableOpacity key={action.title} style={styles.aiActionCard} onPress={() => router.push(action.route as any)}>
                        <Text style={styles.aiActionTitle}>{action.title}</Text>
                        <Text style={styles.aiActionBody}>{action.body}</Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                </View>
              )}
              <SectionHeader title="Your Momentum" eyebrow="Snapshot" />
              <View style={styles.highlightGrid}>
                <HighlightCard
                  label="Active streak"
                  value={`${data?.highlights.active_streak_days ?? 0}d`}
                  hint="workout days"
                  icon="flame"
                  color={theme.primary}
                />
                <HighlightCard
                  label="This week"
                  value={`${data?.highlights.workouts_this_week ?? 0}`}
                  hint="sessions logged"
                  icon="barbell"
                  color={theme.secondary}
                />
                <HighlightCard
                  label="Latest weight"
                  value={
                    data?.highlights.latest_weight_kg != null
                      ? `${data.highlights.latest_weight_kg}kg`
                      : "--"
                  }
                  hint="body check-in"
                  icon="analytics"
                  color={theme.success}
                />
                <HighlightCard
                  label="Challenges"
                  value={`${data?.highlights.joined_challenges ?? 0}`}
                  hint="joined now"
                  icon="trophy"
                  color={theme.warning}
                />
              </View>
            </View>

            <View style={styles.section}>
              <SectionHeader title="Challenge Queue" eyebrow="Retention loop" />
              {data?.challenge_preview?.length ? (
                data.challenge_preview.map((challenge) => (
                <ChallengeCard
                  key={challenge.challenge_id}
                  challenge={challenge}
                  busy={isJoining}
                  onJoin={() => joinChallenge(challenge.challenge_id)}
                  reason={data?.challenge_reasons?.[challenge.challenge_id]}
                />
              ))
              ) : (
                <EmptyCard title="No active challenges" body="Challenge cards will appear here when a new block opens." />
              )}
            </View>

            <View style={styles.section}>
              <SectionHeader title="Trainer Spotlight" eyebrow="Coaches worth watching" />
              {(data?.trainer_spotlight ?? []).map((item) => (
                <UserCard
                  key={item.user_id}
                  user={item}
                  onPress={() => router.push(`/profile/${item.user_id}` as any)}
                  cta={item.is_following ? "VIEW" : "FOLLOW"}
                  reason={data?.user_reasons?.[item.user_id]}
                />
              ))}
            </View>

            <View style={styles.section}>
              <SectionHeader title="Rival Radar" eyebrow="Similar tier athletes" />
              {(data?.rival_spotlight ?? []).map((item) => (
                <UserCard
                  key={item.user_id}
                  user={item}
                  onPress={() => router.push(`/profile/${item.user_id}` as any)}
                  cta={item.is_following ? "SCOUT" : "WATCH"}
                  reason={data?.user_reasons?.[item.user_id]}
                />
              ))}
            </View>

            <View style={styles.section}>
              <SectionHeader title="Leaderboard Pulse" eyebrow="Top athletes right now" />
              {(data?.leaderboard_preview ?? []).map((athlete, index) => (
                <LeaderboardRow
                  key={athlete.user_id}
                  athlete={athlete}
                  rank={index + 1}
                  onPress={() => router.push(`/profile/${athlete.user_id}` as any)}
                />
              ))}
            </View>

            <View style={styles.section}>
              <SectionHeader title="Community Rooms" eyebrow="Active circles" />
              {(data?.trending_communities ?? []).map((community) => (
                <CommunityCard
                  key={community.community_id}
                  community={community}
                  onPress={() => router.push(`/communities/${community.community_id}` as any)}
                  reason={data?.community_reasons?.[community.community_id]}
                />
              ))}
            </View>

            <View style={styles.section}>
              <SectionHeader title="Fresh People" eyebrow="Recommended for you" />
              {(data?.recommended_users ?? []).map((item) => (
                <UserCard
                  key={item.user_id}
                  user={item}
                  onPress={() => router.push(`/profile/${item.user_id}` as any)}
                  cta={item.is_following ? "VIEW" : "OPEN"}
                  reason={data?.user_reasons?.[item.user_id]}
                />
              ))}
            </View>
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

function SectionHeader({ title, eyebrow }: { title: string; eyebrow: string }) {
  return (
    <View style={styles.sectionHeader}>
      <View>
        <Text style={styles.eyebrow}>{eyebrow}</Text>
        <Text style={styles.sectionTitle}>{title}</Text>
      </View>
    </View>
  );
}

function HighlightCard({
  label,
  value,
  hint,
  icon,
  color,
}: {
  label: string;
  value: string;
  hint: string;
  icon: keyof typeof Ionicons.glyphMap;
  color: string;
}) {
  return (
    <View style={styles.highlightCard}>
      <View style={[styles.highlightIcon, { backgroundColor: `${color}22` }]}>
        <Ionicons name={icon} size={18} color={color} />
      </View>
      <Text style={styles.highlightLabel}>{label}</Text>
      <Text style={styles.highlightValue}>{value}</Text>
      <Text style={styles.highlightHint}>{hint}</Text>
    </View>
  );
}

function UserCard({
  user,
  onPress,
  cta,
  reason,
}: {
  user: User;
  onPress: () => void;
  cta: string;
  reason?: string;
}) {
  return (
    <TouchableOpacity style={styles.userCard} onPress={onPress}>
      <Image source={{ uri: user.avatar }} style={styles.avatar} />
      <View style={{ flex: 1 }}>
        <View style={styles.userHeading}>
          <Text style={styles.userName}>{user.name}</Text>
          <TierBadge tier={user.tier} compact />
        </View>
        <Text style={styles.userHandle}>@{user.username}</Text>
        <Text style={styles.userBio} numberOfLines={2}>
          {user.bio || "Training quietly, stacking wins, and building momentum."}
        </Text>
        {!!reason && <Text style={styles.reasonText}>{reason}</Text>}
        <View style={styles.userMetaRow}>
          <MetricPill icon="trophy" text={`${user.wins} wins`} />
          <MetricPill icon="flash" text={`${user.rating} rating`} />
          {user.is_trainer && <MetricPill icon="ribbon" text="trainer" accent={theme.warning} />}
        </View>
      </View>
      <View style={styles.userCta}>
        <Text style={styles.userCtaText}>{cta}</Text>
      </View>
    </TouchableOpacity>
  );
}

function LeaderboardRow({
  athlete,
  rank,
  onPress,
}: {
  athlete: LeaderboardUser;
  rank: number;
  onPress: () => void;
}) {
  return (
    <TouchableOpacity style={styles.leaderRow} onPress={onPress}>
      <View style={styles.rankBadge}>
        <Text style={styles.rankText}>#{rank}</Text>
      </View>
      <Image source={{ uri: athlete.avatar }} style={styles.leaderAvatar} />
      <View style={{ flex: 1 }}>
        <Text style={styles.leaderName}>{athlete.name}</Text>
        <Text style={styles.leaderSub}>
          {athlete.rating} rating | {athlete.wins} wins
        </Text>
      </View>
      <TierBadge tier={athlete.tier} compact />
    </TouchableOpacity>
  );
}

function CommunityCard({
  community,
  onPress,
  reason,
}: {
  community: Community;
  onPress: () => void;
  reason?: string;
}) {
  return (
    <TouchableOpacity style={styles.communityCard} onPress={onPress}>
      <Image source={{ uri: community.cover }} style={styles.communityCover} />
      <View style={styles.communityOverlay}>
        <Text style={styles.communityName}>{community.name}</Text>
        <Text style={styles.communityMeta}>{community.member_count} members</Text>
        {!!reason && <Text style={styles.communityReason}>{reason}</Text>}
      </View>
    </TouchableOpacity>
  );
}

function ChallengeCard({
  challenge,
  onJoin,
  busy,
  reason,
}: {
  challenge: Challenge;
  onJoin: () => void;
  busy: boolean;
  reason?: string;
}) {
  return (
    <View style={styles.challengeCard}>
      <Image source={{ uri: challenge.banner }} style={styles.challengeBanner} />
      <View style={styles.challengeBody}>
        <View style={styles.challengeHead}>
          <View>
            <Text style={styles.challengeCategory}>{challenge.category}</Text>
            <Text style={styles.challengeTitle}>{challenge.title}</Text>
          </View>
          <View style={styles.challengeReward}>
            <Ionicons name="flash" size={14} color={theme.warning} />
            <Text style={styles.challengeRewardText}>{challenge.reward_points}</Text>
          </View>
        </View>
        <Text style={styles.challengeDescription}>{challenge.description}</Text>
        {!!reason && <Text style={styles.reasonText}>{reason}</Text>}
        <View style={styles.progressTrack}>
          <View style={[styles.progressFill, { width: `${Math.max(challenge.progress_ratio * 100, 4)}%` }]} />
        </View>
        <View style={styles.challengeFooter}>
          <Text style={styles.challengeProgress}>
            {challenge.progress_value}/{challenge.goal_value} {challenge.metric_type.replaceAll("_", " ")}
          </Text>
          <TouchableOpacity
            style={[styles.challengeBtn, challenge.joined && styles.challengeBtnMuted]}
            onPress={onJoin}
            disabled={busy}
          >
            <Text style={styles.challengeBtnText}>
              {challenge.completed ? (challenge.reward_claimed ? "DONE" : "CLAIM") : challenge.joined ? "TRACKING" : "JOIN"}
            </Text>
          </TouchableOpacity>
        </View>
      </View>
    </View>
  );
}

function EmptyCard({ title, body }: { title: string; body: string }) {
  return (
    <View style={styles.emptyCard}>
      <Text style={styles.emptyTitle}>{title}</Text>
      <Text style={styles.emptyBody}>{body}</Text>
    </View>
  );
}

function MetricPill({
  icon,
  text,
  accent,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  text: string;
  accent?: string;
}) {
  return (
    <View style={[styles.metricPill, accent && { borderColor: `${accent}55`, backgroundColor: `${accent}16` }]}>
      <Ionicons name={icon} size={12} color={accent || theme.textSecondary} />
      <Text style={[styles.metricPillText, accent && { color: accent }]}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.bg },
  content: { paddingBottom: 40 },
  hero: {
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 18,
    backgroundColor: theme.bg,
    borderBottomWidth: 1,
    borderBottomColor: theme.borderMuted,
  },
  title: { color: theme.text, fontSize: 24, fontWeight: "900", letterSpacing: 1.5 },
  subtitle: { color: theme.textSecondary, marginTop: 8, lineHeight: 20 },
  searchRow: {
    marginTop: 16,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: theme.bgSurface,
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderWidth: 1,
    borderColor: theme.border,
  },
  aiHero: {
    marginBottom: 22,
    backgroundColor: theme.bgElevated,
    borderRadius: 22,
    padding: 16,
    borderWidth: 1,
    borderColor: theme.warning + "36",
  },
  aiHeroTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 12 },
  aiEyebrow: { color: theme.textMuted, fontSize: 11, fontWeight: "800", letterSpacing: 2 },
  aiTitle: { color: theme.text, fontSize: 20, fontWeight: "900", marginTop: 4 },
  aiScoreBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: theme.bgSurface,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderWidth: 1,
    borderColor: theme.border,
  },
  aiScoreText: { color: theme.text, fontWeight: "900", fontSize: 12 },
  aiSummary: { color: theme.textSecondary, lineHeight: 20, marginTop: 12 },
  aiTagRow: { gap: 8, paddingTop: 12 },
  aiTag: {
    backgroundColor: theme.bgSurface,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderWidth: 1,
    borderColor: theme.border,
  },
  aiTagText: { color: theme.text, fontWeight: "700", fontSize: 12 },
  aiActionList: { gap: 10, marginTop: 14 },
  aiActionCard: {
    borderRadius: 16,
    padding: 12,
    backgroundColor: theme.bgSurface,
    borderWidth: 1,
    borderColor: theme.border,
  },
  aiActionTitle: { color: theme.text, fontWeight: "800", fontSize: 14 },
  aiActionBody: { color: theme.textSecondary, lineHeight: 18, marginTop: 6, fontSize: 12 },
  searchInput: { flex: 1, color: theme.text, fontSize: 14 },
  section: { paddingHorizontal: 16, paddingTop: 22 },
  sectionHeader: { marginBottom: 12 },
  eyebrow: { color: theme.textMuted, fontSize: 11, fontWeight: "800", letterSpacing: 2 },
  sectionTitle: { color: theme.text, fontSize: 20, fontWeight: "900", marginTop: 4 },
  highlightGrid: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  highlightCard: {
    width: "47%",
    backgroundColor: theme.bgElevated,
    borderRadius: 18,
    padding: 14,
    borderWidth: 1,
    borderColor: theme.border,
  },
  highlightIcon: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 10,
  },
  highlightLabel: { color: theme.textMuted, fontSize: 11, letterSpacing: 1.4, fontWeight: "800" },
  highlightValue: { color: theme.text, fontSize: 24, fontWeight: "900", marginTop: 4 },
  highlightHint: { color: theme.textSecondary, fontSize: 12, marginTop: 6 },
  userCard: {
    flexDirection: "row",
    gap: 12,
    padding: 14,
    backgroundColor: theme.bgElevated,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: theme.border,
    marginBottom: 10,
    alignItems: "center",
  },
  avatar: { width: 58, height: 58, borderRadius: 29, backgroundColor: theme.bgSurface },
  userHeading: { flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 2 },
  userName: { color: theme.text, fontSize: 16, fontWeight: "800", flexShrink: 1 },
  userHandle: { color: theme.textSecondary, fontSize: 12 },
  userBio: { color: theme.textSecondary, fontSize: 12, lineHeight: 18, marginTop: 6 },
  reasonText: { color: theme.warning, fontSize: 12, lineHeight: 18, marginTop: 8, fontWeight: "700" },
  userMetaRow: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 10 },
  metricPill: {
    flexDirection: "row",
    gap: 4,
    alignItems: "center",
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 5,
    backgroundColor: theme.bgSurface,
  },
  metricPillText: { color: theme.textSecondary, fontSize: 11, fontWeight: "700" },
  userCta: {
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: theme.primary,
  },
  userCtaText: { color: "#fff", fontSize: 10, fontWeight: "900", letterSpacing: 1.4 },
  leaderRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    backgroundColor: theme.bgElevated,
    borderRadius: 16,
    padding: 12,
    borderWidth: 1,
    borderColor: theme.border,
    marginBottom: 8,
  },
  rankBadge: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: theme.bgSurface,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: theme.border,
  },
  rankText: { color: theme.warning, fontWeight: "900", fontSize: 12 },
  leaderAvatar: { width: 46, height: 46, borderRadius: 23 },
  leaderName: { color: theme.text, fontWeight: "800" },
  leaderSub: { color: theme.textSecondary, fontSize: 12, marginTop: 3 },
  communityCard: {
    height: 140,
    borderRadius: 18,
    overflow: "hidden",
    marginBottom: 10,
    backgroundColor: theme.bgElevated,
  },
  communityCover: { width: "100%", height: "100%" },
  communityOverlay: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    padding: 14,
    backgroundColor: "rgba(0,0,0,0.58)",
  },
  communityName: { color: "#fff", fontSize: 18, fontWeight: "900" },
  communityMeta: { color: "#f5f5f5", marginTop: 4, fontSize: 12 },
  communityReason: { color: "rgba(255,255,255,0.86)", marginTop: 8, fontSize: 12, lineHeight: 18 },
  challengeCard: {
    backgroundColor: theme.bgElevated,
    borderRadius: 20,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: theme.border,
    marginBottom: 12,
  },
  challengeBanner: { width: "100%", height: 110 },
  challengeBody: { padding: 14 },
  challengeHead: { flexDirection: "row", justifyContent: "space-between", gap: 12 },
  challengeCategory: { color: theme.textMuted, fontSize: 11, fontWeight: "800", letterSpacing: 1.5 },
  challengeTitle: { color: theme.text, fontSize: 18, fontWeight: "900", marginTop: 4 },
  challengeReward: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: `${theme.warning}14`,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 8,
    alignSelf: "flex-start",
  },
  challengeRewardText: { color: theme.warning, fontWeight: "900" },
  challengeDescription: { color: theme.textSecondary, lineHeight: 19, marginTop: 10 },
  progressTrack: {
    marginTop: 14,
    height: 8,
    backgroundColor: theme.bgSurface,
    borderRadius: 999,
    overflow: "hidden",
  },
  progressFill: { height: "100%", backgroundColor: theme.primary, borderRadius: 999 },
  challengeFooter: { marginTop: 12, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 },
  challengeProgress: { color: theme.textSecondary, fontSize: 12, flex: 1 },
  challengeBtn: {
    backgroundColor: theme.primary,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  challengeBtnMuted: { backgroundColor: theme.bgSurface },
  challengeBtnText: { color: "#fff", fontWeight: "900", fontSize: 11, letterSpacing: 1.4 },
  emptyCard: {
    backgroundColor: theme.bgElevated,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: theme.border,
    padding: 16,
  },
  emptyTitle: { color: theme.text, fontSize: 16, fontWeight: "800" },
  emptyBody: { color: theme.textSecondary, lineHeight: 20, marginTop: 6 },
});
