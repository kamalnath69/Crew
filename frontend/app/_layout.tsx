import React, { useEffect } from "react";
import { Stack, useRouter, useSegments } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { View, ActivityIndicator, StyleSheet } from "react-native";
import { AuthProvider, useAuth } from "../src/lib/auth";
import { ShortcutDockProvider } from "../src/lib/shortcutDock";
import { CallManagerProvider } from "../src/lib/callManager";
import { ActiveCallBanner } from "../src/components/ActiveCallBanner";
import { theme } from "../src/theme";
import { brandPalette } from "../src/brand";
import { BrandLockup } from "../src/components/BrandLockup";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { GestureHandlerRootView } from "react-native-gesture-handler";

function AuthGate({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  const segments = useSegments();
  const router = useRouter();

  useEffect(() => {
    if (loading) return;
    const first = segments[0];
    const inAuthScreens =
      first === "login" ||
      first === "register" ||
      first === "verify-email" ||
      first === "two-factor" ||
      first === "forgot-password" ||
      first === "reset-password";
    if (!user && !inAuthScreens) {
      router.replace("/login");
    } else if (user && inAuthScreens) {
      router.replace("/(tabs)/home");
    } else if (user && first === undefined) {
      router.replace("/(tabs)/home");
    }
  }, [user, loading, segments, router]);

  if (loading) {
    return (
      <View style={styles.loaderShell}>
        <View style={styles.loaderGlow} />
        <BrandLockup animated />
        <ActivityIndicator color={theme.primary} size="small" style={{ marginTop: 14 }} />
      </View>
    );
  }
  return (
    <ShortcutDockProvider userId={user?.user_id}>
      <CallManagerProvider>{children}</CallManagerProvider>
    </ShortcutDockProvider>
  );
}

function AppChrome() {
  const segments = useSegments();
  const hideCallBanner = segments[0] === "chat" && segments[1] === "call";
  return (
    <>
      {!hideCallBanner && <ActiveCallBanner />}
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: theme.bg } }}>
        <Stack.Screen name="index" />
        <Stack.Screen name="login" />
        <Stack.Screen name="register" />
        <Stack.Screen name="verify-email" />
        <Stack.Screen name="two-factor" />
        <Stack.Screen name="forgot-password" />
        <Stack.Screen name="reset-password" />
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="stage/[id]" options={{ presentation: "modal" }} />
        <Stack.Screen name="stage/invite" options={{ presentation: "modal" }} />
        <Stack.Screen name="profile/[id]" />
        <Stack.Screen name="activity" />
        <Stack.Screen name="saved" />
        <Stack.Screen name="post/[id]" />
        <Stack.Screen name="post/create" options={{ presentation: "modal" }} />
        <Stack.Screen name="edit-profile" options={{ presentation: "modal" }} />
        <Stack.Screen name="settings" />
        <Stack.Screen name="control-hub/[section]" />
        <Stack.Screen name="archive/posts" />
        <Stack.Screen name="metrics" />
        <Stack.Screen name="workouts" />
        <Stack.Screen name="discover" />
        <Stack.Screen name="explore/[postId]" />
        <Stack.Screen name="chat/[id]" />
        <Stack.Screen name="chat/details/[id]" />
        <Stack.Screen name="chat/new" options={{ presentation: "modal" }} />
        <Stack.Screen name="chat/group/[id]" />
        <Stack.Screen name="chat/join/index" options={{ presentation: "modal" }} />
        <Stack.Screen name="chat/join/[code]" />
        <Stack.Screen name="chat/call/[callId]" options={{ presentation: "modal" }} />
        <Stack.Screen name="live/index" />
        <Stack.Screen name="live/[id]" options={{ presentation: "modal" }} />
        <Stack.Screen name="communities/[id]" />
        <Stack.Screen name="communities/new" options={{ presentation: "modal" }} />
        <Stack.Screen name="trainer/[id]" />
      </Stack>
    </>
  );
}

export default function RootLayout() {
  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: theme.bg }}>
      <SafeAreaProvider>
        <AuthProvider>
          <AuthGate>
            <StatusBar style="dark" />
            <AppChrome />
          </AuthGate>
        </AuthProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  loaderShell: {
    flex: 1,
    backgroundColor: theme.bg,
    alignItems: "center",
    justifyContent: "center",
  },
  loaderGlow: {
    position: "absolute",
    width: 320,
    height: 320,
    borderRadius: 160,
    backgroundColor: brandPalette.blushDeep,
    opacity: 0.35,
  },
});
