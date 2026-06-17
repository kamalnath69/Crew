import React, { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Image,
  Modal,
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
import { theme } from "../../src/theme";
import { useAuth } from "../../src/lib/auth";
import { LiveComment, User } from "../../src/lib/api";
import { parseCompactCount } from "../../src/lib/counts";
import {
  useEndLiveMutation,
  useGetLiveGuestRequestsQuery,
  useGetLiveSessionQuery,
  useGetLiveStreamAccessQuery,
  useRequestLiveGuestMutation,
  useRespondLiveGuestRequestMutation,
} from "../../src/store/apiSlice";
import { LiveChatPanel } from "../../src/components/LiveChatPanel";

type AgoraBindings = null | {
  createAgoraRtcEngine: () => any;
  ChannelProfileType: { ChannelProfileLiveBroadcasting: number };
  ClientRoleType: { ClientRoleBroadcaster: number; ClientRoleAudience: number };
  RenderModeType: { RenderModeHidden: number };
  VideoSourceType: { VideoSourceCameraPrimary: number };
  RtcSurfaceView: React.ComponentType<any>;
};

const isExpoGo = Constants.executionEnvironment === ExecutionEnvironment.StoreClient;

function getAgoraBindings(): AgoraBindings {
  if (Platform.OS === "web" || isExpoGo) return null;
  try {
    return require("react-native-agora");
  } catch {
    return null;
  }
}

const agoraBindings = getAgoraBindings();

export default function LiveRoomScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { user } = useAuth();
  const liveId = id ?? "";
  const engineRef = useRef<any | null>(null);
  const listenersBoundRef = useRef(false);

  const { data: live } = useGetLiveSessionQuery(liveId, {
    skip: !liveId,
    refetchOnFocus: true,
    refetchOnReconnect: true,
  });
  const isHost = !!live && !!user && live.host_id === user.user_id;

  const [endLive] = useEndLiveMutation();
  const [requestGuest, { isLoading: requestingGuest }] = useRequestLiveGuestMutation();
  const [respondGuestRequest, { isLoading: respondingGuest }] = useRespondLiveGuestRequestMutation();
  const { data: initialGuestRequests = [] } = useGetLiveGuestRequestsQuery(liveId, {
    skip: !liveId || !isHost,
  });
  const { data: streamAccess } = useGetLiveStreamAccessQuery(liveId, {
    skip: !liveId || !live || live.status !== "live",
    refetchOnFocus: true,
    refetchOnReconnect: true,
  });

  const isBroadcaster = streamAccess?.role === "host";
  const [headerViewerCount, setHeaderViewerCount] = useState(0);
  const [likeCount, setLikeCount] = useState(0);
  const [pinnedComment, setPinnedComment] = useState<LiveComment | null>(null);
  const [floatingReactions, setFloatingReactions] = useState<Array<{ id: number; reaction: string }>>([]);
  const [guestRequests, setGuestRequests] = useState<User[]>([]);
  const [guestUsers, setGuestUsers] = useState<User[]>([]);
  const [guestModalOpen, setGuestModalOpen] = useState(false);
  const [permissionsGranted, setPermissionsGranted] = useState(Platform.OS !== "android");
  const [permissionChecked, setPermissionChecked] = useState(Platform.OS !== "android");
  const [joinState, setJoinState] = useState<"idle" | "joining" | "joined" | "failed">("idle");
  const [streamError, setStreamError] = useState<string | null>(null);
  const [remoteUids, setRemoteUids] = useState<number[]>([]);

  useEffect(() => {
    setHeaderViewerCount(parseCompactCount(live?.viewer_count ?? 0));
    setLikeCount(parseCompactCount(live?.like_count ?? 0));
    setGuestUsers(live?.guest_users ?? []);
  }, [live?.viewer_count, live?.like_count, live?.guest_users]);

  useEffect(() => {
    setGuestRequests(initialGuestRequests);
  }, [initialGuestRequests]);

  useEffect(() => {
    if (Platform.OS !== "android") return;
    if (!isBroadcaster || live?.status !== "live") {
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
        if (!cancelled) setPermissionChecked(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isBroadcaster, live?.status]);

  useEffect(() => {
    if (!live || !streamAccess || !user || live.status !== "live") return;
    if (!agoraBindings) {
      setJoinState("failed");
      setStreamError(
        isExpoGo
          ? "Expo Go cannot run native live video. Install the development build and open the project there."
          : "Native livestream support is not available in this build. Rebuild the app with the native modules included."
      );
      return;
    }
    if (!streamAccess.enabled) {
      setJoinState("failed");
      setStreamError(streamAccess.reason ?? "Live streaming is unavailable.");
      return;
    }
    if (isBroadcaster && Platform.OS === "android" && !permissionsGranted) {
      setJoinState("failed");
      setStreamError("Camera and microphone permission is required before you can go live.");
      return;
    }

    const { createAgoraRtcEngine, ChannelProfileType, ClientRoleType } = agoraBindings;
    const engine = createAgoraRtcEngine();
    engineRef.current = engine;
    let cancelled = false;
    setJoinState("joining");
    setRemoteUids([]);
    setStreamError(null);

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
        engine.addListener("onJoinChannelSuccess", () => {
          if (!cancelled) {
            setJoinState("joined");
            setStreamError(null);
          }
        });
        engine.addListener("onUserJoined", (_connection: any, uid: number) => {
          if (!cancelled) {
            setRemoteUids((prev) => (prev.includes(uid) ? prev : [...prev, uid]));
          }
        });
        engine.addListener("onUserOffline", (_connection: any, uid: number) => {
          if (!cancelled) {
            setRemoteUids((prev) => prev.filter((item) => item !== uid));
          }
        });
        engine.addListener("onError", (err: number, msg: string) => {
          if (!cancelled) {
            setJoinState("failed");
            setStreamError(msg ? `Agora error ${err}: ${msg}` : `Agora error ${err}`);
          }
        });
        listenersBoundRef.current = true;
      }

      if (isBroadcaster) {
        engine.startPreview();
      }

      const result = engine.joinChannel(streamAccess.token, streamAccess.channel, streamAccess.uid ?? 0, {
        channelProfile: ChannelProfileType.ChannelProfileLiveBroadcasting,
        clientRoleType: role,
        publishCameraTrack: streamAccess.role === "host",
        publishMicrophoneTrack: streamAccess.role === "host",
        autoSubscribeAudio: true,
        autoSubscribeVideo: true,
      });
      if (result < 0) {
        setJoinState("failed");
        setStreamError(engine.getErrorDescription?.(result) ?? `Agora join failed (${result}).`);
      }
    } catch (error: any) {
      setJoinState("failed");
      setStreamError(error?.message ?? "Failed to initialize live streaming.");
    }

    return () => {
      cancelled = true;
      try {
        engine.removeAllListeners?.();
        listenersBoundRef.current = false;
      } catch {}
      try {
        if (isBroadcaster) engine.stopPreview?.();
      } catch {}
      try {
        engine.leaveChannel?.();
      } catch {}
      try {
        engine.release?.();
      } catch {}
      engineRef.current = null;
    };
  }, [isBroadcaster, live?.status, live?.live_id, streamAccess, user?.user_id, permissionsGranted]);

  const RtcSurfaceView = agoraBindings?.RtcSurfaceView;
  const renderMode = agoraBindings?.RenderModeType?.RenderModeHidden ?? 1;
  const videoSource = agoraBindings?.VideoSourceType?.VideoSourceCameraPrimary ?? 0;

  const emitReaction = (reaction: string) => {
    const id = Date.now() + Math.random();
    setFloatingReactions((prev) => [...prev, { id, reaction }]);
    setTimeout(() => {
      setFloatingReactions((prev) => prev.filter((item) => item.id !== id));
    }, 1800);
  };

  const handleRequestGuest = async () => {
    try {
      await requestGuest(liveId).unwrap();
      Alert.alert("Request sent", "The host will see your guest request live.");
    } catch (error: any) {
      Alert.alert("Couldn't request guest spot", error?.data?.detail ?? "Please try again.");
    }
  };

  const handleRespondGuest = async (targetUserId: string, accept: boolean) => {
    try {
      const data = await respondGuestRequest({ liveId, userId: targetUserId, accept }).unwrap();
      setGuestUsers(data.guest_users ?? []);
      setGuestRequests((prev) => prev.filter((item) => item.user_id !== targetUserId));
    } catch (error: any) {
      Alert.alert("Couldn't update guest request", error?.data?.detail ?? "Please try again.");
    }
  };

  const handleEnd = async () => {
    Alert.alert("End live?", "This will stop the stream for everyone watching.", [
      { text: "Cancel" },
      {
        text: "End live",
        style: "destructive",
        onPress: async () => {
          try {
            await endLive(liveId).unwrap();
            router.back();
          } catch {
            Alert.alert("Couldn't end live");
          }
        },
      },
    ]);
  };

  if (!live || !user) {
    return (
      <SafeAreaView style={[styles.container, styles.centered]}>
        <ActivityIndicator color={theme.primary} />
      </SafeAreaView>
    );
  }

  return (
    <View style={styles.container}>
      <SafeAreaView style={{ flex: 1 }} edges={["top", "bottom"]}>
        <View style={styles.topBar}>
          <TouchableOpacity onPress={() => router.back()}>
            <Ionicons name="chevron-down" size={26} color="#fff" />
          </TouchableOpacity>
          <View style={styles.headerCenter}>
            <View style={styles.liveDot} />
            <Text style={styles.liveLabel}>{`LIVE • ${headerViewerCount} watching • ${likeCount} likes`}</Text>
          </View>
          {isHost ? (
            <View style={styles.hostTopActions}>
              <TouchableOpacity onPress={() => setGuestModalOpen(true)} style={styles.topChipBtn}>
                <Ionicons name="person-add-outline" size={15} color="#fff" />
                <Text style={styles.topChipText}>{guestRequests.length}</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={handleEnd}>
                <Text style={styles.endTopText}>END</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <TouchableOpacity onPress={handleRequestGuest} disabled={requestingGuest || isBroadcaster}>
              <Text style={[styles.endTopText, (requestingGuest || isBroadcaster) && styles.topActionDisabled]}>
                {isBroadcaster ? "GUEST LIVE" : requestingGuest ? "REQUESTING..." : "JOIN AS GUEST"}
              </Text>
            </TouchableOpacity>
          )}
        </View>

        <View style={styles.videoShell}>
          <View style={styles.hostMeta}>
            <Image source={{ uri: live.host?.avatar }} style={styles.hostAvatar} />
            <View style={{ flex: 1 }}>
              <Text style={styles.hostName}>{live.host?.name ?? "Creator"}</Text>
              <Text style={styles.hostSub}>{live.topic || live.title}</Text>
              {!!guestUsers.length && (
                <Text style={styles.guestMeta}>
                  With {guestUsers.map((guest) => guest.name.split(" ")[0]).join(", ")}
                </Text>
              )}
            </View>
          </View>

          {live.status === "live" && RtcSurfaceView ? (
            isBroadcaster ? (
              <View>
                <RtcSurfaceView
                  style={styles.videoCanvas}
                  canvas={{ uid: 0, renderMode, sourceType: videoSource }}
                />
                {!!remoteUids[0] && (
                  <View style={styles.guestPreviewWrap}>
                    <RtcSurfaceView style={styles.guestPreview} canvas={{ uid: remoteUids[0], renderMode }} />
                  </View>
                )}
              </View>
            ) : remoteUids[0] ? (
              <RtcSurfaceView style={styles.videoCanvas} canvas={{ uid: remoteUids[0], renderMode }} />
            ) : (
              <View style={styles.videoPlaceholder}>
                <Text style={styles.videoPlaceholderText}>Waiting for the live host to appear...</Text>
              </View>
            )
          ) : (
            <View style={styles.videoPlaceholder}>
              <Text style={styles.videoPlaceholderText}>{streamError || "Preparing the live room..."}</Text>
            </View>
          )}

          {joinState !== "joined" && (
            <Text style={styles.statusText}>
              {joinState === "joining" ? "Joining live room..." : streamError || "Connecting..."}
            </Text>
          )}
          {Platform.OS === "android" && isHost && permissionChecked && !permissionsGranted && (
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
              <Text style={styles.permissionBtnText}>ALLOW CAMERA + MIC</Text>
            </TouchableOpacity>
          )}

          {!!floatingReactions.length && (
            <View pointerEvents="none" style={styles.reactionBurstLayer}>
              {floatingReactions.map((item, index) => (
                <View
                  key={item.id}
                  style={[
                    styles.reactionFloat,
                    { right: 24 + (index % 4) * 26, bottom: 20 + (index % 5) * 18 },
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
                    size={20}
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

        <ScrollView style={styles.bottomPanel} contentContainerStyle={{ padding: 16 }}>
          <Text style={styles.title}>{live.title}</Text>
          {!!live.topic && <Text style={styles.topic}>{live.topic}</Text>}
          {!!pinnedComment && (
            <View style={styles.pinnedSummary}>
              <Ionicons name="attach" size={14} color={theme.warning} />
              <Text style={styles.pinnedSummaryText} numberOfLines={2}>
                {pinnedComment.author?.name ?? "Host"} pinned: {pinnedComment.text}
              </Text>
            </View>
          )}
          <LiveChatPanel
            roomType="live"
            roomId={live.live_id}
            title="Live chat"
            canModerate={isHost}
            commentsDisabled={live.comments_enabled === false}
            disabledCommentMessage="The host turned off live comments for this session."
            onViewerCountChange={setHeaderViewerCount}
            onLikeCountChange={setLikeCount}
            onPinnedCommentChange={setPinnedComment}
            onReactionBurst={emitReaction}
            emphasizeReactions
            onGuestRequestCreated={(requestedUser) =>
              setGuestRequests((prev) =>
                prev.some((item) => item.user_id === requestedUser.user_id) ? prev : [...prev, requestedUser]
              )
            }
            onGuestStateChange={(payload) => {
              setGuestUsers(payload.guest_users ?? []);
              setGuestRequests((prev) => prev.filter((item) => item.user_id !== payload.acted_user_id));
              if (payload.acted_user_id === user.user_id && payload.status === "accepted") {
                Alert.alert("Guest spot approved", "You're now joining the live as a guest.");
              }
            }}
          />
        </ScrollView>

        <Modal visible={guestModalOpen} animationType="slide" transparent onRequestClose={() => setGuestModalOpen(false)}>
          <View style={styles.modalBackdrop}>
            <View style={styles.modalCard}>
              <Text style={styles.modalTitle}>Guest requests</Text>
              {!guestRequests.length ? (
                <Text style={styles.modalEmpty}>No one has requested a guest spot yet.</Text>
              ) : (
                guestRequests.map((requestedUser) => (
                  <View key={requestedUser.user_id} style={styles.guestRow}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.guestName}>{requestedUser.name}</Text>
                      <Text style={styles.guestUsername}>@{requestedUser.username}</Text>
                    </View>
                    <View style={styles.guestActions}>
                      <TouchableOpacity
                        style={[styles.guestBtn, styles.guestDeclineBtn]}
                        onPress={() => handleRespondGuest(requestedUser.user_id, false)}
                        disabled={respondingGuest}
                      >
                        <Text style={styles.guestDeclineText}>Decline</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={[styles.guestBtn, styles.guestAcceptBtn]}
                        onPress={() => handleRespondGuest(requestedUser.user_id, true)}
                        disabled={respondingGuest}
                      >
                        <Text style={styles.guestAcceptText}>Approve</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                ))
              )}
              <TouchableOpacity style={styles.closeModalBtn} onPress={() => setGuestModalOpen(false)}>
                <Text style={styles.closeModalText}>Close</Text>
              </TouchableOpacity>
            </View>
          </View>
        </Modal>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.bg },
  centered: { alignItems: "center", justifyContent: "center" },
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  headerCenter: { flexDirection: "row", alignItems: "center", gap: 8, flex: 1, justifyContent: "center" },
  hostTopActions: { flexDirection: "row", alignItems: "center", gap: 12 },
  topChipBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: "rgba(255,255,255,0.12)",
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  topChipText: { color: "#fff", fontWeight: "800", fontSize: 12 },
  liveDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: theme.primary },
  liveLabel: { color: theme.text, fontWeight: "900", letterSpacing: 1.1, fontSize: 12 },
  endTopText: { color: theme.primary, fontWeight: "900", letterSpacing: 1.1, fontSize: 12 },
  topActionDisabled: { opacity: 0.6 },
  videoShell: {
    marginHorizontal: 14,
    borderRadius: 20,
    overflow: "hidden",
    backgroundColor: theme.bgElevated,
    borderWidth: 1,
    borderColor: theme.border,
  },
  hostMeta: { flexDirection: "row", alignItems: "center", gap: 10, padding: 12 },
  hostAvatar: { width: 42, height: 42, borderRadius: 21 },
  hostName: { color: theme.text, fontWeight: "800", fontSize: 15 },
  hostSub: { color: theme.textSecondary, marginTop: 2, fontSize: 12 },
  guestMeta: { color: theme.warning, marginTop: 4, fontSize: 12, fontWeight: "700" },
  videoCanvas: { width: "100%", height: 280 },
  guestPreviewWrap: {
    position: "absolute",
    right: 14,
    bottom: 14,
    borderRadius: 16,
    overflow: "hidden",
    borderWidth: 2,
    borderColor: "#fff",
  },
  guestPreview: { width: 110, height: 160 },
  videoPlaceholder: { width: "100%", height: 280, alignItems: "center", justifyContent: "center", padding: 24 },
  videoPlaceholderText: { color: theme.textSecondary, textAlign: "center", lineHeight: 20 },
  reactionBurstLayer: { position: "absolute", right: 0, bottom: 0, top: 0, left: 0 },
  reactionFloat: {
    position: "absolute",
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: `${theme.bgElevated}D9`,
  },
  statusText: { color: theme.textSecondary, textAlign: "center", padding: 12 },
  permissionBtn: {
    alignSelf: "center",
    marginBottom: 14,
    backgroundColor: theme.primary,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 999,
  },
  permissionBtnText: { color: "#fff", fontWeight: "900", letterSpacing: 1 },
  bottomPanel: {
    flex: 1,
    backgroundColor: theme.bgElevated,
    marginTop: 12,
    borderTopWidth: 1,
    borderColor: theme.border,
  },
  title: { color: theme.text, fontWeight: "900", fontSize: 18 },
  topic: { color: theme.textSecondary, marginTop: 6, lineHeight: 19 },
  pinnedSummary: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginTop: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: theme.warning + "44",
    backgroundColor: theme.warning + "12",
  },
  pinnedSummaryText: { flex: 1, color: theme.text, fontSize: 13, lineHeight: 18 },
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
  },
  modalTitle: { color: theme.text, fontWeight: "900", fontSize: 18, marginBottom: 12 },
  modalEmpty: { color: theme.textSecondary, paddingVertical: 20, textAlign: "center" },
  guestRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: theme.borderMuted,
  },
  guestName: { color: theme.text, fontWeight: "800" },
  guestUsername: { color: theme.textSecondary, marginTop: 3, fontSize: 12 },
  guestActions: { flexDirection: "row", gap: 8 },
  guestBtn: {
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 999,
    alignItems: "center",
    justifyContent: "center",
  },
  guestAcceptBtn: { backgroundColor: theme.primary },
  guestDeclineBtn: { backgroundColor: theme.bgSurface, borderWidth: 1, borderColor: theme.border },
  guestAcceptText: { color: "#fff", fontWeight: "900" },
  guestDeclineText: { color: theme.text, fontWeight: "800" },
  closeModalBtn: {
    marginTop: 16,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 14,
    borderRadius: 999,
    backgroundColor: theme.bgSurface,
  },
  closeModalText: { color: theme.text, fontWeight: "800" },
});
