import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { PermissionsAndroid, Platform } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import Constants, { ExecutionEnvironment } from "expo-constants";
import { useRouter } from "expo-router";
import { api, StageStreamAccess } from "./api";

type AgoraBindings = null | {
  createAgoraRtcEngine: () => any;
  ChannelProfileType: { ChannelProfileCommunication: number };
  ClientRoleType: { ClientRoleBroadcaster: number };
  RenderModeType: { RenderModeHidden: number };
  VideoSourceType: { VideoSourceCameraPrimary: number };
  RtcSurfaceView: React.ComponentType<any>;
};

type ActiveCallState = {
  callId: string;
  chatId: string;
  mode: "voice" | "video";
  title: string;
};

type CallManagerContextValue = {
  activeCall: ActiveCallState | null;
  joinState: "idle" | "joining" | "joined" | "failed";
  streamError: string | null;
  remoteUids: number[];
  localAudioMuted: boolean;
  localVideoMuted: boolean;
  permissionsGranted: boolean;
  permissionChecked: boolean;
  isReady: boolean;
  ensureCall: (call: ActiveCallState) => Promise<void>;
  openCurrentCall: () => void;
  toggleMic: () => Promise<void>;
  toggleCamera: () => Promise<void>;
  endCall: () => Promise<void>;
};

const CallManagerContext = createContext<CallManagerContextValue | null>(null);

const isExpoGo = Constants.executionEnvironment === ExecutionEnvironment.StoreClient;
const STORAGE_KEY = "crew_active_call";

function getAgoraBindings(): AgoraBindings {
  if (Platform.OS === "web" || isExpoGo) return null;
  try {
    return require("react-native-agora");
  } catch {
    return null;
  }
}

const agoraBindings = getAgoraBindings();

