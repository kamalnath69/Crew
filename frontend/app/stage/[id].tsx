import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  Image,
  PermissionsAndroid,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import Constants, { ExecutionEnvironment } from "expo-constants";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { reactionMeta, theme } from "../../src/theme";
import { useAuth } from "../../src/lib/auth";
import { LiveComment } from "../../src/lib/api";
import { LiveChatPanel } from "../../src/components/LiveChatPanel";
import {
  useEndStageMutation,
  useGetStageQuery,
  useGetStageStreamAccessQuery,
  useRateStageMutation,
  useStartStageNowMutation,
} from "../../src/store/apiSlice";

type AgoraBindings = null | {
  createAgoraRtcEngine: () => any;
  ChannelProfileType: { ChannelProfileLiveBroadcasting: number };
  ClientRoleType: { ClientRoleBroadcaster: number; ClientRoleAudience: number };
  RenderModeType: { RenderModeHidden: number; RenderModeFit: number };
  VideoSourceType: { VideoSourceCameraPrimary: number };
  RtcSurfaceView: React.ComponentType<any>;
};

const isExpoGo = Constants.executionEnvironment === ExecutionEnvironment.StoreClient;
const VIEWER_LAYOUT_KEY = "stage_viewer_layout";

type ViewerLayout = "duel" | "host-focus" | "opponent-focus" | "scoreboard";

function getAgoraBindings(): AgoraBindings {
  if (Platform.OS === "web" || isExpoGo) return null;
  try {
    return require("react-native-agora");
  } catch {
    return null;
  }
}

const agoraBindings = getAgoraBindings();

function countdownText(scheduledAt: string) {
  const diffMs = new Date(scheduledAt).getTime() - Date.now();
  if (diffMs <= 0) return "Starting now";
  const mins = Math.ceil(diffMs / 60000);
  if (mins < 60) return `Starts in ${mins} min`;
  const hours = Math.floor(mins / 60);
  return `Starts in ${hours}h ${mins % 60}m`;
}

