import React, { useEffect, useMemo, useRef, useState } from "react";
import { Animated, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { reactionMeta, theme } from "../theme";

type ReactionKey = (typeof reactionMeta)[number]["key"];

type ProfileRateButtonProps = {
  activeReaction?: string | null;
  reactionCounts?: Record<string, string>;
  disabled?: boolean;
  onReact: (reaction: ReactionKey) => void;
};

export function ProfileRateButton({
  activeReaction,
  reactionCounts,
  disabled = false,
  onReact,
}: ProfileRateButtonProps) {
  const [open, setOpen] = useState(false);
  const progress = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.spring(progress, {
      toValue: open ? 1 : 0,
      useNativeDriver: true,
      friction: 7,
      tension: 90,
    }).start();
  }, [open, progress]);

  const activeMeta = useMemo(
    () => reactionMeta.find((item) => item.key === activeReaction) ?? reactionMeta[0],
    [activeReaction]
  );

  const handleToggle = () => {
    if (disabled) return;
    setOpen((prev) => !prev);
  };

  const handlePick = (reaction: ReactionKey) => {
    if (disabled) return;
    onReact(reaction);
    setOpen(false);
  };

  const spin = progress.interpolate({
    inputRange: [0, 1],
    outputRange: ["0deg", "180deg"],
  });

  return (
    <View style={styles.wrap}>
      <View pointerEvents={open ? "auto" : "none"} style={styles.reactionOrbit}>
        {reactionMeta.map((item, index) => {
          const x = [-72, -24, 24, 72][index];
          const y = [-26, -76, -76, -26][index];
          const translateX = progress.interpolate({
            inputRange: [0, 1],
            outputRange: [0, x],
          });
          const translateY = progress.interpolate({
            inputRange: [0, 1],
            outputRange: [6, y],
          });
          const scale = progress.interpolate({
            inputRange: [0, 1],
            outputRange: [0.2, 1],
          });
          const opacity = progress.interpolate({
            inputRange: [0, 0.35, 1],
            outputRange: [0, 0.35, 1],
          });
          const count = reactionCounts?.[item.key] ?? "0";
          const isActive = activeReaction === item.key;

          return (
            <Animated.View
              key={item.key}
              style={[
                styles.reactionBubbleWrap,
                {
                  opacity,
                  transform: [{ translateX }, { translateY }, { scale }],
                },
              ]}
            >
              <TouchableOpacity
                style={[
                  styles.reactionBubble,
                  {
                    backgroundColor: isActive ? `${item.color}22` : theme.bgElevated,
                    borderColor: `${item.color}55`,
                  },
                ]}
                onPress={() => handlePick(item.key)}
                disabled={disabled}
              >
                <Ionicons name={item.icon as any} size={17} color={item.color} />
                <Text style={[styles.reactionCount, isActive ? { color: item.color } : null]}>{count}</Text>
              </TouchableOpacity>
            </Animated.View>
          );
        })}
      </View>

      <TouchableOpacity
        style={[
          styles.rateButton,
          { borderColor: `${activeMeta.color}55`, shadowColor: activeMeta.color },
          open ? styles.rateButtonOpen : null,
        ]}
        onPress={handleToggle}
        activeOpacity={0.92}
        disabled={disabled}
        testID="profile-rate-btn"
      >
        <View style={[styles.rateHalo, { backgroundColor: `${activeMeta.color}1d` }]} />
        <View style={[styles.rateCore, { backgroundColor: activeMeta.color }]}>
          <Ionicons name={activeMeta.icon as any} size={18} color="#fff" />
        </View>
        <View style={styles.rateCopy}>
          <Text style={styles.rateEyebrow}>{activeReaction ? "Your reaction" : "Rate profile"}</Text>
          <Text style={styles.rateTitle}>{activeReaction ? activeMeta.label.toUpperCase() : "OPEN REACTIONS"}</Text>
        </View>
        <Animated.View style={{ transform: [{ rotate: spin }] }}>
          <Ionicons name="add" size={18} color={theme.text} />
        </Animated.View>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    marginTop: 6,
    alignItems: "flex-start",
  },
  reactionOrbit: {
    position: "absolute",
    left: 18,
    right: 18,
    bottom: 34,
    height: 96,
    alignItems: "center",
    justifyContent: "flex-end",
    zIndex: 3,
  },
  reactionBubbleWrap: {
    position: "absolute",
    bottom: 0,
  },
  reactionBubble: {
    minWidth: 62,
    paddingHorizontal: 12,
    height: 42,
    borderRadius: 21,
    borderWidth: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    shadowColor: theme.cardShadow,
    shadowOpacity: 0.16,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 8 },
    elevation: 6,
  },
  reactionCount: {
    color: theme.text,
    fontSize: 12,
    fontWeight: "800",
  },
  rateButton: {
    minWidth: 188,
    height: 64,
    borderRadius: 28,
    borderWidth: 1,
    paddingHorizontal: 14,
    backgroundColor: theme.bgElevated,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    shadowOpacity: 0.16,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 12 },
    elevation: 8,
    overflow: "hidden",
  },
  rateButtonOpen: {
    transform: [{ translateY: 2 }],
  },
  rateHalo: {
    position: "absolute",
    top: -24,
    left: -12,
    width: 84,
    height: 84,
    borderRadius: 42,
  },
  rateCore: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: "center",
    justifyContent: "center",
  },
  rateCopy: {
    flex: 1,
  },
  rateEyebrow: {
    color: theme.textMuted,
    fontSize: 11,
    fontWeight: "700",
  },
  rateTitle: {
    color: theme.text,
    fontSize: 12,
    fontWeight: "900",
    letterSpacing: 0.9,
    marginTop: 2,
  },
});
