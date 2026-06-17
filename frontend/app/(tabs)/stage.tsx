import React, { useEffect, useMemo, useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  TouchableOpacity,
  TextInput,
  Image,
  Alert,
  RefreshControl,
  ActivityIndicator,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { StageSession } from "../../src/lib/api";
import { theme } from "../../src/theme";
import { TierBadge } from "../../src/components/TierBadge";
import {
  useGetLiveStagesPageQuery,
  useGetMyStagesPageQuery,
  useLazyGetStageByCodeQuery,
  useRespondToStageInviteMutation,
} from "../../src/store/apiSlice";
import { useAuth } from "../../src/lib/auth";

const PAGE_SIZE = 12;

function formatSchedule(iso: string) {
  return new Date(iso).toLocaleString([], {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export default function StageFeed() {
  const router = useRouter();
  const { user } = useAuth();
  const [code, setCode] = useState("");
  const [liveOffset, setLiveOffset] = useState(0);
  const [mineOffset, setMineOffset] = useState(0);
  const [liveStages, setLiveStages] = useState<StageSession[]>([]);
  const [myStages, setMyStages] = useState<StageSession[]>([]);
  const {
    data: livePage,
    isFetching: loadingLive,
    refetch: refetchLive,
  } = useGetLiveStagesPageQuery({ offset: liveOffset, limit: PAGE_SIZE }, { refetchOnFocus: true, refetchOnReconnect: true });
  const {
    data: myPage,
    isFetching: loadingMine,
    refetch: refetchMine,
  } = useGetMyStagesPageQuery({ offset: mineOffset, limit: PAGE_SIZE }, { refetchOnFocus: true, refetchOnReconnect: true });
  const [fetchStageByCode] = useLazyGetStageByCodeQuery();

  useEffect(() => {
    if (!livePage) return;
    setLiveStages((prev) =>
      liveOffset === 0
        ? livePage.items
        : [...prev, ...livePage.items.filter((item) => !prev.some((prevItem) => prevItem.stage_id === item.stage_id))]
    );
  }, [livePage, liveOffset]);

  useEffect(() => {
    if (!myPage) return;
    setMyStages((prev) =>
      mineOffset === 0
        ? myPage.items
        : [...prev, ...myPage.items.filter((item) => !prev.some((prevItem) => prevItem.stage_id === item.stage_id))]
    );
  }, [myPage, mineOffset]);

  const pendingInvites = useMemo(
    () =>
      myStages
        .filter((session) => session.status === "pending" && session.opponent_id === user?.user_id)
        .sort((a, b) => +new Date(a.scheduled_at) - +new Date(b.scheduled_at)),
    [myStages, user?.user_id]
  );

  const upcomingMine = useMemo(
    () =>
      myStages
        .filter((session) => {
          if (session.status === "live" || session.status === "ended" || session.status === "declined") return false;
          if (session.status === "pending") return session.host_id === user?.user_id;
          return true;
        })
        .sort((a, b) => +new Date(a.scheduled_at) - +new Date(b.scheduled_at)),
    [myStages, user?.user_id]
  );

  const joinByCode = async () => {
    if (!code.trim()) return;
    try {
      const data = await fetchStageByCode(code.trim().toUpperCase()).unwrap();
      router.push(`/stage/${data.stage_id}` as any);
    } catch {
      Alert.alert("Session not found");
    }
  };

  const onRefresh = async () => {
    setLiveOffset(0);
    setMineOffset(0);
    await Promise.all([refetchLive(), refetchMine()]);
  };

  const loadMoreLive = () => {
    if (!livePage?.has_more || loadingLive) return;
    setLiveOffset(livePage.next_offset);
  };

  const loading = loadingLive || loadingMine;

  return (
    <SafeAreaView style={styles.container} edges={["top"]} testID="stage-screen">
      <View style={styles.header}>
        <View style={{ flex: 1, paddingRight: 12 }}>
          <Text style={styles.title}>STAGE MODE</Text>
          <Text style={styles.subtitle}>Run your invite inbox, your schedule, and the live arena from one place.</Text>
        </View>
        <View style={styles.headerActions}>
          <TouchableOpacity style={styles.settingsBtn} onPress={() => router.push("/settings")}>
            <Ionicons name="settings-outline" size={19} color={theme.text} />
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.inviteBtn}
            onPress={() => router.push("/stage/invite")}
            testID="create-invite-btn"
          >
            <Ionicons name="add-circle" size={18} color="#fff" />
            <Text style={styles.inviteBtnText}>INVITE</Text>
          </TouchableOpacity>
        </View>
      </View>

      <View style={styles.heroStrip}>
        <View style={styles.heroTile}>
          <Text style={styles.heroEyebrow}>Live Arena</Text>
          <Text style={styles.heroValue}>{liveStages.length}</Text>
          <Text style={styles.heroCopy}>stages live now</Text>
        </View>
        <View style={styles.heroTile}>
          <Text style={styles.heroEyebrow}>Your Queue</Text>
          <Text style={styles.heroValue}>{upcomingMine.length}</Text>
          <Text style={styles.heroCopy}>upcoming battles</Text>
        </View>
        <View style={styles.heroTile}>
          <Text style={styles.heroEyebrow}>Needs Action</Text>
          <Text style={styles.heroValue}>{pendingInvites.length}</Text>
          <Text style={styles.heroCopy}>invite decisions</Text>
        </View>
      </View>

      <View style={styles.codeRow}>
        <Ionicons name="key-outline" size={18} color={theme.textSecondary} />
        <TextInput
          testID="stage-code-input"
          value={code}
          onChangeText={setCode}
          placeholder="Join by code (e.g. A12B3C)"
          placeholderTextColor={theme.textMuted}
          autoCapitalize="characters"
          style={styles.codeInput}
        />
        <TouchableOpacity onPress={joinByCode} style={styles.codeBtn} testID="join-by-code-btn">
          <Text style={styles.codeBtnText}>JOIN</Text>
        </TouchableOpacity>
      </View>

      <FlatList
        data={liveStages}
        keyExtractor={(session) => session.stage_id}
        refreshControl={<RefreshControl tintColor={theme.primary} refreshing={loading} onRefresh={onRefresh} />}
        ListHeaderComponent={
          <View>
            {pendingInvites.length > 0 && (
              <View>
                <Text style={styles.sectionLabel}>ACTION NEEDED</Text>
                {pendingInvites.map((session) => (
                  <InviteCard key={session.stage_id} session={session} />
                ))}
              </View>
            )}

            <Text style={styles.sectionLabel}>YOUR UPCOMING STAGES</Text>
            {upcomingMine.length > 0 ? (
              upcomingMine.map((session) => <UpcomingStageCard key={session.stage_id} session={session} />)
            ) : (
              <EmptyCard
                title="No upcoming stages"
                subtitle="Accepted battles and invites you sent will show up here."
              />
            )}

            <Text style={styles.sectionLabel}>LIVE STAGES</Text>
          </View>
        }
        ListEmptyComponent={
          loading ? (
            <ActivityIndicator color={theme.primary} style={{ marginTop: 40 }} />
          ) : (
            <EmptyCard
              title="No live stages right now"
              subtitle="When a battle starts, it will appear here so you can jump in and watch."
            />
          )
        }
        renderItem={({ item }) => <LiveStageCard session={item} />}
        onEndReached={loadMoreLive}
        onEndReachedThreshold={0.4}
        ListFooterComponent={
          <View style={{ gap: 10 }}>
            {myPage?.has_more && (
              <TouchableOpacity style={styles.loadMoreBtn} onPress={() => setMineOffset(myPage.next_offset)}>
                <Text style={styles.loadMoreBtnText}>LOAD MORE UPCOMING</Text>
              </TouchableOpacity>
            )}
            {livePage?.has_more && <Text style={styles.loadingMoreText}>Loading more live stages...</Text>}
          </View>
        }
        contentContainerStyle={{ paddingBottom: 30 }}
      />
    </SafeAreaView>
  );
}

function InviteCard({ session }: { session: StageSession }) {
  const router = useRouter();
  const [respondToInvite, { isLoading }] = useRespondToStageInviteMutation();

  const respond = async (accept: boolean) => {
    try {
      const updated = await respondToInvite({ stageId: session.stage_id, accept }).unwrap();
      if (accept) {
        router.push(`/stage/${updated.stage_id}` as any);
      }
    } catch {
      Alert.alert("Couldn't update invite");
    }
  };

  return (
    <View style={styles.inviteCard}>
      <View style={styles.inviteHeader}>
        <Image source={{ uri: session.host?.avatar }} style={styles.smallAvatar} />
        <View style={{ flex: 1 }}>
          <Text style={styles.inviteName}>{session.host?.name}</Text>
          <Text style={styles.inviteMeta}>
            {session.category} | {session.duration_min} min | {formatSchedule(session.scheduled_at)}
          </Text>
        </View>
      </View>
      <View style={styles.inviteActions}>
        <TouchableOpacity
          style={[styles.respBtn, { backgroundColor: theme.success }]}
          onPress={() => respond(true)}
          disabled={isLoading}
          testID={`accept-${session.stage_id}`}
        >
          <Text style={styles.respBtnText}>ACCEPT</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.respBtn, styles.secondaryRespBtn]}
          onPress={() => respond(false)}
          disabled={isLoading}
          testID={`decline-${session.stage_id}`}
        >
          <Text style={[styles.respBtnText, { color: theme.text }]}>DECLINE</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

function UpcomingStageCard({ session }: { session: StageSession }) {
  const router = useRouter();
  const waitingForOpponent = session.status === "pending";
  return (
    <TouchableOpacity
      style={styles.upcomingCard}
      onPress={() => router.push(`/stage/${session.stage_id}` as any)}
    >
      <View style={styles.cardHeader}>
        <Text style={[styles.statusPill, waitingForOpponent ? styles.pendingPill : styles.acceptedPill]}>
          {waitingForOpponent ? "WAITING FOR RESPONSE" : "UPCOMING"}
        </Text>
        <Text style={styles.codeText}>#{session.code}</Text>
      </View>

      <View style={styles.matchRow}>
        <MiniUser user={session.host} />
        <Text style={styles.vs}>VS</Text>
        <MiniUser user={session.opponent} />
      </View>

      <Text style={styles.metaLine}>
        {session.category} | {session.duration_min} min | {formatSchedule(session.scheduled_at)}
      </Text>
    </TouchableOpacity>
  );
}

function LiveStageCard({ session }: { session: StageSession }) {
  const router = useRouter();
  return (
    <TouchableOpacity
      onPress={() => router.push(`/stage/${session.stage_id}` as any)}
      style={styles.liveCard}
      testID={`stage-card-${session.stage_id}`}
    >
      <View style={styles.cardHeader}>
        <View style={styles.liveBadge}>
          <View style={styles.liveDot} />
          <Text style={styles.liveBadgeText}>LIVE NOW</Text>
        </View>
        <Text style={styles.codeText}>#{session.code}</Text>
      </View>

      <View style={styles.fighters}>
        <Fighter user={session.host} corner="red" score={session.host_avg} raters={session.host_raters} />
        <Text style={styles.vs}>VS</Text>
        <Fighter user={session.opponent} corner="blue" score={session.opponent_avg} raters={session.opponent_raters} />
      </View>

      <Text style={styles.metaLine}>{session.category} | {session.duration_min} min</Text>
    </TouchableOpacity>
  );
}

function MiniUser({ user }: { user: StageSession["host"] }) {
  return (
    <View style={styles.miniUser}>
      <Image source={{ uri: user?.avatar }} style={styles.smallAvatar} />
      <View style={{ flex: 1 }}>
        <Text style={styles.miniName} numberOfLines={1}>{user?.name}</Text>
        {user?.tier && <TierBadge tier={user.tier} compact />}
      </View>
    </View>
  );
}

function Fighter({ user, corner, score, raters }: any) {
  const bg = corner === "red" ? theme.primary : theme.secondary;
  return (
    <View style={{ flex: 1, alignItems: "center" }}>
      <Image source={{ uri: user?.avatar }} style={[styles.fighterAvatar, { borderColor: bg }]} />
      <Text style={styles.fighterName} numberOfLines={1}>{user?.name}</Text>
      {user?.tier && <TierBadge tier={user.tier} compact />}
      <Text style={[styles.fighterScore, { color: bg }]}>{score.toFixed(1)}</Text>
      <Text style={styles.fighterMeta}>{raters} ratings</Text>
    </View>
  );
}

function EmptyCard({ title, subtitle }: { title: string; subtitle: string }) {
  return (
    <View style={styles.emptyCard}>
      <Text style={styles.emptyTitle}>{title}</Text>
      <Text style={styles.emptySubtitle}>{subtitle}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.bg },
  header: {
    paddingHorizontal: 16,
    paddingVertical: 14,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderBottomWidth: 1,
    borderBottomColor: theme.borderMuted,
  },
  title: { color: theme.text, fontSize: 22, fontWeight: "900", letterSpacing: 3 },
  subtitle: { color: theme.textSecondary, fontSize: 12, marginTop: 2, lineHeight: 17 },
  headerActions: { flexDirection: "row", alignItems: "center", gap: 10 },
  settingsBtn: {
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: theme.bgSurface,
    borderWidth: 1,
    borderColor: theme.border,
  },
  heroStrip: { flexDirection: "row", gap: 10, paddingHorizontal: 16, paddingTop: 16 },
  heroTile: {
    flex: 1,
    backgroundColor: theme.bgElevated,
    borderRadius: 18,
    padding: 14,
    borderWidth: 1,
    borderColor: theme.border,
  },
  heroEyebrow: { color: theme.textMuted, fontSize: 10, fontWeight: "800", letterSpacing: 1.6, textTransform: "uppercase" },
  heroValue: { color: theme.text, fontSize: 24, fontWeight: "900", marginTop: 8 },
  heroCopy: { color: theme.textSecondary, fontSize: 12, marginTop: 2 },
  inviteBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: theme.primary,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 999,
  },
  inviteBtnText: { color: "#fff", fontWeight: "900", letterSpacing: 1.5, fontSize: 12 },
  codeRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: theme.bgSurface,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 6,
    margin: 16,
    borderWidth: 1,
    borderColor: theme.border,
  },
  codeInput: { flex: 1, color: theme.text, fontSize: 14, paddingVertical: 8 },
  codeBtn: { backgroundColor: theme.bg, paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999 },
  codeBtnText: { color: theme.primary, fontWeight: "900", fontSize: 12, letterSpacing: 1 },
  sectionLabel: {
    color: theme.textMuted,
    fontSize: 11,
    letterSpacing: 2,
    fontWeight: "800",
    marginHorizontal: 16,
    marginTop: 6,
    marginBottom: 8,
  },
  inviteCard: {
    marginHorizontal: 16,
    marginBottom: 10,
    padding: 14,
    backgroundColor: theme.bgElevated,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: theme.warning + "44",
  },
  inviteHeader: { flexDirection: "row", alignItems: "center", gap: 10 },
  inviteName: { color: theme.text, fontWeight: "800" },
  inviteMeta: { color: theme.textSecondary, fontSize: 12, marginTop: 4 },
  inviteActions: { flexDirection: "row", gap: 8, marginTop: 12 },
  respBtn: { flex: 1, paddingVertical: 11, borderRadius: 999, alignItems: "center" },
  secondaryRespBtn: { backgroundColor: theme.bgSurface, borderWidth: 1, borderColor: theme.border },
  respBtnText: { color: "#fff", fontWeight: "900", letterSpacing: 1 },
  upcomingCard: {
    marginHorizontal: 16,
    marginBottom: 10,
    padding: 14,
    backgroundColor: theme.bgElevated,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: theme.border,
  },
  liveCard: {
    marginHorizontal: 16,
    marginBottom: 12,
    padding: 16,
    backgroundColor: theme.bgElevated,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: theme.border,
  },
  cardHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 12 },
  statusPill: {
    overflow: "hidden",
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    fontSize: 10,
    fontWeight: "900",
    letterSpacing: 1,
  },
  pendingPill: { color: theme.warning, backgroundColor: theme.warning + "22" },
  acceptedPill: { color: theme.primary, backgroundColor: theme.primary + "22" },
  liveBadge: { flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: theme.primary + "22", borderRadius: 999, paddingHorizontal: 10, paddingVertical: 6 },
  liveDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: theme.primary },
  liveBadgeText: { color: theme.primary, fontWeight: "900", fontSize: 10, letterSpacing: 1.2 },
  codeText: { color: theme.textMuted, fontSize: 11, fontWeight: "700", letterSpacing: 1 },
  matchRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  miniUser: { flex: 1, flexDirection: "row", alignItems: "center", gap: 10 },
  smallAvatar: { width: 40, height: 40, borderRadius: 20 },
  miniName: { color: theme.text, fontWeight: "800", marginBottom: 4 },
  fighters: { flexDirection: "row", alignItems: "center" },
  fighterAvatar: { width: 60, height: 60, borderRadius: 30, borderWidth: 3 },
  fighterName: { color: theme.text, fontWeight: "800", marginTop: 6 },
  fighterScore: { fontWeight: "900", marginTop: 4, fontSize: 18 },
  fighterMeta: { color: theme.textMuted, fontSize: 10 },
  vs: { color: theme.text, fontSize: 20, fontWeight: "900", marginHorizontal: 8 },
  metaLine: { color: theme.textSecondary, fontSize: 12, marginTop: 12, textAlign: "center" },
  emptyCard: {
    marginHorizontal: 16,
    marginBottom: 14,
    padding: 18,
    borderRadius: 16,
    backgroundColor: theme.bgElevated,
    borderWidth: 1,
    borderColor: theme.border,
  },
  emptyTitle: { color: theme.text, fontWeight: "800", fontSize: 15 },
  emptySubtitle: { color: theme.textSecondary, marginTop: 6, lineHeight: 18 },
  loadMoreBtn: {
    marginHorizontal: 16,
    alignItems: "center",
    paddingVertical: 12,
    borderRadius: 999,
    backgroundColor: theme.bgSurface,
    borderWidth: 1,
    borderColor: theme.border,
  },
  loadMoreBtnText: { color: theme.primary, fontWeight: "800", letterSpacing: 1.1, fontSize: 12 },
  loadingMoreText: { color: theme.textSecondary, textAlign: "center", paddingVertical: 10 },
});
