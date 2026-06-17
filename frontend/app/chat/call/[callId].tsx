import React, { useEffect } from "react";
import { ActivityIndicator, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import { theme } from "../../../src/theme";
import { getCallRenderBindings, useCallManager } from "../../../src/lib/callManager";

export default function ChatCallScreen() {
  const { callId, chatId, mode = "voice", title = "Crew call" } = useLocalSearchParams<{
    callId: string;
    chatId: string;
    mode?: "voice" | "video";
    title?: string;
  }>();
  const router = useRouter();
  const {
    activeCall,
    joinState,
    streamError,
    remoteUids,
    localAudioMuted,
    localVideoMuted,
    permissionsGranted,
    permissionChecked,
    ensureCall,
    toggleMic,
    toggleCamera,
    endCall,
  } = useCallManager();

  useEffect(() => {
    if (!callId || !chatId) return;
    void ensureCall({
      callId,
      chatId,
      mode: mode as "voice" | "video",
      title: title || "Crew call",
    });
  }, [callId, chatId, mode, title, ensureCall]);

  const hangUp = async () => {
    await endCall();
    router.back();
  };

  const agoraBindings = getCallRenderBindings();
  const RtcSurfaceView = agoraBindings?.RtcSurfaceView;
  const renderMode = agoraBindings?.RenderModeType?.RenderModeHidden ?? 1;
  const videoSource = agoraBindings?.VideoSourceType?.VideoSourceCameraPrimary ?? 0;
  const currentMode = activeCall?.mode ?? (mode as "voice" | "video");
  const currentTitle = activeCall?.title ?? title ?? "Crew call";

  return (
    <SafeAreaView style={styles.container} edges={["top", "bottom"]}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()}>
          <Ionicons name="chevron-back" size={24} color="#fff" />
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text style={styles.title}>{currentTitle}</Text>
          <Text style={styles.subtitle}>
            {currentMode === "video" ? "Video call" : "Voice call"} | {joinState === "joined" ? "connected" : "connecting"}
          </Text>
        </View>
      </View>

      <View style={styles.body}>
        {joinState === "joining" && (
          <View style={styles.centered}>
            <ActivityIndicator color={theme.primary} />
          </View>
        )}

        {joinState === "failed" && (
          <View style={styles.centered}>
            <Text style={styles.errorText}>{streamError ?? "Couldn't join this call."}</Text>
          </View>
        )}

        {currentMode === "video" && RtcSurfaceView ? (
          <View style={styles.videoGrid}>
            <View style={styles.localTile}>
              <RtcSurfaceView style={styles.videoCanvas} canvas={{ uid: 0, renderMode, sourceType: videoSource }} />
              <Text style={styles.tileLabel}>You</Text>
            </View>
            {remoteUids.map((uid) => (
              <View key={uid} style={styles.remoteTile}>
                <RtcSurfaceView style={styles.videoCanvas} canvas={{ uid, renderMode }} />
                <Text style={styles.tileLabel}>Member</Text>
              </View>
            ))}
            {!remoteUids.length && (
              <View style={styles.placeholderTile}>
                <Text style={styles.placeholderText}>Waiting for others to join...</Text>
              </View>
            )}
          </View>
        ) : (
          <View style={styles.voicePanel}>
            <View style={styles.voiceAvatar}>
              <Ionicons name="call" size={42} color="#fff" />
            </View>
            <Text style={styles.voiceTitle}>Crew call in progress</Text>
            <Text style={styles.voiceMeta}>
              {remoteUids.length ? `${remoteUids.length + 1} people connected` : "Waiting for another member to connect"}
            </Text>
          </View>
        )}

        {permissionChecked && !permissionsGranted && (
          <Text style={styles.permissionText}>
            Allow microphone{currentMode === "video" ? " and camera" : ""} permissions to continue.
          </Text>
        )}
      </View>

      <View style={styles.footer}>
        <TouchableOpacity style={styles.controlBtn} onPress={toggleMic}>
          <Ionicons name={localAudioMuted ? "mic-off" : "mic"} size={22} color="#fff" />
        </TouchableOpacity>
        {currentMode === "video" && (
          <TouchableOpacity style={styles.controlBtn} onPress={toggleCamera}>
            <Ionicons name={localVideoMuted ? "videocam-off" : "videocam"} size={22} color="#fff" />
          </TouchableOpacity>
        )}
        <TouchableOpacity style={styles.endBtn} onPress={hangUp}>
          <Ionicons name="call" size={22} color="#fff" />
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#050505" },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  title: { color: "#fff", fontWeight: "900", fontSize: 18 },
  subtitle: { color: theme.textSecondary, marginTop: 3, fontSize: 12 },
  body: { flex: 1, padding: 16, justifyContent: "center" },
  centered: { alignItems: "center", justifyContent: "center" },
  errorText: { color: theme.primary, textAlign: "center", lineHeight: 20 },
  videoGrid: { gap: 12 },
  localTile: {
    backgroundColor: "#111",
    borderRadius: 22,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: "#222",
  },
  remoteTile: {
    backgroundColor: "#111",
    borderRadius: 22,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: "#222",
  },
  videoCanvas: { width: "100%", height: 240 },
  tileLabel: { color: "#fff", fontWeight: "800", padding: 10 },
  placeholderTile: {
    height: 220,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: "#222",
    alignItems: "center",
    justifyContent: "center",
  },
  placeholderText: { color: theme.textSecondary },
  voicePanel: { alignItems: "center", justifyContent: "center" },
  voiceAvatar: {
    width: 110,
    height: 110,
    borderRadius: 55,
    backgroundColor: theme.primary,
    alignItems: "center",
    justifyContent: "center",
  },
  voiceTitle: { color: "#fff", fontWeight: "900", fontSize: 22, marginTop: 24 },
  voiceMeta: { color: theme.textSecondary, marginTop: 10, textAlign: "center" },
  permissionText: { color: theme.warning, textAlign: "center", marginTop: 16 },
  footer: {
    flexDirection: "row",
    justifyContent: "center",
    gap: 18,
    paddingHorizontal: 16,
    paddingBottom: 24,
    paddingTop: 10,
  },
  controlBtn: {
    width: 58,
    height: 58,
    borderRadius: 29,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#1a1a1a",
    borderWidth: 1,
    borderColor: "#2a2a2a",
  },
  endBtn: {
    width: 64,
    height: 64,
    borderRadius: 32,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: theme.primary,
    transform: [{ rotate: "135deg" }],
  },
});
