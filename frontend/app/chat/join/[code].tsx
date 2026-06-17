import React, { useEffect } from "react";
import { ActivityIndicator, Alert, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useLocalSearchParams, useRouter } from "expo-router";
import { theme } from "../../../src/theme";
import { useJoinGroupByInviteMutation } from "../../../src/store/apiSlice";

export default function JoinGroupByCodeScreen() {
  const { code } = useLocalSearchParams<{ code: string }>();
  const router = useRouter();
  const [joinGroupByInvite] = useJoinGroupByInviteMutation();

  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      if (!code) return;
      try {
        const chat = await joinGroupByInvite(code).unwrap();
        if (!cancelled) {
          router.replace(`/chat/${chat.chat_id}` as any);
        }
      } catch (error: any) {
        if (!cancelled) {
          Alert.alert("Couldn't join group", error?.data?.detail ?? "This invite may be expired.", [
            { text: "Back", onPress: () => router.replace("/(tabs)/chat" as any) },
          ]);
        }
      }
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [code, joinGroupByInvite, router]);

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.card}>
        <ActivityIndicator color={theme.primary} />
        <Text style={styles.title}>Joining group</Text>
        <Text style={styles.subtitle}>We&apos;re checking the invite link and opening the chat.</Text>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.bg, alignItems: "center", justifyContent: "center", padding: 24 },
  card: {
    width: "100%",
    maxWidth: 360,
    backgroundColor: theme.bgElevated,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: theme.border,
    padding: 24,
    alignItems: "center",
  },
  title: { color: theme.text, fontWeight: "900", fontSize: 18, marginTop: 16 },
  subtitle: { color: theme.textSecondary, textAlign: "center", marginTop: 8, lineHeight: 20 },
});
