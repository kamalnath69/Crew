import React from "react";
import { View, Text, StyleSheet } from "react-native";
import { theme } from "../theme";

export function TierBadge({ tier, compact = false }: { tier: keyof typeof theme.tierColors; compact?: boolean }) {
  const color = theme.tierColors[tier] ?? theme.tierColors.Beginner;
  return (
    <View
      testID={`tier-badge-${tier.toLowerCase()}`}
      style={[styles.badge, { borderColor: color, backgroundColor: color + "22" }, compact && styles.compact]}
    >
      <View style={[styles.dot, { backgroundColor: color }]} />
      <Text style={[styles.text, { color }, compact && { fontSize: 10 }]}>{tier.toUpperCase()}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 6,
    borderWidth: 1,
    gap: 6,
  },
  compact: { paddingHorizontal: 6, paddingVertical: 2, gap: 4 },
  dot: { width: 6, height: 6, borderRadius: 3 },
  text: { fontSize: 11, fontWeight: "800", letterSpacing: 1.2 },
});
