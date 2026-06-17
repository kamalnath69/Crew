import React, { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Image,
  Linking,
  Modal,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import {
  api,
  BASE_URL,
  normalizeUser,
  Post,
  StageSession,
  SuggestedProfile,
  User,
} from "../../src/lib/api";
import { theme } from "../../src/theme";
import { TierBadge } from "../../src/components/TierBadge";
import { useAuth } from "../../src/lib/auth";
import { ShareToChatSheet } from "../../src/components/ShareToChatSheet";
import { MediaRenderer } from "../../src/components/MediaRenderer";
import { ProfileHeroStats } from "../../src/components/ProfileHeroStats";
import { ProfileRateButton } from "../../src/components/ProfileRateButton";
import {
  useGetMomentHighlightsQuery,
  useGetMutualCrewQuery,
  useGetSuggestedProfilesQuery,
  useGetUserActiveLiveQuery,
  useGetUserPostsPageQuery,
  useGetUserStagesPageQuery,
  useSendMessageRequestMutation,
} from "../../src/store/apiSlice";
import { formatCompactCount, parseCompactCount } from "../../src/lib/counts";

const PAGE_SIZE = 12;
type ProfileTab = "clicks" | "clips" | "articles" | "stages";

function mergeUniqueById<T extends { user_id?: string; post_id?: string; stage_id?: string }>(
  prev: T[],
  nextItems: T[],
  reset: boolean
) {
  const next = reset
    ? nextItems
    : [
        ...prev,
        ...nextItems.filter(
          (item) =>
            !prev.some(
              (prevItem) =>
                (prevItem.user_id ?? prevItem.post_id ?? prevItem.stage_id) ===
                (item.user_id ?? item.post_id ?? item.stage_id)
            )
        ),
      ];
  if (
    prev.length === next.length &&
    prev.every(
      (item, index) =>
        (item.user_id ?? item.post_id ?? item.stage_id) ===
        (next[index]?.user_id ?? next[index]?.post_id ?? next[index]?.stage_id)
    )
  ) {
    return prev;
  }
  return next;
}

export default function UserProfile() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { user: me } = useAuth();
  const [user, setUser] = useState<User | null>(null);
  const [tab, setTab] = useState<ProfileTab>("clicks");
  const [posts, setPosts] = useState<Post[]>([]);
  const [stages, setStages] = useState<StageSession[]>([]);
  const [following, setFollowing] = useState(false);
  const [requested, setRequested] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [messageOpen, setMessageOpen] = useState(false);
  const [firstMessage, setFirstMessage] = useState("");
  const [postOffset, setPostOffset] = useState(0);
  const [stageOffset, setStageOffset] = useState(0);
  const [mutualOffset, setMutualOffset] = useState(0);
  const [suggestionOffset, setSuggestionOffset] = useState(0);
  const [mutualCrew, setMutualCrew] = useState<User[]>([]);
  const [suggestions, setSuggestions] = useState<SuggestedProfile[]>([]);
  const [reactingProfile, setReactingProfile] = useState(false);

  const [sendMessageRequest, { isLoading: isSendingMessageRequest }] = useSendMessageRequestMutation();
  const { data: activeLive } = useGetUserActiveLiveQuery(id ?? "", { skip: !id });
  const { data: postsPage } = useGetUserPostsPageQuery(
    { userId: id ?? "", offset: postOffset, limit: PAGE_SIZE },
    { skip: !id }
  );
  const { data: stagesPage } = useGetUserStagesPageQuery(
    { userId: id ?? "", offset: stageOffset, limit: PAGE_SIZE },
    { skip: !id }
  );
  const { data: mutualPage, isFetching: isFetchingMutual } = useGetMutualCrewQuery(
    { userId: id ?? "", offset: mutualOffset, limit: 6 },
    { skip: !id || !me?.user_id || me.user_id === id }
  );
  const { data: suggestionPage, isFetching: isFetchingSuggestions } = useGetSuggestedProfilesQuery(
    { offset: suggestionOffset, limit: 8 },
    { skip: !me?.user_id }
  );
  const { data: momentHighlights = [] } = useGetMomentHighlightsQuery(id ?? "", {
    skip: !id,
  });

  useEffect(() => {
    const load = async () => {
      try {
        const response = await api.get(`/users/${id}`);
        const normalized = normalizeUser(response.data);
        setUser(normalized);
        setFollowing(Boolean(normalized.is_following));
        setRequested(Boolean(normalized.has_requested_follow));
      } catch {}
    };
    load();
  }, [id]);

  useEffect(() => {
    setTab("clicks");
    setMutualOffset(0);
    setSuggestionOffset(0);
    setPostOffset(0);
    setStageOffset(0);
    setMutualCrew([]);
    setSuggestions([]);
    setPosts([]);
    setStages([]);
  }, [id]);

  useEffect(() => {
    if (!mutualPage) return;
    setMutualCrew((prev) => mergeUniqueById(prev, mutualPage.items, mutualOffset === 0));
  }, [mutualOffset, mutualPage]);

  useEffect(() => {
    if (!suggestionPage) return;
    const filtered = suggestionPage.items.filter((item) => item.user_id !== id);
    setSuggestions((prev) => mergeUniqueById(prev, filtered, suggestionOffset === 0));
  }, [id, suggestionOffset, suggestionPage]);

  useEffect(() => {
    if (!postsPage) return;
    setPosts((prev) => mergeUniqueById(prev, postsPage.items, postOffset === 0));
  }, [postOffset, postsPage]);

  useEffect(() => {
    if (!stagesPage) return;
    setStages((prev) => mergeUniqueById(prev, stagesPage.items, stageOffset === 0));
  }, [stageOffset, stagesPage]);

  const toggleFollow = async () => {
    if (!user) return;
    try {
      if (following || requested) {
        await api.post("/crew/unfollow", { user_id: user.user_id });
        if (following) {
          setUser({ ...user, crew_count: formatCompactCount(Math.max(0, parseCompactCount(user.crew_count) - 1)) });
        }
        setFollowing(false);
        setRequested(false);
        return;
      }

      const { data } = await api.post("/crew/follow", { user_id: user.user_id });
      if (data?.status === "requested") {
        setRequested(true);
      } else {
        setFollowing(true);
        setRequested(false);
        setUser({ ...user, crew_count: formatCompactCount(parseCompactCount(user.crew_count) + 1) });
      }
    } catch {}
  };

  const openMessageComposer = () => {
    if (!user) return;
    setFirstMessage(`Hey ${user.name.split(" ")[0]}, wanted to connect.`);
    setMessageOpen(true);
  };

  const submitFirstMessage = async () => {
    if (!user) return;
    const text = firstMessage.trim();
    if (!text) {
      Alert.alert("Add a message", "Write the first message you want to send.");
      return;
    }
    try {
      const data = await sendMessageRequest({ targetUserId: user.user_id, text }).unwrap();
      setMessageOpen(false);
      setFirstMessage("");
      if (data.status === "existing_chat" && data.chat?.chat_id) {
        router.push(`/chat/${data.chat.chat_id}` as any);
        return;
      }
      Alert.alert(
        "Message request sent",
        `${user.name} will see this in inbox requests. The chat will appear for both of you after they accept.`
      );
    } catch (error: any) {
      const message =
        error?.data?.detail ||
        error?.message ||
        "Couldn't send the first message request right now.";
      Alert.alert("Couldn't send message", String(message));
    }
  };

  const shareProfileExternally = async () => {
    if (!user) return;
    await Share.share({
      message: `${user.name} (@${user.username}) on Crew\n${user.bio || "Check out this athlete profile"}\n${BASE_URL}/profile/${user.user_id}`,
    });
  };

  const openShareOptions = () => {
    Alert.alert("Share profile", "Choose how you want to share this profile.", [
      { text: "Cancel", style: "cancel" },
      { text: "Send in chat", onPress: () => setShareOpen(true) },
      { text: "External", onPress: shareProfileExternally },
    ]);
  };

  const openUrl = async (value: string) => {
    try {
      await Linking.openURL(value.startsWith("http") ? value : `https://${value}`);
    } catch {
      Alert.alert("Couldn't open link");
    }
  };

  const moments = posts.filter((post) => post.type === "story" && post.is_active_story);
  const grid = useMemo(() => {
    if (tab === "clicks") return posts.filter((post) => post.type === "post");
    if (tab === "clips") return posts.filter((post) => post.type === "reel");
    if (tab === "articles") return posts.filter((post) => post.type === "article");
    return [];
  }, [posts, tab]);
  const socialRows = [
    { key: "instagram", icon: "images-outline", value: user?.social_links?.instagram, prefix: "https://instagram.com/" },
    { key: "tiktok", icon: "film-outline", value: user?.social_links?.tiktok, prefix: "https://www.tiktok.com/@" },
    { key: "youtube", icon: "videocam-outline", value: user?.social_links?.youtube, prefix: "https://youtube.com/" },
    { key: "x", icon: "at", value: user?.social_links?.x, prefix: "https://x.com/" },
  ].filter((row) => !!row.value);
  const statItems =
    !user
      ? []
      : ([
          user.profile_visibility?.show_click_count !== false
            ? { key: "clicks", label: "Clicks", value: `${posts.filter((post) => post.type === "post").length}` }
            : null,
          user.profile_visibility?.show_crew_count !== false
            ? { key: "crew", label: "Crew", value: `${user.crew_count}` }
            : null,
          user.profile_visibility?.show_following_count !== false
            ? { key: "following", label: "Following", value: `${user.following_count}` }
            : null,
        ].filter(Boolean) as { key: string; label: string; value: string }[]);

  if (!user) return null;

  const isMe = me?.user_id === user.user_id;
  const goals = user.goals ?? [];
  const metaParts = [
    user.account_type?.toUpperCase(),
    user.profile_category,
    user.profile_visibility?.show_location !== false ? user.location : null,
  ].filter(Boolean);
  const reactToProfile = async (reaction: "thumbs_up" | "heart" | "fire" | "beast_mode") => {
    if (!user || isMe || reactingProfile) return;
    setReactingProfile(true);
    try {
      const response = await api.post(`/users/${user.user_id}/react`, { reaction });
      setUser(normalizeUser(response.data));
    } catch (error: any) {
      Alert.alert("Couldn't react", error?.response?.data?.detail ?? "Please try again.");
    } finally {
      setReactingProfile(false);
    }
  };

  return (
    <SafeAreaView style={styles.container} edges={["top"]} testID={`profile-${user.user_id}`}>
      <ScrollView contentContainerStyle={styles.scrollContent}>
        <View style={styles.headerRow}>
          <TouchableOpacity style={styles.headerIcon} onPress={() => router.back()}>
            <Ionicons name="chevron-back" size={20} color={theme.text} />
          </TouchableOpacity>
          <Text style={styles.handle}>@{user.username}</Text>
          <TouchableOpacity style={styles.headerIcon} onPress={openShareOptions}>
            <Ionicons name="share-social-outline" size={20} color={theme.text} />
          </TouchableOpacity>
        </View>

        <View style={styles.profileTop}>
          <View style={styles.avatarWrap}>
            <Image source={{ uri: user.avatar }} style={styles.avatar} />
            {!!moments.length && (
              <TouchableOpacity
                style={styles.avatarPlayBtn}
                onPress={() => router.push(`/moments/${user.user_id}` as any)}
              >
                <Ionicons name="play" size={14} color="#fff" />
              </TouchableOpacity>
            )}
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
            <Text style={styles.name}>{user.name}</Text>
            {user.verified_profile && <Ionicons name="shield-checkmark" size={18} color={theme.success} />}
          </View>
          <Text style={styles.metaLine}>
            {metaParts.join(" | ") || "Crew athlete"}
          </Text>
          <View style={styles.badgeRow}>
            <TierBadge tier={user.tier} />
            {user.is_trainer && user.profile_visibility?.show_trainer_badge !== false && (
              <View style={styles.trainerBadge}>
                <Ionicons name="ribbon" size={11} color={theme.warning} />
                <Text style={styles.trainerText}>TRAINER</Text>
              </View>
            )}
          </View>
        </View>

        {(user.profile_visibility?.show_wins_count !== false || user.profile_visibility?.show_rating_count !== false) && (
          <ProfileHeroStats
            showWins={user.profile_visibility?.show_wins_count !== false}
            wins={user.wins}
            showRating={user.profile_visibility?.show_rating_count !== false}
            rating={user.rating}
          />
        )}

        {!!user.bio && user.profile_visibility?.show_bio !== false && <Text style={styles.bio}>{user.bio}</Text>}
        {(user.pronouns || (user.profile_visibility?.show_location !== false && user.location)) && (
          <Text style={styles.metaText}>
            {[user.pronouns, user.profile_visibility?.show_location !== false ? user.location : null].filter(Boolean).join(" | ")}
          </Text>
        )}
        {!!user.website && user.profile_visibility?.show_website !== false && (
          <TouchableOpacity style={styles.linkPill} onPress={() => openUrl(user.website)}>
            <Ionicons name="link-outline" size={14} color={theme.primary} />
            <Text style={styles.linkPillText}>{user.website}</Text>
          </TouchableOpacity>
        )}

        {goals.length > 0 && user.profile_visibility?.show_goals !== false && (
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

        {!isMe && (
          <View style={styles.actionCluster}>
            <View style={styles.primaryActionRow}>
              <TouchableOpacity
                style={[
                  styles.primaryActionBtn,
                  following || requested ? styles.primaryActionMuted : styles.primaryActionFilled,
                ]}
                onPress={toggleFollow}
                testID="follow-btn"
              >
                <Ionicons
                  name={following || requested ? "checkmark-circle-outline" : "people-outline"}
                  size={18}
                  color={following || requested ? theme.text : "#fff"}
                />
                <Text style={[styles.primaryActionText, following || requested ? styles.primaryActionTextMuted : null]}>
                  {following ? "IN CREW" : requested ? "REQUESTED" : user.is_private ? "REQUEST CREW" : "JOIN CREW"}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.primaryActionSecondary}
                onPress={openMessageComposer}
                testID="profile-message-btn"
              >
                <Ionicons name="chatbubble-ellipses-outline" size={18} color={theme.text} />
                <Text style={styles.primaryActionSecondaryText}>MESSAGE</Text>
              </TouchableOpacity>
            </View>

            <View style={styles.secondaryActionRow}>
              {activeLive && (
                <TouchableOpacity
                  style={[styles.secondaryActionPill, styles.livePill]}
                  onPress={() => router.push(`/live/${activeLive.live_id}` as any)}
                  testID="profile-live-btn"
                >
                  <Ionicons name="radio" size={16} color="#fff" />
                  <Text style={styles.secondaryActionText}>JOIN LIVE</Text>
                </TouchableOpacity>
              )}
              {user.is_trainer && (
                <TouchableOpacity
                  style={[styles.secondaryActionPill, styles.trainerPill]}
                  onPress={() => router.push(`/trainer/${user.user_id}` as any)}
                  testID="profile-subs-btn"
                >
                  <Ionicons name="ribbon-outline" size={16} color="#000" />
                  <Text style={styles.secondaryActionTextDark}>SUBS</Text>
                </TouchableOpacity>
              )}
              <TouchableOpacity style={styles.secondaryActionPill} onPress={() => router.push("/stage/invite")} testID="profile-invite-btn">
                <Ionicons name="trophy-outline" size={16} color={theme.text} />
                <Text style={styles.secondaryActionTextMuted}>INVITE</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.secondaryActionPill} onPress={openShareOptions} testID="profile-share-btn">
                <Ionicons name="share-social-outline" size={16} color={theme.text} />
                <Text style={styles.secondaryActionTextMuted}>SHARE</Text>
              </TouchableOpacity>
            </View>

            <ProfileRateButton
              activeReaction={user.user_profile_reaction}
              reactionCounts={user.profile_reaction_counts}
              disabled={reactingProfile}
              onReact={reactToProfile}
            />
          </View>
        )}

        {!isMe && user.is_private && !following && (
          <View style={styles.privateBanner}>
            <Ionicons name="lock-closed-outline" size={16} color={theme.textSecondary} />
            <Text style={styles.privateHint}>
              This account is private. Approved crew members can view full clicks, clips, and progress updates.
            </Text>
          </View>
        )}

        {!!moments.length && (
          <View style={styles.sectionBlock}>
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionTitle}>LIVE MOMENTS</Text>
              <TouchableOpacity onPress={() => router.push(`/moments/${user.user_id}` as any)}>
                <Text style={styles.sectionAction}>Open</Text>
              </TouchableOpacity>
            </View>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.rowScroller}>
              {moments.map((moment) => (
                <TouchableOpacity
                  key={moment.post_id}
                  style={styles.momentCircleCard}
                  onPress={() => router.push(`/moments/${user.user_id}` as any)}
                >
                  <View style={styles.momentRing}>
                    <MediaRenderer post={moment} style={styles.momentMedia} compact />
                  </View>
                  <Text style={styles.momentText} numberOfLines={1}>
                    {moment.caption || "Moment"}
                  </Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
          </View>
        )}

        {user.profile_visibility?.show_highlights !== false && !!momentHighlights.length && (
          <View style={styles.sectionBlock}>
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionTitle}>HIGHLIGHTS</Text>
            </View>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.rowScroller}>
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
                  <Text style={styles.momentText} numberOfLines={1}>
                    {highlight.title}
                  </Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
          </View>
        )}

        {!isMe && mutualCrew.length > 0 && (
          <View style={styles.sectionBlock}>
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionTitle}>MUTUAL CREW MATES</Text>
              {mutualPage?.has_more && (
                <TouchableOpacity onPress={() => setMutualOffset(mutualPage.next_offset)} disabled={isFetchingMutual}>
                  <Text style={styles.sectionAction}>{isFetchingMutual ? "Loading..." : "More"}</Text>
                </TouchableOpacity>
              )}
            </View>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.rowScroller}>
              {mutualCrew.map((crewMate) => (
                <TouchableOpacity
                  key={crewMate.user_id}
                  style={styles.personCard}
                  onPress={() => router.push(`/profile/${crewMate.user_id}` as any)}
                >
                  <Image source={{ uri: crewMate.avatar }} style={styles.personAvatar} />
                  <Text style={styles.personName} numberOfLines={1}>
                    {crewMate.name}
                  </Text>
                  <Text style={styles.personHandle} numberOfLines={1}>
                    @{crewMate.username}
                  </Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
          </View>
        )}

        {suggestions.length > 0 && (
          <View style={styles.sectionBlock}>
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionTitle}>SUGGESTED TO CHECK</Text>
              {suggestionPage?.has_more && (
                <TouchableOpacity
                  onPress={() => setSuggestionOffset(suggestionPage.next_offset)}
                  disabled={isFetchingSuggestions}
                >
                  <Text style={styles.sectionAction}>{isFetchingSuggestions ? "Loading..." : "More"}</Text>
                </TouchableOpacity>
              )}
            </View>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.rowScroller}>
              {suggestions.map((suggestedUser) => (
                <TouchableOpacity
                  key={suggestedUser.user_id}
                  style={styles.personCard}
                  onPress={() => router.push(`/profile/${suggestedUser.user_id}` as any)}
                >
                  <Image source={{ uri: suggestedUser.avatar }} style={styles.personAvatar} />
                  <Text style={styles.personName} numberOfLines={1}>
                    {suggestedUser.name}
                  </Text>
                  <Text style={styles.personHandle} numberOfLines={1}>
                    @{suggestedUser.username}
                  </Text>
                  <Text style={styles.personMeta}>{suggestedUser.mutual_count ?? 0} mutual</Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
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
              <TouchableOpacity style={styles.gridCard} onPress={() => router.push(`/post/${item.post_id}` as any)}>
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
            ListEmptyComponent={
              <Text style={styles.emptyText}>
                {user.is_private && !following ? "Private entries" : `No ${tab} yet`}
              </Text>
            }
            ListFooterComponent={
              postsPage?.has_more ? (
                <TouchableOpacity style={styles.loadMoreBtn} onPress={() => setPostOffset(postsPage.next_offset)}>
                  <Text style={styles.loadMoreBtnText}>LOAD MORE</Text>
                </TouchableOpacity>
              ) : null
            }
          />
        ) : (
          <View style={styles.stageListWrap}>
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
                      vs {session.host_id === user.user_id ? session.opponent?.name : session.host?.name}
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
                            : session.winner_id === user.user_id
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
                        ? session.winner_id === user.user_id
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

        <View style={{ height: 28 }} />
      </ScrollView>

      <ShareToChatSheet
        visible={shareOpen}
        onClose={() => setShareOpen(false)}
        title={user.name}
        subtitle={user.bio || `@${user.username}`}
        imageUrl={user.avatar}
        shared={{ kind: "profile", id: user.user_id }}
      />

      <Modal visible={messageOpen} animationType="slide" transparent onRequestClose={() => setMessageOpen(false)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Send first message</Text>
            <Text style={styles.modalSubtitle}>
              {user.name} will need to accept this request before the chat shows in both inboxes.
            </Text>
            <TextInput
              value={firstMessage}
              onChangeText={setFirstMessage}
              placeholder="Write your first message"
              placeholderTextColor={theme.textMuted}
              multiline
              maxLength={1000}
              style={styles.messageInput}
              autoFocus
              testID="first-message-input"
            />
            <View style={styles.modalActions}>
              <TouchableOpacity
                style={[styles.modalBtn, styles.modalGhostBtn]}
                onPress={() => setMessageOpen(false)}
                disabled={isSendingMessageRequest}
              >
                <Text style={styles.modalGhostText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.modalBtn, styles.modalPrimaryBtn]}
                onPress={submitFirstMessage}
                disabled={isSendingMessageRequest}
                testID="send-first-message-btn"
              >
                {isSendingMessageRequest ? (
                  <ActivityIndicator color="#fff" size="small" />
                ) : (
                  <Text style={styles.modalPrimaryText}>Send request</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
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
  scrollContent: { paddingBottom: 28 },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  handle: { color: theme.text, fontSize: 20, fontWeight: "900" },
  headerIcon: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: theme.bgSurface,
    borderWidth: 1,
    borderColor: theme.border,
  },
  profileTop: {
    flexDirection: "row",
    alignItems: "center",
    gap: 18,
    paddingHorizontal: 16,
    paddingTop: 8,
  },
  avatarWrap: { width: 96, height: 96, position: "relative" },
  avatar: { width: 96, height: 96, borderRadius: 48, backgroundColor: theme.bgSurface },
  avatarPlayBtn: {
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
  identityBlock: { paddingHorizontal: 16, paddingTop: 14 },
  nameRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  name: { color: theme.text, fontSize: 20, fontWeight: "900" },
  metaLine: { color: theme.textSecondary, fontSize: 12, marginTop: 4, lineHeight: 18 },
  badgeRow: { flexDirection: "row", gap: 8, marginTop: 10, flexWrap: "wrap" },
  trainerBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    backgroundColor: theme.warning + "22",
    borderWidth: 1,
    borderColor: theme.warning,
  },
  trainerText: { color: theme.warning, fontSize: 10, fontWeight: "800", letterSpacing: 1 },
  bio: { color: theme.text, paddingHorizontal: 16, fontSize: 14, lineHeight: 20, marginTop: 12 },
  metaText: { color: theme.textSecondary, paddingHorizontal: 16, marginTop: 6, fontSize: 12 },
  linkPill: {
    marginHorizontal: 16,
    marginTop: 12,
    alignSelf: "flex-start",
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: theme.bgSurface,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  linkPillText: { color: theme.primary, fontWeight: "700" },
  goalWrap: { flexDirection: "row", flexWrap: "wrap", gap: 8, paddingHorizontal: 16, marginTop: 12 },
  goalChip: {
    backgroundColor: theme.primary + "18",
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderWidth: 1,
    borderColor: theme.primary + "33",
  },
  goalChipText: { color: theme.text, fontWeight: "700", fontSize: 12 },
  socialRow: { flexDirection: "row", flexWrap: "wrap", gap: 8, paddingHorizontal: 16, marginTop: 12 },
  socialBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: theme.bgSurface,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  socialText: { color: theme.text, fontWeight: "700", fontSize: 12 },
  actionCluster: { paddingHorizontal: 16, marginTop: 16, gap: 10 },
  primaryActionRow: { flexDirection: "row", gap: 10 },
  primaryActionBtn: {
    flex: 1,
    minHeight: 48,
    borderRadius: 16,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingHorizontal: 14,
  },
  primaryActionFilled: { backgroundColor: theme.primary },
  primaryActionMuted: {
    backgroundColor: theme.bgSurface,
    borderWidth: 1,
    borderColor: theme.border,
  },
  primaryActionText: { color: "#fff", fontWeight: "900", letterSpacing: 0.5, fontSize: 12 },
  primaryActionTextMuted: { color: theme.text },
  primaryActionSecondary: {
    flex: 1,
    minHeight: 48,
    borderRadius: 16,
    backgroundColor: theme.bgElevated,
    borderWidth: 1,
    borderColor: theme.border,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingHorizontal: 14,
  },
  primaryActionSecondaryText: { color: theme.text, fontWeight: "900", letterSpacing: 0.5, fontSize: 12 },
  secondaryActionRow: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  secondaryActionPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 999,
    backgroundColor: theme.bgSurface,
    borderWidth: 1,
    borderColor: theme.border,
  },
  livePill: { backgroundColor: "#ff453a", borderColor: "#ff453a" },
  trainerPill: { backgroundColor: theme.warning, borderColor: theme.warning },
  secondaryActionText: { color: "#fff", fontWeight: "900", letterSpacing: 0.5, fontSize: 12 },
  secondaryActionTextDark: { color: "#000", fontWeight: "900", letterSpacing: 0.5, fontSize: 12 },
  secondaryActionTextMuted: { color: theme.text, fontWeight: "800", letterSpacing: 0.5, fontSize: 12 },
  privateBanner: {
    marginHorizontal: 16,
    marginTop: 14,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: theme.border,
    backgroundColor: theme.bgSurface,
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
  },
  privateHint: { color: theme.textSecondary, flex: 1, lineHeight: 18 },
  sectionBlock: { paddingHorizontal: 16, marginTop: 18 },
  sectionHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 10 },
  sectionTitle: { color: theme.textMuted, fontSize: 11, fontWeight: "800", letterSpacing: 2 },
  sectionAction: { color: theme.primary, fontSize: 12, fontWeight: "800" },
  rowScroller: { gap: 12 },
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
    width: 76,
    height: 76,
    borderRadius: 38,
    overflow: "hidden",
    backgroundColor: theme.bgSurface,
    borderWidth: 1,
    borderColor: theme.border,
  },
  highlightEmpty: { alignItems: "center", justifyContent: "center" },
  momentText: { color: theme.textSecondary, fontWeight: "700", fontSize: 11, textAlign: "center" },
  personCard: {
    width: 110,
    backgroundColor: theme.bgElevated,
    borderRadius: 18,
    padding: 12,
    borderWidth: 1,
    borderColor: theme.border,
    alignItems: "center",
  },
  personAvatar: { width: 56, height: 56, borderRadius: 28, backgroundColor: theme.bgSurface },
  personName: { color: theme.text, fontSize: 12, fontWeight: "800", marginTop: 10 },
  personHandle: { color: theme.textSecondary, fontSize: 11, marginTop: 3 },
  personMeta: { color: theme.primary, fontSize: 10, fontWeight: "800", marginTop: 6 },
  tabs: {
    flexDirection: "row",
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: theme.borderMuted,
    marginTop: 18,
  },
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
  stageListWrap: { paddingHorizontal: 16, paddingTop: 12 },
  stageRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    padding: 14,
    backgroundColor: theme.bgElevated,
    borderRadius: 14,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: theme.border,
  },
  stageOpponent: { color: theme.text, fontWeight: "800" },
  stageMeta: { color: theme.textSecondary, fontSize: 12, marginTop: 4 },
  stageStatus: { fontSize: 11, fontWeight: "900", letterSpacing: 1.5 },
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.6)",
    justifyContent: "flex-end",
    padding: 16,
  },
  modalCard: {
    backgroundColor: theme.bgElevated,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: theme.border,
    padding: 18,
    gap: 12,
  },
  modalTitle: { color: theme.text, fontSize: 18, fontWeight: "900" },
  modalSubtitle: { color: theme.textSecondary, lineHeight: 19 },
  messageInput: {
    minHeight: 120,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: theme.border,
    backgroundColor: theme.bgSurface,
    color: theme.text,
    paddingHorizontal: 14,
    paddingVertical: 12,
    textAlignVertical: "top",
  },
  modalActions: { flexDirection: "row", gap: 10, marginTop: 4 },
  modalBtn: { flex: 1, borderRadius: 999, paddingVertical: 14, alignItems: "center", justifyContent: "center" },
  modalGhostBtn: { backgroundColor: theme.bgSurface, borderWidth: 1, borderColor: theme.border },
  modalPrimaryBtn: { backgroundColor: theme.primary },
  modalGhostText: { color: theme.text, fontWeight: "800" },
  modalPrimaryText: { color: "#fff", fontWeight: "900", letterSpacing: 0.5 },
  loadMoreBtn: {
    marginTop: 14,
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