export function CallManagerProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const engineRef = useRef<any | null>(null);
  const listenersBoundRef = useRef(false);
  const [activeCall, setActiveCall] = useState<ActiveCallState | null>(null);
  const [joinState, setJoinState] = useState<"idle" | "joining" | "joined" | "failed">("idle");
  const [streamError, setStreamError] = useState<string | null>(null);
  const [remoteUids, setRemoteUids] = useState<number[]>([]);
  const [localAudioMuted, setLocalAudioMuted] = useState(false);
  const [localVideoMuted, setLocalVideoMuted] = useState(false);
  const [permissionsGranted, setPermissionsGranted] = useState(Platform.OS !== "android");
  const [permissionChecked, setPermissionChecked] = useState(Platform.OS !== "android");
  const [isReady, setIsReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const raw = await AsyncStorage.getItem(STORAGE_KEY);
        if (!cancelled && raw) {
          setActiveCall(JSON.parse(raw));
        }
      } catch {}
      if (!cancelled) {
        setIsReady(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!isReady) return;
    if (!activeCall) {
      void AsyncStorage.removeItem(STORAGE_KEY);
      return;
    }
    void AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(activeCall));
  }, [activeCall, isReady]);

  const releaseEngine = () => {
    const engine = engineRef.current;
    if (!engine) return;
    try {
      engine.removeAllListeners?.();
      listenersBoundRef.current = false;
    } catch {}
    try {
      engine.stopPreview?.();
    } catch {}
    try {
      engine.leaveChannel?.();
    } catch {}
    try {
      engine.release?.();
    } catch {}
    engineRef.current = null;
  };

  const ensurePermissions = async (mode: "voice" | "video") => {
    if (Platform.OS !== "android") {
      setPermissionsGranted(true);
      setPermissionChecked(true);
      return true;
    }
    const permissions =
      mode === "video"
        ? [PermissionsAndroid.PERMISSIONS.CAMERA, PermissionsAndroid.PERMISSIONS.RECORD_AUDIO]
        : [PermissionsAndroid.PERMISSIONS.RECORD_AUDIO];
    const result = await PermissionsAndroid.requestMultiple(permissions);
    const granted = permissions.every((permission) => result[permission] === PermissionsAndroid.RESULTS.GRANTED);
    setPermissionsGranted(granted);
    setPermissionChecked(true);
    return granted;
  };

  const hydrateCall = async (call: ActiveCallState) => {
    if (!agoraBindings) {
      setJoinState("failed");
      setStreamError(
        isExpoGo
          ? "Expo Go cannot run native Crew calls. Open the dev build instead."
          : "Native call support is unavailable in this build."
      );
      return;
    }

    const allowed = await ensurePermissions(call.mode);
    if (!allowed) {
      setJoinState("failed");
      setStreamError(`Allow ${call.mode === "video" ? "camera and microphone" : "microphone"} permissions to continue.`);
      return;
    }

    setJoinState("joining");
    setStreamError(null);
    setRemoteUids([]);

    let streamAccess: StageStreamAccess;
    try {
      const { data } = await api.get<StageStreamAccess>(`/calls/${call.callId}/stream-access`);
      streamAccess = data;
    } catch (error: any) {
      setJoinState("failed");
      setStreamError(error?.response?.data?.detail ?? "Couldn't fetch call access.");
      return;
    }

    if (!streamAccess.enabled) {
      setJoinState("failed");
      setStreamError(streamAccess.reason ?? "Call streaming is unavailable.");
      return;
    }

    releaseEngine();

    const { createAgoraRtcEngine, ChannelProfileType, ClientRoleType } = agoraBindings;
    const engine = createAgoraRtcEngine();
    engineRef.current = engine;
    try {
      engine.initialize({
        appId: streamAccess.app_id,
        channelProfile: ChannelProfileType.ChannelProfileCommunication,
      });
      engine.enableAudio();
      if (call.mode === "video") {
        engine.enableVideo();
        engine.startPreview();
      }
      engine.setClientRole(ClientRoleType.ClientRoleBroadcaster);

      if (!listenersBoundRef.current) {
        engine.addListener("onJoinChannelSuccess", () => setJoinState("joined"));
        engine.addListener("onUserJoined", (_connection: any, uid: number) => {
          setRemoteUids((prev) => (prev.includes(uid) ? prev : [...prev, uid]));
        });
        engine.addListener("onUserOffline", (_connection: any, uid: number) => {
          setRemoteUids((prev) => prev.filter((item) => item !== uid));
        });
        engine.addListener("onError", (err: number, msg: string) => {
          setJoinState("failed");
          setStreamError(msg ? `Agora error ${err}: ${msg}` : `Agora error ${err}`);
        });
        listenersBoundRef.current = true;
      }

      const result = engine.joinChannel(streamAccess.token, streamAccess.channel, streamAccess.uid ?? 0, {
        channelProfile: ChannelProfileType.ChannelProfileCommunication,
        clientRoleType: ClientRoleType.ClientRoleBroadcaster,
        publishCameraTrack: call.mode === "video",
        publishMicrophoneTrack: true,
        autoSubscribeAudio: true,
        autoSubscribeVideo: call.mode === "video",
      });
      if (result < 0) {
        setJoinState("failed");
        setStreamError(engine.getErrorDescription?.(result) ?? `Failed to join (${result}).`);
      }
    } catch (error: any) {
      setJoinState("failed");
      setStreamError(error?.message ?? "Couldn't initialize the call.");
    }
  };

  useEffect(() => {
    if (!isReady || !activeCall) return;
    void hydrateCall(activeCall);
    return () => {};
  }, [activeCall?.callId, activeCall?.mode, isReady]);

  const ensureCall = useCallback(async (call: ActiveCallState) => {
    const same =
      activeCall &&
      activeCall.callId === call.callId &&
      activeCall.chatId === call.chatId &&
      activeCall.mode === call.mode;
    if (!same) {
      setActiveCall(call);
      return;
    }
    if (!engineRef.current) {
      await hydrateCall(call);
    }
  }, [activeCall]);

  const openCurrentCall = useCallback(() => {
    if (!activeCall) return;
    router.push({
      pathname: "/chat/call/[callId]",
      params: {
        callId: activeCall.callId,
        chatId: activeCall.chatId,
        mode: activeCall.mode,
        title: activeCall.title,
      },
    } as any);
  }, [activeCall, router]);

  const toggleMic = useCallback(async () => {
    const engine = engineRef.current;
    if (!engine) return;
    const next = !localAudioMuted;
    setLocalAudioMuted(next);
    engine.muteLocalAudioStream?.(next);
  }, [localAudioMuted]);

  const toggleCamera = useCallback(async () => {
    if (!activeCall || activeCall.mode !== "video") return;
    const engine = engineRef.current;
    if (!engine) return;
    const next = !localVideoMuted;
    setLocalVideoMuted(next);
    engine.muteLocalVideoStream?.(next);
  }, [activeCall, localVideoMuted]);

  const endCall = useCallback(async () => {
    if (!activeCall) return;
    try {
      await api.post(`/calls/${activeCall.callId}/end`, {});
    } catch {}
    releaseEngine();
    setActiveCall(null);
    setJoinState("idle");
    setStreamError(null);
    setRemoteUids([]);
    setLocalAudioMuted(false);
    setLocalVideoMuted(false);
  }, [activeCall]);

  useEffect(() => {
    if (!activeCall) return;
    const interval = setInterval(async () => {
      try {
        const { data } = await api.get(`/chats/${activeCall.chatId}/calls/active`);
        if (!data) {
          await endCall();
        }
      } catch {}
    }, 5000);
    return () => clearInterval(interval);
  }, [activeCall?.callId, activeCall?.chatId, endCall]);

  useEffect(() => {
    return () => {
      releaseEngine();
    };
  }, []);

  const value = useMemo<CallManagerContextValue>(
    () => ({
      activeCall,
      joinState,
      streamError,
      remoteUids,
      localAudioMuted,
      localVideoMuted,
      permissionsGranted,
      permissionChecked,
      isReady,
      ensureCall,
      openCurrentCall,
      toggleMic,
      toggleCamera,
      endCall,
    }),
    [
      activeCall,
      joinState,
      streamError,
      remoteUids,
      localAudioMuted,
      localVideoMuted,
      permissionsGranted,
      permissionChecked,
      isReady,
    ]
  );

  return <CallManagerContext.Provider value={value}>{children}</CallManagerContext.Provider>;
}

export function useCallManager() {
  const context = useContext(CallManagerContext);
  if (!context) {
    throw new Error("useCallManager must be used within CallManagerProvider");
  }
  return context;
}

export function getCallRenderBindings() {
  return agoraBindings;
}