export default function StageLive() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { user } = useAuth();
  const stageId = id ?? "";
  const engineRef = useRef<any | null>(null);
  const listenersBoundRef = useRef(false);

  const { data: stage } = useGetStageQuery(stageId, {
    skip: !stageId,
    refetchOnFocus: true,
    refetchOnReconnect: true,
  });
  const [rateStage] = useRateStageMutation();
  const [startStageNow] = useStartStageNowMutation();
  const [endStage] = useEndStageMutation();

  const isParticipant =
    !!stage && !!user && (user.user_id === stage.host_id || user.user_id === stage.opponent_id);
  const [permissionsGranted, setPermissionsGranted] = useState(Platform.OS !== "android");
  const [permissionChecked, setPermissionChecked] = useState(Platform.OS !== "android");
  const [joinState, setJoinState] = useState<"idle" | "joining" | "joined" | "failed">("idle");
  const [streamError, setStreamError] = useState<string | null>(null);
  const [remoteUids, setRemoteUids] = useState<number[]>([]);
  const [roomViewerCount, setRoomViewerCount] = useState(0);
  const [pinnedComment, setPinnedComment] = useState<LiveComment | null>(null);
  const [floatingReactions, setFloatingReactions] = useState<{ id: number; reaction: string }[]>([]);
  const [viewerLayout, setViewerLayout] = useState<ViewerLayout>("duel");
  const [layoutMenuOpen, setLayoutMenuOpen] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);

  const shouldFetchStream = !!stage && !!user && stage.status === "live";
  const { data: streamAccess } = useGetStageStreamAccessQuery(stageId, {
    skip: !shouldFetchStream,
    refetchOnFocus: true,
    refetchOnReconnect: true,
  });

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const saved = await AsyncStorage.getItem(VIEWER_LAYOUT_KEY);
        if (!cancelled && saved && ["duel", "host-focus", "opponent-focus", "scoreboard"].includes(saved)) {
          setViewerLayout(saved as ViewerLayout);
        }
      } catch {}
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    AsyncStorage.setItem(VIEWER_LAYOUT_KEY, viewerLayout).catch(() => {});
  }, [viewerLayout]);

  useEffect(() => {
    if (Platform.OS !== "android") return;
    if (!stage || !isParticipant || stage.status !== "live") {
      setPermissionsGranted(true);
      setPermissionChecked(true);
      return;
    }

    let cancelled = false;
    (async () => {
      try {
        const result = await PermissionsAndroid.requestMultiple([
          PermissionsAndroid.PERMISSIONS.CAMERA,
          PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
        ]);
        if (cancelled) return;
        const granted =
          result[PermissionsAndroid.PERMISSIONS.CAMERA] === PermissionsAndroid.RESULTS.GRANTED &&
          result[PermissionsAndroid.PERMISSIONS.RECORD_AUDIO] === PermissionsAndroid.RESULTS.GRANTED;
        setPermissionsGranted(granted);
      } finally {
        if (!cancelled) {
          setPermissionChecked(true);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [stage?.stage_id, stage?.status, isParticipant]);

  useEffect(() => {
    if (!stage || !streamAccess || !user) return;
    if (stage.status !== "live") return;
    if (!agoraBindings) {
      setJoinState("failed");
      setStreamError(
        isExpoGo
          ? "Expo Go cannot run native Agora live video. Install the development build and open the project there."
          : "Native Agora SDK is not available in this build. Rebuild the app with the native livestream modules included."
      );
      return;
    }
    if (!streamAccess.enabled) {
      setJoinState("failed");
      setStreamError(streamAccess.reason ?? "Live streaming is not available for this stage.");
      return;
    }
    if (isParticipant && Platform.OS === "android" && !permissionsGranted) {
      setJoinState("failed");
      setStreamError("Camera and microphone permission is required before you can join this live stage.");
      return;
    }

    const {
      createAgoraRtcEngine,
      ChannelProfileType,
      ClientRoleType,
    } = agoraBindings;

    let cancelled = false;
    setJoinState("joining");
    setStreamError(null);
    setRemoteUids([]);

    const engine = createAgoraRtcEngine();
    engineRef.current = engine;

    try {
      engine.initialize({
        appId: streamAccess.app_id,
        channelProfile: ChannelProfileType.ChannelProfileLiveBroadcasting,
      });
      engine.enableVideo();
      engine.enableAudio();

      const role =
        streamAccess.role === "host"
          ? ClientRoleType.ClientRoleBroadcaster
          : ClientRoleType.ClientRoleAudience;
      engine.setClientRole(role);

      if (!listenersBoundRef.current) {
        engine.addListener("onJoinChannelSuccess", (connection: any) => {
          if (cancelled) return;
          setJoinState("joined");
          setStreamError(null);
        });
        engine.addListener("onUserJoined", (_connection: any, remoteUid: number) => {
          if (cancelled) return;
          setRemoteUids((prev) => (prev.includes(remoteUid) ? prev : [...prev, remoteUid]));
        });
        engine.addListener("onUserOffline", (_connection: any, remoteUid: number) => {
          if (cancelled) return;
          setRemoteUids((prev) => prev.filter((uid) => uid !== remoteUid));
        });
        engine.addListener("onError", (err: number, msg: string) => {
          if (cancelled) return;
          setJoinState("failed");
          setStreamError(msg ? `Agora error ${err}: ${msg}` : `Agora error ${err}`);
        });
        engine.addListener("onPermissionError", () => {
          if (cancelled) return;
          setJoinState("failed");
          setStreamError("Agora could not access the required camera or microphone permission.");
        });
        engine.addListener("onConnectionStateChanged", (_connection: any, state: number, reason: number) => {
          if (cancelled) return;
          if (state === 5) {
            setJoinState("failed");
            setStreamError(`Failed to connect to the live stage. Agora state=${state}, reason=${reason}.`);
          }
        });
        listenersBoundRef.current = true;
      }

      if (streamAccess.role === "host") {
        engine.startPreview();
      }

      const joinOptions = {
        channelProfile: ChannelProfileType.ChannelProfileLiveBroadcasting,
        clientRoleType: role,
        publishCameraTrack: streamAccess.role === "host",
        publishMicrophoneTrack: streamAccess.role === "host",
        autoSubscribeAudio: true,
        autoSubscribeVideo: true,
      };
      const result = engine.joinChannel(
        streamAccess.token,
        streamAccess.channel,
        streamAccess.uid ?? 0,
        joinOptions
      );
      if (result < 0) {
        setJoinState("failed");
        setStreamError(engine.getErrorDescription?.(result) ?? `Agora join failed (${result}).`);
      }
    } catch (error: any) {
      setJoinState("failed");
      setStreamError(error?.message ?? "Failed to initialize Agora.");
    }

    return () => {
      cancelled = true;
      try {
        engine.removeAllListeners?.();
        listenersBoundRef.current = false;
      } catch {}
      try {
        if (streamAccess.role === "host") {
          engine.stopPreview?.();
        }
      } catch {}
      try {
        engine.leaveChannel?.();
      } catch {}
      try {
        engine.release?.();
      } catch {}
      engineRef.current = null;
    };
  }, [
    stage?.stage_id,
    stage?.status,
    streamAccess?.enabled,
    streamAccess?.app_id,
    streamAccess?.channel,
    streamAccess?.token,
    streamAccess?.uid,
    streamAccess?.role,
    isParticipant,
    permissionsGranted,
    user?.user_id,
  ]);

  const videoRegion = useMemo(() => {
    if (!agoraBindings || !streamAccess?.enabled) return null;
    return agoraBindings;
  }, [streamAccess?.enabled]);

  if (!stage || !user) return null;

  const total = stage.host_avg + stage.opponent_avg || 1;
  const hostPct = stage.host_avg > 0 || stage.opponent_avg > 0 ? (stage.host_avg / total) * 100 : 50;
  const audienceRemoteUids = remoteUids.slice(0, 2);
  const hostTotalReactions = stage.host_total_reactions ?? "0";
  const opponentTotalReactions = stage.opponent_total_reactions ?? "0";

  const rate = async (targetUserId: string, score?: number, reaction?: string) => {
    try {
      await rateStage({ stageId: stage.stage_id, targetUserId, score, reaction }).unwrap();
      if (reaction) {
        emitReaction(reaction);
      }
    } catch (error: any) {
      Alert.alert(error?.response?.data?.detail ?? "Couldn't submit rating");
    }
  };

  const handleStartNow = async () => {
    try {
      await startStageNow(stage.stage_id).unwrap();
    } catch (error: any) {
      Alert.alert(error?.response?.data?.detail ?? "Couldn't start stage");
    }
  };

  const handleEnd = async () => {
    Alert.alert("End session?", "The highest-rated athlete wins this battle.", [
      { text: "Cancel" },
      {
        text: "End",
        style: "destructive",
        onPress: async () => {
          try {
            await endStage(stage.stage_id).unwrap();
          } catch {
            Alert.alert("Couldn't end stage");
          }
        },
      },
    ]);
  };

  const RtcSurfaceView = videoRegion?.RtcSurfaceView;
  const renderMode = videoRegion?.RenderModeType?.RenderModeHidden ?? 1;
  const videoSource = videoRegion?.VideoSourceType?.VideoSourceCameraPrimary ?? 0;
  const emitReaction = (reaction: string) => {
    const id = Date.now() + Math.random();
    setFloatingReactions((prev) => [...prev, { id, reaction }]);
    setTimeout(() => {
      setFloatingReactions((prev) => prev.filter((item) => item.id !== id));
    }, 1800);
  };

  const renderStreamTile = (
    label: string,
    tone: string,
    mode: "local" | "remote" | "placeholder",
    remoteUid?: number,
    overlay?: React.ReactNode
  ) => (
    <View style={[styles.streamTile, { borderColor: `${tone}40` }]}>
      <View style={[styles.streamTileBadge, { backgroundColor: tone }]}>
        <Text style={styles.streamTileBadgeText}>{label}</Text>
      </View>
      {stage.status === "live" && RtcSurfaceView ? (
        mode === "local" ? (
          <RtcSurfaceView style={styles.videoCanvas} canvas={{ uid: 0, renderMode, sourceType: videoSource }} />
        ) : mode === "remote" && remoteUid ? (
          <RtcSurfaceView style={styles.videoCanvas} canvas={{ uid: remoteUid, renderMode }} />
        ) : (
          <View style={styles.videoPlaceholder}>
            <Text style={styles.videoPlaceholderText}>Waiting for this camera angle to come online.</Text>
          </View>
        )
      ) : (
        <View style={styles.videoPlaceholder}>
          <Text style={styles.videoPlaceholderText}>Stage video will appear here when the battle is live.</Text>
        </View>
      )}
      {overlay ? <View style={styles.tileOverlay}>{overlay}</View> : null}
    </View>
  );

  const renderViewerOverlay = ({
    user: currentUser,
    tint,
    score,
    raters,
    totalReactions,
    activeReaction,
    reactionCounts,
    onReaction,
    onVoteWin,
    isLeading,
    showChatTrigger = false,
  }: {
    user: typeof stage.host;
    tint: string;
    score: number;
    raters: number;
    totalReactions: string;
    activeReaction?: string | null;
    reactionCounts?: Record<string, string>;
    onReaction: (reaction: string) => void;
    onVoteWin: () => void;
    isLeading: boolean;
    showChatTrigger?: boolean;
  }) => (
    <>
      <View style={styles.overlayTopRow}>
        <View style={styles.overlayIdentity}>
          <Image source={{ uri: currentUser?.avatar }} style={[styles.overlayAvatar, { borderColor: `${tint}88` }]} />
          <View style={styles.overlayIdentityCopy}>
            <Text style={styles.overlayName} numberOfLines={1}>{currentUser?.name}</Text>
            <Text style={styles.overlayMeta}>{score.toFixed(1)} avg | {raters} ratings</Text>
          </View>
        </View>
        {isLeading ? (
          <View style={[styles.leadingFlag, { backgroundColor: tint }]}>
            <Ionicons name="flag" size={12} color="#fff" />
            <Text style={styles.leadingFlagText}>LEAD</Text>
          </View>
        ) : null}
      </View>

      <View style={styles.overlayBody}>
        <View style={styles.reactionRail}>
          {reactionMeta.map((item) => {
            const active = activeReaction === item.key;
            return (
              <TouchableOpacity
                key={item.key}
                onPress={() => onReaction(item.key)}
                style={[
                  styles.reactionRailBtn,
                  {
                    borderColor: `${item.color}55`,
                    backgroundColor: active ? `${item.color}22` : `${theme.bgElevated}E8`,
                  },
                ]}
              >
                <Ionicons name={item.icon as any} size={14} color={item.color} />
                <Text style={[styles.reactionRailCount, active ? { color: item.color } : null]}>
                  {reactionCounts?.[item.key] ?? "0"}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>

        <View style={styles.overlayRightStack}>
          <TouchableOpacity
            style={[styles.voteWinBtn, { borderColor: `${tint}66`, backgroundColor: `${theme.bgElevated}F2` }]}
            onPress={onVoteWin}
          >
            <Ionicons name="trophy" size={15} color={tint} />
            <Text style={[styles.voteWinText, { color: tint }]}>VOTE WIN</Text>
          </TouchableOpacity>
          {showChatTrigger ? (
            <TouchableOpacity
              style={[styles.overlayQuickBtn, chatOpen ? styles.overlayQuickBtnActive : null]}
              onPress={() => setChatOpen((prev) => !prev)}
            >
              <Ionicons name={chatOpen ? "chatbubble" : "chatbubble-outline"} size={18} color={theme.text} />
            </TouchableOpacity>
          ) : null}
        </View>
      </View>

      <View style={styles.overlayFooter}>
        <View style={styles.overlayFooterChip}>
          <Text style={styles.overlayFooterText}>{totalReactions} live reactions</Text>
        </View>
        <View style={[styles.overlayFooterChip, { borderColor: `${tint}44` }]}>
          <Text style={styles.overlayFooterText}>Wins {currentUser?.wins ?? "0"}</Text>
        </View>
      </View>
    </>
  );

  const renderViewerLayout = () => {
    if (viewerLayout === "scoreboard") {
      return (
        <View style={styles.duelLayout}>
          {renderStreamTile(
            "RED BOARD",
            theme.primary,
            "remote",
            audienceRemoteUids[0],
            renderViewerOverlay({
              user: stage.host,
              tint: theme.primary,
              score: stage.host_avg,
              raters: stage.host_raters,
              totalReactions: hostTotalReactions,
              activeReaction: stage.user_host_reaction,
              reactionCounts: stage.host_reaction_counts,
              onReaction: (reaction) => rate(stage.host_id, undefined, reaction),
              onVoteWin: () => rate(stage.host_id, 10),
              isLeading: stage.host_avg >= stage.opponent_avg,
            })
          )}
          {renderStreamTile(
            "BLUE BOARD",
            theme.secondary,
            "remote",
            audienceRemoteUids[1] ?? audienceRemoteUids[0],
            renderViewerOverlay({
              user: stage.opponent,
              tint: theme.secondary,
              score: stage.opponent_avg,
              raters: stage.opponent_raters,
              totalReactions: opponentTotalReactions,
              activeReaction: stage.user_opponent_reaction,
              reactionCounts: stage.opponent_reaction_counts,
              onReaction: (reaction) => rate(stage.opponent_id, undefined, reaction),
              onVoteWin: () => rate(stage.opponent_id, 10),
              isLeading: stage.opponent_avg >= stage.host_avg,
              showChatTrigger: true,
            })
          )}
        </View>
      );
    }

    if (viewerLayout === "host-focus") {
      return (
        <View style={styles.focusLayout}>
          {renderStreamTile(
            "HOST FOCUS",
            theme.primary,
            streamAccess?.role === "host" ? "local" : "remote",
            audienceRemoteUids[0],
            renderViewerOverlay({
              user: stage.host,
              tint: theme.primary,
              score: stage.host_avg,
              raters: stage.host_raters,
              totalReactions: hostTotalReactions,
              activeReaction: stage.user_host_reaction,
              reactionCounts: stage.host_reaction_counts,
              onReaction: (reaction) => rate(stage.host_id, undefined, reaction),
              onVoteWin: () => rate(stage.host_id, 10),
              isLeading: stage.host_avg >= stage.opponent_avg,
            })
          )}
          <View style={styles.focusMiniRow}>
            {renderStreamTile(
              "OPPONENT",
              theme.secondary,
              streamAccess?.role === "host" ? "remote" : "remote",
              streamAccess?.role === "host" ? remoteUids[0] : audienceRemoteUids[1],
              renderViewerOverlay({
                user: stage.opponent,
                tint: theme.secondary,
                score: stage.opponent_avg,
                raters: stage.opponent_raters,
                totalReactions: opponentTotalReactions,
                activeReaction: stage.user_opponent_reaction,
                reactionCounts: stage.opponent_reaction_counts,
                onReaction: (reaction) => rate(stage.opponent_id, undefined, reaction),
                onVoteWin: () => rate(stage.opponent_id, 10),
                isLeading: stage.opponent_avg >= stage.host_avg,
                showChatTrigger: true,
              })
            )}
          </View>
        </View>
      );
    }

    if (viewerLayout === "opponent-focus") {
      return (
        <View style={styles.focusLayout}>
          {renderStreamTile(
            "OPPONENT FOCUS",
            theme.secondary,
            "remote",
            streamAccess?.role === "host" ? remoteUids[0] : audienceRemoteUids[1] ?? audienceRemoteUids[0],
            renderViewerOverlay({
              user: stage.opponent,
              tint: theme.secondary,
              score: stage.opponent_avg,
              raters: stage.opponent_raters,
              totalReactions: opponentTotalReactions,
              activeReaction: stage.user_opponent_reaction,
              reactionCounts: stage.opponent_reaction_counts,
              onReaction: (reaction) => rate(stage.opponent_id, undefined, reaction),
              onVoteWin: () => rate(stage.opponent_id, 10),
              isLeading: stage.opponent_avg >= stage.host_avg,
            })
          )}
          <View style={styles.focusMiniRow}>
            {renderStreamTile(
              "HOST",
              theme.primary,
              streamAccess?.role === "host" ? "local" : "remote",
              audienceRemoteUids[0],
              renderViewerOverlay({
                user: stage.host,
                tint: theme.primary,
                score: stage.host_avg,
                raters: stage.host_raters,
                totalReactions: hostTotalReactions,
                activeReaction: stage.user_host_reaction,
                reactionCounts: stage.host_reaction_counts,
                onReaction: (reaction) => rate(stage.host_id, undefined, reaction),
                onVoteWin: () => rate(stage.host_id, 10),
                isLeading: stage.host_avg >= stage.opponent_avg,
                showChatTrigger: true,
              })
            )}
          </View>
        </View>
      );
    }

    return (
      <View style={styles.duelLayout}>
        {renderStreamTile(
          "RED CORNER",
          theme.primary,
          streamAccess?.role === "host" ? "local" : "remote",
          audienceRemoteUids[0],
          renderViewerOverlay({
            user: stage.host,
            tint: theme.primary,
            score: stage.host_avg,
            raters: stage.host_raters,
            totalReactions: hostTotalReactions,
            activeReaction: stage.user_host_reaction,
            reactionCounts: stage.host_reaction_counts,
            onReaction: (reaction) => rate(stage.host_id, undefined, reaction),
            onVoteWin: () => rate(stage.host_id, 10),
            isLeading: stage.host_avg >= stage.opponent_avg,
          })
        )}
        {renderStreamTile(
          "BLUE CORNER",
          theme.secondary,
          streamAccess?.role === "host" ? "remote" : "remote",
          streamAccess?.role === "host" ? remoteUids[0] : audienceRemoteUids[1],
          renderViewerOverlay({
            user: stage.opponent,
            tint: theme.secondary,
            score: stage.opponent_avg,
            raters: stage.opponent_raters,
            totalReactions: opponentTotalReactions,
            activeReaction: stage.user_opponent_reaction,
            reactionCounts: stage.opponent_reaction_counts,
            onReaction: (reaction) => rate(stage.opponent_id, undefined, reaction),
            onVoteWin: () => rate(stage.opponent_id, 10),
            isLeading: stage.opponent_avg >= stage.host_avg,
            showChatTrigger: true,
          })
        )}
      </View>
    );
  };

  return (
    <View style={styles.container} testID="stage-session-screen">
      <SafeAreaView style={{ flex: 1 }} edges={["top", "bottom"]}>
        <View style={styles.topBar}>
          <TouchableOpacity onPress={() => router.back()} testID="stage-back">
            <Ionicons name="chevron-down" size={26} color={theme.text} />
          </TouchableOpacity>
          <View style={styles.headerCenter}>
            <View style={[styles.liveDot, { backgroundColor: stage.status === "live" ? theme.primary : theme.warning }]} />
            <Text style={styles.liveLabel}>
              {stage.status === "live" ? `LIVE | ${roomViewerCount} watching | #${stage.code}` : `${stage.status.toUpperCase()} | #${stage.code}`}
            </Text>
          </View>
          <View style={{ width: 26 }} />
        </View>

        {stage.status === "live" && RtcSurfaceView ? (
          <View style={styles.streamShell}>
            {!isParticipant ? (
              <View style={styles.layoutDock}>
                <TouchableOpacity
                  style={[styles.layoutIconBtn, layoutMenuOpen ? styles.layoutIconBtnActive : null]}
                  onPress={() => setLayoutMenuOpen((prev) => !prev)}
                >
                  <Ionicons name="grid" size={18} color={layoutMenuOpen ? "#fff" : theme.text} />
                </TouchableOpacity>
                {layoutMenuOpen ? (
                  <View style={styles.layoutPicker}>
                    {[
                      { key: "duel", label: "STACK" },
                      { key: "host-focus", label: "RED" },
                      { key: "opponent-focus", label: "BLUE" },
                      { key: "scoreboard", label: "BOARD" },
                    ].map((option) => (
                      <TouchableOpacity
                        key={option.key}
                        style={[styles.layoutPill, viewerLayout === option.key && styles.layoutPillActive]}
                        onPress={() => {
                          setViewerLayout(option.key as ViewerLayout);
                          setLayoutMenuOpen(false);
                        }}
                      >
                        <Text style={[styles.layoutPillText, viewerLayout === option.key && styles.layoutPillTextActive]}>
                          {option.label}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                ) : null}
              </View>
            ) : null}

            {isParticipant ? (
              <View style={styles.duelLayout}>
                {renderStreamTile("YOU", theme.primary, "local")}
                {renderStreamTile("OPPONENT", theme.secondary, "remote", remoteUids[0])}
              </View>
            ) : (
              renderViewerLayout()
            )}

             {joinState !== "joined" && (
              <Text style={styles.streamStatusText}>
                {joinState === "joining"
                  ? "Connecting to native live stage..."
                  : streamError || "Preparing live stage..."}
              </Text>
            )}
            {!!floatingReactions.length && (
              <View pointerEvents="none" style={styles.reactionBurstLayer}>
                {floatingReactions.map((item, index) => (
                  <View
                    key={item.id}
                    style={[
                      styles.reactionFloat,
                      { right: 22 + (index % 4) * 24, bottom: 18 + (index % 5) * 16 },
                    ]}
                  >
                    <Ionicons
                      name={
                        item.reaction === "fire"
                          ? "flame"
                          : item.reaction === "thumbs_up"
                            ? "thumbs-up"
                            : item.reaction === "beast_mode"
                              ? "barbell"
                              : "heart"
                      }
                      size={18}
                      color={
                        item.reaction === "fire"
                          ? theme.warning
                          : item.reaction === "thumbs_up"
                            ? theme.secondary
                            : item.reaction === "beast_mode"
                              ? theme.primaryStrong
                          : theme.primary
                      }
                    />
                  </View>
                ))}
              </View>
            )}
          </View>
        ) : (
          <View style={styles.heroShell}>
            <Text style={styles.heroTitle}>
              {stage.status === "live"
                ? "Live stage session"
                : stage.status === "accepted"
                  ? countdownText(stage.scheduled_at)
                  : "Stage invite pending"}
            </Text>
            <Text style={styles.heroSubtitle}>
              {isExpoGo
                ? "Expo Go cannot run the native Agora livestream module. Install the Android development build, then open this project there."
                : !agoraBindings
                  ? "This build does not include the native Agora SDK. Rebuild the app with the native livestream modules included."
                : streamError
                  ? streamError
                  : Platform.OS === "android" && isParticipant && !permissionChecked
                    ? "Checking camera and microphone permissions..."
                    : Platform.OS === "android" && isParticipant && !permissionsGranted
                      ? "Camera and microphone permission is required before you can go live."
                      : stage.status === "accepted"
                        ? "Start the battle to open the live video room."
                        : streamAccess?.reason || "Waiting for the stage to go live."}
            </Text>
            {Platform.OS === "android" && isParticipant && permissionChecked && !permissionsGranted && (
              <TouchableOpacity
                style={styles.permissionBtn}
                onPress={async () => {
                  const result = await PermissionsAndroid.requestMultiple([
                    PermissionsAndroid.PERMISSIONS.CAMERA,
                    PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
                  ]);
                  const granted =
                    result[PermissionsAndroid.PERMISSIONS.CAMERA] === PermissionsAndroid.RESULTS.GRANTED &&
                    result[PermissionsAndroid.PERMISSIONS.RECORD_AUDIO] === PermissionsAndroid.RESULTS.GRANTED;
                  setPermissionsGranted(granted);
                }}
              >
                <Text style={styles.permissionBtnText}>REQUEST CAMERA + MIC</Text>
              </TouchableOpacity>
            )}
          </View>
        )}

        <View style={styles.scoreBar}>
          <View style={[styles.scoreFillRed, { flex: hostPct }]} />
          <View style={[styles.scoreFillBlue, { flex: 100 - hostPct }]} />
        </View>

        <ScrollView style={styles.controlPanel} contentContainerStyle={{ padding: 16 }}>
          {!!pinnedComment && stage.status === "live" && (
            <View style={styles.pinnedSummary}>
              <Ionicons name="attach" size={14} color={theme.warning} />
              <Text style={styles.pinnedSummaryText} numberOfLines={2}>
                {pinnedComment.author?.name ?? "Host"} pinned: {pinnedComment.text}
              </Text>
            </View>
          )}
          {stage.status === "ended" ? (
            <View style={styles.winnerBox}>
              <Ionicons name="trophy" size={28} color={theme.warning} />
              <Text style={styles.winnerText}>
                {stage.winner_id
                  ? `Winner: ${(stage.winner_id === stage.host_id ? stage.host : stage.opponent)?.name}`
                  : "Draw"}
              </Text>
            </View>
          ) : stage.status === "live" ? (
            isParticipant ? (
              <View>
                <Text style={styles.panelTitle}>YOU&apos;RE LIVE</Text>
                <Text style={styles.panelCopy}>
                  {joinState === "joined"
                    ? "Your native Agora stage session is connected."
                    : streamError || "Connecting your camera and microphone to the live stage..."}
                </Text>
                <TouchableOpacity style={styles.endBtn} onPress={handleEnd} testID="end-stage-btn">
                  <Text style={styles.endBtnText}>END SESSION</Text>
                </TouchableOpacity>
              </View>
            ) : (
              <View>
                <Text style={styles.panelTitle}>LIVE VIEWER DESK</Text>
                <Text style={styles.panelCopy}>
                  Reactions and winner picks are now attached directly to each competitor panel for faster judging.
                </Text>
                <Text style={styles.layoutHint}>Tap the grid button on the stage to change layouts anytime.</Text>
              </View>
            )
          ) : (
            <View>
              <Text style={styles.panelTitle}>
                {stage.status === "accepted" ? "UPCOMING SESSION" : stage.status.toUpperCase()}
              </Text>
              <Text style={styles.panelCopy}>Scheduled for {new Date(stage.scheduled_at).toLocaleString()}</Text>
              {isParticipant && stage.status === "accepted" && (
                <TouchableOpacity style={styles.startBtn} onPress={handleStartNow} testID="start-now-btn">
                  <Text style={styles.startBtnText}>GO LIVE NOW</Text>
                </TouchableOpacity>
              )}
            </View>
          )}
          {stage.status === "live" && chatOpen && (
            <LiveChatPanel
              roomType="stage"
              roomId={stage.stage_id}
              title="Stage live chat"
              canModerate={user.user_id === stage.host_id}
              commentsDisabled={stage.comments_enabled === false}
              disabledCommentMessage="The inviter turned off stage chat for this battle."
              onViewerCountChange={setRoomViewerCount}
              onPinnedCommentChange={setPinnedComment}
              onReactionBurst={emitReaction}
              emphasizeReactions
            />
          )}
        </ScrollView>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.bg },
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  headerCenter: { flexDirection: "row", alignItems: "center", gap: 6 },
  liveDot: { width: 8, height: 8, borderRadius: 4 },
  liveLabel: { color: theme.text, fontWeight: "900", letterSpacing: 1.2, fontSize: 12 },
  streamShell: {
    marginHorizontal: 12,
    borderRadius: 18,
    padding: 12,
    borderWidth: 1,
    borderColor: theme.border,
    backgroundColor: theme.bgElevated,
  },
  layoutDock: {
    position: "absolute",
    top: 12,
    right: 12,
    zIndex: 6,
    alignItems: "flex-end",
    gap: 8,
  },
  layoutIconBtn: {
    width: 42,
    height: 42,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: `${theme.bgElevated}ED`,
    borderWidth: 1,
    borderColor: theme.border,
    shadowColor: theme.cardShadow,
    shadowOpacity: 0.16,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 8 },
    elevation: 5,
  },
  layoutIconBtnActive: {
    backgroundColor: theme.text,
    borderColor: theme.text,
  },
  layoutPicker: {
    flexDirection: "column",
    gap: 8,
  },
  layoutPill: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: theme.border,
    backgroundColor: theme.bgSurface,
  },
  layoutPillActive: {
    backgroundColor: theme.text,
    borderColor: theme.text,
  },
  layoutPillText: {
    color: theme.textSecondary,
    fontSize: 11,
    fontWeight: "900",
    letterSpacing: 0.9,
  },
  layoutPillTextActive: {
    color: "#fff",
  },
  duelLayout: {
    gap: 10,
  },
  focusLayout: {
    gap: 10,
  },
  focusMiniRow: {
    minHeight: 132,
  },
  streamTile: {
    borderRadius: 16,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: theme.border,
    backgroundColor: theme.bgSurface,
    minHeight: 260,
  },
  streamTileBadge: {
    position: "absolute",
    top: 10,
    left: 10,
    zIndex: 2,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  streamTileBadgeText: {
    color: "#fff",
    fontWeight: "900",
    letterSpacing: 1,
    fontSize: 11,
  },
  tileOverlay: {
    ...StyleSheet.absoluteFillObject,
    padding: 14,
    justifyContent: "space-between",
  },
  overlayTopRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: 10,
  },
  overlayIdentity: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    maxWidth: "75%",
    backgroundColor: `${theme.bgElevated}E8`,
    borderRadius: 18,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderWidth: 1,
    borderColor: theme.border,
  },
  overlayAvatar: {
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: 2,
    backgroundColor: theme.bgSurface,
  },
  overlayIdentityCopy: {
    flex: 1,
  },
  overlayName: {
    color: theme.text,
    fontWeight: "900",
    fontSize: 13,
  },
  overlayMeta: {
    color: theme.textSecondary,
    fontSize: 11,
    marginTop: 2,
    fontWeight: "700",
  },
  leadingFlag: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 999,
  },
  leadingFlagText: {
    color: "#fff",
    fontSize: 10,
    fontWeight: "900",
    letterSpacing: 1,
  },
  overlayBody: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    flex: 1,
  },
  reactionRail: {
    gap: 8,
  },
  reactionRailBtn: {
    width: 44,
    minHeight: 44,
    borderRadius: 16,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 5,
    gap: 2,
  },
  reactionRailCount: {
    color: theme.text,
    fontSize: 10,
    fontWeight: "900",
  },
  overlayRightStack: {
    alignItems: "flex-end",
    gap: 10,
  },
  voteWinBtn: {
    minWidth: 98,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 11,
    borderRadius: 16,
    borderWidth: 1,
  },
  voteWinText: {
    fontWeight: "900",
    fontSize: 11,
    letterSpacing: 0.8,
  },
  overlayQuickBtn: {
    width: 44,
    height: 44,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: `${theme.bgElevated}E8`,
    borderWidth: 1,
    borderColor: theme.border,
  },
  overlayQuickBtnActive: {
    backgroundColor: theme.warning + "22",
    borderColor: theme.warning + "66",
  },
  overlayFooter: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  overlayFooterChip: {
    borderRadius: 999,
    borderWidth: 1,
    borderColor: theme.border,
    backgroundColor: `${theme.bgElevated}E8`,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  overlayFooterText: {
    color: theme.text,
    fontSize: 11,
    fontWeight: "800",
  },
  videoCanvas: { width: "100%", height: 260, backgroundColor: theme.bgSurface },
  videoPlaceholder: { width: "100%", height: 260, alignItems: "center", justifyContent: "center", padding: 20 },
  videoPlaceholderText: { color: theme.textSecondary, textAlign: "center", lineHeight: 20 },
  streamStatusText: { color: theme.textSecondary, marginTop: 12, textAlign: "center" },
  reactionBurstLayer: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0 },
  reactionFloat: {
    position: "absolute",
    width: 26,
    height: 26,
    borderRadius: 13,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: `${theme.bgElevated}D9`,
  },
  heroShell: {
    marginHorizontal: 16,
    borderRadius: 18,
    padding: 18,
    backgroundColor: theme.bgElevated,
    borderWidth: 1,
    borderColor: theme.border,
  },
  heroTitle: { color: theme.text, fontWeight: "900", fontSize: 18 },
  heroSubtitle: { color: theme.textSecondary, marginTop: 8, lineHeight: 19 },
  permissionBtn: {
    alignSelf: "flex-start",
    marginTop: 14,
    backgroundColor: theme.primary,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 999,
  },
  permissionBtnText: { color: "#fff", fontWeight: "900", letterSpacing: 1 },
  scoreBar: { flexDirection: "row", height: 6, marginHorizontal: 16, borderRadius: 3, overflow: "hidden", marginTop: 4 },
  scoreFillRed: { backgroundColor: theme.primary },
  scoreFillBlue: { backgroundColor: theme.secondary },
  controlPanel: { maxHeight: 250, backgroundColor: theme.bgElevated, borderTopWidth: 1, borderColor: theme.border, marginTop: 10 },
  pinnedSummary: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginBottom: 14,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: theme.warning + "44",
    backgroundColor: theme.warning + "12",
  },
  pinnedSummaryText: { flex: 1, color: theme.text, fontSize: 13, lineHeight: 18 },
  panelTitle: { color: theme.text, fontWeight: "900", letterSpacing: 2, textAlign: "center", marginBottom: 10, fontSize: 14 },
  panelCopy: { color: theme.textSecondary, textAlign: "center", marginBottom: 14, lineHeight: 19 },
  layoutHint: { color: theme.textMuted, textAlign: "center", fontSize: 12, fontWeight: "700" },
  endBtn: { backgroundColor: theme.primary, padding: 14, borderRadius: 999, alignItems: "center" },
  endBtnText: { color: "#fff", fontWeight: "900", letterSpacing: 2 },
  startBtn: { backgroundColor: theme.success, padding: 14, borderRadius: 999, alignItems: "center" },
  startBtnText: { color: "#fff", fontWeight: "900", letterSpacing: 2 },
  winnerBox: { alignItems: "center", padding: 20, gap: 10 },
  winnerText: { color: theme.warning, fontWeight: "900", fontSize: 16, letterSpacing: 1.5 },
});
