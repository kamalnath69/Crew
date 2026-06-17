import React from "react";
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { CONTROL_HUB_COPY, CONTROL_HUB_SECTIONS } from "../src/config/controlHub";
import { useAuth } from "../src/lib/auth";
import { theme } from "../src/theme";

const QUICK_ACCESS = [
  { key: "shortcuts", label: "Launcher", icon: "sparkles-outline" },
  { key: "profile", label: "Identity", icon: "person-outline" },
  { key: "security", label: "Security", icon: "shield-outline" },
  { key: "privacy", label: "Privacy", icon: "lock-closed-outline" },
  { key: "inbox", label: "Inbox", icon: "chatbox-ellipses-outline" },
];

export default function SettingsScreen() {
  const router = useRouter();
  const { user } = useAuth();

  return (
    <SafeAreaView style={styles.container} edges={["top"]}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()}>
          <Ionicons name="chevron-back" size={24} color={theme.text} />
        </TouchableOpacity>
        <Text style={styles.title}>{CONTROL_HUB_COPY.hubTitle}</Text>
        <View style={{ width: 24 }} />
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.hero}>
          <View style={{ flex: 1 }}>
            <Text style={styles.heroEyebrow}>Crew account system</Text>
            <Text style={styles.heroName}>{user?.name}</Text>
            <Text style={styles.heroMeta}>
              @{user?.username} | {(user?.account_type ?? "personal").toUpperCase()}
            </Text>
            <Text style={styles.heroCopy}>{CONTROL_HUB_COPY.hubSubtitle}</Text>
          </View>
          <View style={styles.heroBadge}>
            <Ionicons
              name={user?.verified_profile ? "shield-checkmark" : "sparkles-outline"}
              size={18}
              color={user?.verified_profile ? theme.success : theme.primary}
            />
            <Text style={styles.heroBadgeText}>
              {user?.verified_profile ? CONTROL_HUB_COPY.names.verifiedProfile : "Standard Profile"}
            </Text>
          </View>
        </View>

        <Text style={styles.sectionLabel}>{CONTROL_HUB_COPY.quickAccessTitle}</Text>
        <View style={styles.quickGrid}>
          {QUICK_ACCESS.map((item) => (
            <TouchableOpacity
              key={item.key}
              style={styles.quickCard}
              onPress={() => router.push(`/control-hub/${item.key}` as any)}
            >
              <Ionicons name={item.icon as any} size={20} color={theme.primary} />
              <Text style={styles.quickLabel}>{item.label}</Text>
            </TouchableOpacity>
          ))}
        </View>

        <Text style={styles.sectionLabel}>{CONTROL_HUB_COPY.sectionTitle}</Text>
        {CONTROL_HUB_SECTIONS.map((section) => (
          <TouchableOpacity
            key={section.key}
            style={styles.sectionCard}
            onPress={() => router.push(`/control-hub/${section.key}` as any)}
          >
            <View style={styles.sectionIcon}>
              <Ionicons name={section.icon as any} size={20} color={theme.primary} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.sectionTitle}>{section.title}</Text>
              <Text style={styles.sectionDescription}>{section.description}</Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color={theme.textMuted} />
          </TouchableOpacity>
        ))}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.bg },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: theme.borderMuted,
  },
  title: { color: theme.text, fontSize: 18, fontWeight: "900" },
  content: { padding: 16, paddingBottom: 40, gap: 12 },
  hero: {
    backgroundColor: theme.bgElevated,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: 24,
    padding: 18,
    gap: 14,
  },
  heroEyebrow: { color: theme.textMuted, fontSize: 11, fontWeight: "800", letterSpacing: 2, textTransform: "uppercase" },
  heroName: { color: theme.text, fontSize: 24, fontWeight: "900", marginTop: 6 },
  heroMeta: { color: theme.primary, fontWeight: "800", marginTop: 4 },
  heroCopy: { color: theme.textSecondary, lineHeight: 20, marginTop: 10 },
  heroBadge: {
    alignSelf: "flex-start",
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderRadius: 999,
    backgroundColor: theme.bgSurface,
    borderWidth: 1,
    borderColor: theme.border,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  heroBadgeText: { color: theme.text, fontWeight: "800", fontSize: 12 },
  sectionLabel: { color: theme.textMuted, fontSize: 11, fontWeight: "800", letterSpacing: 2, marginTop: 8 },
  quickGrid: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  quickCard: {
    width: "48%",
    backgroundColor: theme.bgSurface,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: 18,
    padding: 14,
    gap: 8,
  },
  quickLabel: { color: theme.text, fontWeight: "800" },
  sectionCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    backgroundColor: theme.bgElevated,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: 20,
    padding: 14,
  },
  sectionIcon: {
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: theme.primary + "15",
  },
  sectionTitle: { color: theme.text, fontWeight: "900", fontSize: 15 },
  sectionDescription: { color: theme.textSecondary, fontSize: 12, marginTop: 4, lineHeight: 18 },
});
