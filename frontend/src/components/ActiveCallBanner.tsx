import React, { useEffect, useRef } from "react";
import { Animated, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { theme } from "../theme";
import { useCallManager } from "../lib/callManager";

export function ActiveCallBanner() {
  const {
    activeCall,
    joinState,
    localAudioMuted,
    localVideoMuted,
    openCurrentCall,
    toggleMic,
    toggleCamera,
    endCall,
  } = useCallManager();

  const rise = useRef(new Animated.Value(10)).current;
  const opacity = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!activeCall) return;
    Animated.parallel([
      Animated.timing(opacity, { toValue: 1, duration: 240, useNativeDriver: true }),
      Animated.spring(rise, { toValue: 0, friction: 8, tension: 74, useNativeDriver: true }),
    ]).start();
  }, [activeCall, opacity, rise]);

  if (!activeCall) return null;

  return (
    <Animated.View style={{ opacity, transform: [{ translateY: rise }] }}>
      <TouchableOpacity activeOpacity={0.92} style={styles.shell} onPress={openCurrentCall}>
      <View style={styles.info}>
        <View style={styles.dot} />
        <View style={{ flex: 1 }}>
          <Text style={styles.title} numberOfLines={1}>
            {activeCall.title}
          </Text>
          <Text style={styles.subtitle}>
            {activeCall.mode === "video" ? "Video call" : "Voice call"} | {joinState === "joined" ? "live" : "reconnecting"}
          </Text>
        </View>
      </View>
      <View style={styles.actions}>
        <TouchableOpacity style={styles.iconBtn} onPress={toggleMic}>
          <Ionicons name={localAudioMuted ? "mic-off" : "mic"} size={17} color={theme.text} />
        </TouchableOpacity>
        {activeCall.mode === "video" && (
          <TouchableOpacity style={styles.iconBtn} onPress={toggleCamera}>
            <Ionicons name={localVideoMuted ? "videocam-off" : "videocam"} size={17} color={theme.text} />
          </TouchableOpacity>
        )}
        <TouchableOpacity style={styles.endBtn} onPress={endCall}>
          <Ionicons name="call" size={16} color="#fff" />
        </TouchableOpacity>
      </View>
      </TouchableOpacity>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  shell: {
    marginHorizontal: 12,
    marginTop: 8,
    marginBottom: 6,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 18,
    backgroundColor: theme.bgElevated,
    borderWidth: 1,
    borderColor: theme.primary + "44",
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    shadowColor: theme.cardShadow,
    shadowOpacity: 0.22,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 10 },
    elevation: 12,
  },
  info: { flexDirection: "row", alignItems: "center", gap: 10, flex: 1 },
  dot: { width: 10, height: 10, borderRadius: 5, backgroundColor: theme.primary },
  title: { color: theme.text, fontWeight: "900", fontSize: 14 },
  subtitle: { color: theme.textSecondary, fontSize: 11, marginTop: 2 },
  actions: { flexDirection: "row", alignItems: "center", gap: 8 },
  iconBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: theme.bgSurface,
  },
  endBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: theme.primary,
    transform: [{ rotate: "135deg" }],
  },
});
