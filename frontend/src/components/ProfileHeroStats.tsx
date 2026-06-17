import React from "react";
import { Ionicons } from "@expo/vector-icons";
import { StyleSheet, Text, View } from "react-native";
import { theme } from "../theme";

type ProfileHeroStatsProps = {
  showWins?: boolean;
  wins?: string;
  showRating?: boolean;
  rating?: string;
};

function StatOrb({
  label,
  value,
  icon,
  tint,
  glow,
}: {
  label: string;
  value: string;
  icon: keyof typeof Ionicons.glyphMap;
  tint: string;
  glow: string;
}) {
  return (
    <View style={[styles.card, { borderColor: `${tint}44`, shadowColor: tint }]}>
      <View style={[styles.glow, { backgroundColor: glow }]} />
      <View style={[styles.ring, { backgroundColor: `${tint}14`, borderColor: `${tint}33` }]}>
        <View style={[styles.orb, { backgroundColor: tint, borderColor: `${theme.bg}D9` }]}>
          <Ionicons name={icon} size={18} color="#fff" />
        </View>
      </View>
      <Text style={styles.value}>{value}</Text>
      <Text style={styles.label}>{label}</Text>
    </View>
  );
}

export function ProfileHeroStats({ showWins = true, wins = "0", showRating = true, rating = "0" }: ProfileHeroStatsProps) {
  if (!showWins && !showRating) return null;

  return (
    <View style={styles.row}>
      {showWins ? (
        <StatOrb label="Wins" value={wins} icon="trophy" tint={theme.warning} glow={`${theme.warning}1f`} />
      ) : null}
      {showRating ? (
        <StatOrb label="Rating" value={rating} icon="flash" tint={theme.primaryStrong} glow={`${theme.primary}1c`} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    gap: 12,
    paddingHorizontal: 16,
    marginTop: 16,
  },
  card: {
    flex: 1,
    minHeight: 126,
    borderRadius: 24,
    borderWidth: 1,
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 18,
    backgroundColor: theme.bgElevated,
    overflow: "hidden",
    shadowOpacity: 0.18,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 12 },
    elevation: 8,
  },
  glow: {
    position: "absolute",
    top: -26,
    right: -20,
    width: 110,
    height: 110,
    borderRadius: 55,
  },
  ring: {
    width: 58,
    height: 58,
    borderRadius: 29,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 16,
  },
  orb: {
    width: 42,
    height: 42,
    borderRadius: 21,
    borderWidth: 2,
    alignItems: "center",
    justifyContent: "center",
  },
  value: {
    color: theme.text,
    fontSize: 26,
    fontWeight: "900",
    letterSpacing: 0.4,
  },
  label: {
    marginTop: 6,
    color: theme.textSecondary,
    fontSize: 12,
    fontWeight: "800",
    letterSpacing: 1,
    textTransform: "uppercase",
  },
});
