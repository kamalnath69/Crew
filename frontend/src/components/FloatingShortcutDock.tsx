import React, { useMemo, useRef, useState } from "react";
import {
  Animated,
  Pressable,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useAuth } from "../lib/auth";
import { resolveShortcutSlot, useShortcutDock } from "../lib/shortcutDock";
import { theme } from "../theme";
import { brandPalette } from "../brand";

const ORBIT_OFFSETS = [
  { x: -116, y: -10 },
  { x: -102, y: -72 },
  { x: -62, y: -120 },
  { x: -6, y: -138 },
] as const;

export function FloatingShortcutDock() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const { slots, ready } = useShortcutDock();
  const [open, setOpen] = useState(false);
  const progress = useRef(new Animated.Value(0)).current;

  const resolvedSlots = useMemo(
    () => slots.map((slot) => resolveShortcutSlot(slot, user)),
    [slots, user]
  );

  const toggle = () => {
    const next = !open;
    setOpen(next);
    Animated.spring(progress, {
      toValue: next ? 1 : 0,
      useNativeDriver: true,
      friction: 8,
      tension: 80,
    }).start();
  };

  const close = () => {
    setOpen(false);
    Animated.spring(progress, {
      toValue: 0,
      useNativeDriver: true,
      friction: 8,
      tension: 80,
    }).start();
  };

  const runShortcut = (path: string) => {
    if (!path.trim()) return;
    close();
    try {
      router.push(path as any);
    } catch {
      // ignore invalid path pushes quietly for now
    }
  };

  const rotate = progress.interpolate({
    inputRange: [0, 1],
    outputRange: ["0deg", "225deg"],
  });

  if (!ready) return null;

  return (
    <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
      {open && <Pressable style={styles.backdrop} onPress={close} />}
      <View pointerEvents="box-none" style={[styles.shell, { bottom: insets.bottom + 78 }]}>
        {resolvedSlots.map((slot, index) => {
          const target = ORBIT_OFFSETS[index] ?? ORBIT_OFFSETS[ORBIT_OFFSETS.length - 1];
          const translateY = progress.interpolate({
            inputRange: [0, 1],
            outputRange: [0, target.y],
          });
          const translateX = progress.interpolate({
            inputRange: [0, 1],
            outputRange: [0, target.x],
          });
          const opacity = progress.interpolate({
            inputRange: [0, 0.2, 1],
            outputRange: [0, 0, 1],
          });
          const scale = progress.interpolate({
            inputRange: [0, 1],
            outputRange: [0.8, 1],
          });

          return (
            <Animated.View
              key={`${slot.label}-${index}`}
              pointerEvents={open ? "auto" : "none"}
              style={[
                styles.shortcutOrbitItem,
                {
                  opacity,
                  transform: [{ translateY }, { translateX }, { scale }],
                },
              ]}
            >
              <TouchableOpacity
                style={styles.shortcutBtn}
                activeOpacity={0.9}
                onPress={() => runShortcut(slot.path)}
              >
                <Ionicons name={slot.icon as any} size={20} color={theme.primary} />
              </TouchableOpacity>
              <View style={styles.shortcutTag}>
                <Text style={styles.shortcutTagText} numberOfLines={1}>
                  {slot.label}
                </Text>
              </View>
            </Animated.View>
          );
        })}

        <TouchableOpacity activeOpacity={0.95} onPress={toggle} style={styles.mainBtn}>
          <Animated.View style={{ transform: [{ rotate }] }}>
            <Ionicons name="add" size={28} color="#fff" />
          </Animated.View>
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: theme.overlay,
  },
  shell: {
    position: "absolute",
    right: 18,
    alignItems: "flex-end",
    justifyContent: "flex-end",
    width: 220,
    height: 220,
  },
  mainBtn: {
    width: 62,
    height: 62,
    borderRadius: 31,
    backgroundColor: theme.primary,
    alignItems: "center",
    justifyContent: "center",
    shadowColor: theme.cardShadow,
    shadowOpacity: 0.28,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 10 },
    elevation: 14,
    borderWidth: 1,
    borderColor: brandPalette.blushDeep,
  },
  shortcutOrbitItem: {
    position: "absolute",
    right: 0,
    bottom: 0,
    alignItems: "center",
    width: 76,
  },
  shortcutTag: {
    marginTop: 6,
    alignSelf: "center",
    maxWidth: 76,
    backgroundColor: theme.bgElevated,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
  shortcutTagText: { color: theme.text, fontWeight: "800", fontSize: 10, textAlign: "center" },
  shortcutBtn: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: `${theme.primary}14`,
    borderWidth: 1,
    borderColor: `${theme.primary}28`,
    alignItems: "center",
    justifyContent: "center",
    alignSelf: "center",
  },
});
