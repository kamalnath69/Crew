import React, { useState } from "react";
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  ActivityIndicator,
  Alert,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import * as Google from "expo-auth-session/providers/google";
import * as WebBrowser from "expo-web-browser";
import { useAuth } from "../src/lib/auth";
import { theme } from "../src/theme";
import { BrandLockup } from "../src/components/BrandLockup";

WebBrowser.maybeCompleteAuthSession();

const GOOGLE_EXPO_CLIENT_ID = process.env.EXPO_PUBLIC_GOOGLE_EXPO_CLIENT_ID?.trim() ?? "";
const GOOGLE_ANDROID_CLIENT_ID = process.env.EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID?.trim() ?? "";
const GOOGLE_IOS_CLIENT_ID = process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID?.trim() ?? "";
const GOOGLE_WEB_CLIENT_ID = process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID?.trim() ?? "";

export default function Login() {
  const router = useRouter();
  const { login, loginWithGoogleSession } = useAuth();
  const [email, setEmail] = useState("demo@local.dev");
  const [password, setPassword] = useState("Demo@12345");
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState("");
  const [googleRequest, googleResponse, promptGoogle] = Google.useIdTokenAuthRequest({
    clientId: GOOGLE_EXPO_CLIENT_ID || undefined,
    androidClientId: GOOGLE_ANDROID_CLIENT_ID || undefined,
    iosClientId: GOOGLE_IOS_CLIENT_ID || undefined,
    webClientId: GOOGLE_WEB_CLIENT_ID || undefined,
    scopes: ["openid", "profile", "email"],
  });

  const extractError = (error: any) => {
    if (typeof error === "string") return { message: error };
    if (error && typeof error === "object" && typeof error.message === "string") {
      return {
        message: error.message,
        code: typeof error.code === "string" ? error.code : undefined,
        email: typeof error.email === "string" ? error.email : undefined,
      };
    }
    const detail = error?.response?.data?.detail;
    if (typeof detail === "string") return { message: detail };
    if (detail && typeof detail === "object") {
      return {
        message: typeof detail.message === "string" ? detail.message : "Login failed",
        code: typeof detail.code === "string" ? detail.code : undefined,
        email: typeof detail.email === "string" ? detail.email : undefined,
      };
    }
    return { message: "Login failed" };
  };

  const handleLogin = async () => {
    setErr("");
    setLoading(true);
    try {
      await login(email.trim(), password);
    } catch (e: any) {
      const parsed = extractError(e);
      if (parsed.code === "EMAIL_NOT_VERIFIED") {
        router.push({
          pathname: "/verify-email",
          params: { email: parsed.email ?? email.trim().toLowerCase() },
        });
      } else if (parsed.code === "TWO_FACTOR_REQUIRED") {
        router.push({
          pathname: "/two-factor",
          params: { email: parsed.email ?? email.trim().toLowerCase() },
        });
      } else {
        setErr(parsed.message);
      }
    } finally {
      setLoading(false);
    }
  };

  const handleGoogle = async () => {
    if (
      !GOOGLE_EXPO_CLIENT_ID &&
      !GOOGLE_ANDROID_CLIENT_ID &&
      !GOOGLE_IOS_CLIENT_ID &&
      !GOOGLE_WEB_CLIENT_ID
    ) {
      Alert.alert(
        "Google sign-in not configured",
        "Add your Google client IDs to frontend/.env and restart Expo."
      );
      return;
    }
    try {
      setErr("");
      const result = await promptGoogle();
      if (result.type !== "success") {
        return;
      }
    } catch {
      Alert.alert("Google sign-in failed");
    } finally {
      setLoading(false);
    }
  };

  React.useEffect(() => {
    const idToken =
      googleResponse?.type === "success"
        ? googleResponse.authentication?.idToken ?? googleResponse.params?.id_token
        : null;
    if (!idToken) {
      return;
    }
    setLoading(true);
    loginWithGoogleSession(idToken)
      .catch((error) => {
        const parsed = extractError(error);
        if (parsed.code === "TWO_FACTOR_REQUIRED") {
          router.push({
            pathname: "/two-factor",
            params: { email: parsed.email ?? email.trim().toLowerCase() },
          });
        } else {
          setErr(parsed.message || "Google auth failed");
        }
      })
      .finally(() => {
        setLoading(false);
      });
  }, [email, googleResponse, loginWithGoogleSession, router]);

  return (
    <SafeAreaView style={styles.container} testID="login-screen">
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        style={{ flex: 1 }}
      >
        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
          <View style={styles.brand}>
            <View style={styles.brandGlow} />
            <BrandLockup animated imageStyle={styles.lockup} />
            <Text style={styles.subtitle}>Train. Connect. Grow.</Text>
          </View>

          <View style={styles.form}>
            <Text style={styles.label}>EMAIL</Text>
            <TextInput
              testID="login-email-input"
              value={email}
              onChangeText={setEmail}
              autoCapitalize="none"
              keyboardType="email-address"
              placeholder="you@example.com"
              placeholderTextColor={theme.textMuted}
              style={styles.input}
            />

            <Text style={styles.label}>PASSWORD</Text>
            <TextInput
              testID="login-password-input"
              value={password}
              onChangeText={setPassword}
              secureTextEntry
              placeholder="••••••••"
              placeholderTextColor={theme.textMuted}
              style={styles.input}
            />

            {!!err && <Text style={styles.err}>{err}</Text>}

            <TouchableOpacity
              onPress={() => router.push("/forgot-password")}
              style={{ alignSelf: "flex-end", marginTop: 12 }}
            >
              <Text style={{ color: theme.primary, fontSize: 12, fontWeight: "700", letterSpacing: 1 }}>
                FORGOT PASSWORD?
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              testID="login-submit-button"
              style={[styles.primaryBtn, loading && { opacity: 0.6 }]}
              onPress={handleLogin}
              disabled={loading}
            >
              {loading ? <ActivityIndicator color="#fff" /> : <Text style={styles.primaryBtnText}>SIGN IN</Text>}
            </TouchableOpacity>

            <View style={styles.divider}>
              <View style={styles.dividerLine} />
              <Text style={styles.dividerText}>OR</Text>
              <View style={styles.dividerLine} />
            </View>

            <TouchableOpacity
              testID="login-google-button"
              style={styles.googleBtn}
              onPress={handleGoogle}
              disabled={loading || !googleRequest}
            >
              <Ionicons name="logo-google" size={18} color="#fff" />
              <Text style={styles.googleBtnText}>Continue with Google</Text>
            </TouchableOpacity>

            <TouchableOpacity
              testID="go-to-register"
              onPress={() => router.push("/register")}
              style={{ marginTop: 18, alignItems: "center" }}
            >
              <Text style={{ color: theme.textSecondary }}>
                New here? <Text style={{ color: theme.primary, fontWeight: "700" }}>Create an account</Text>
              </Text>
            </TouchableOpacity>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.bg },
  scroll: { flexGrow: 1, padding: 24, justifyContent: "center" },
  brand: { alignItems: "center", marginBottom: 34, position: "relative" },
  brandGlow: {
    position: "absolute",
    top: -18,
    width: 260,
    height: 180,
    borderRadius: 90,
    backgroundColor: theme.primary + "18",
  },
  lockup: { width: 230, height: 148 },
  subtitle: { color: theme.textSecondary, marginTop: -4, letterSpacing: 2, fontSize: 12, fontWeight: "700" },
  form: {},
  label: { color: theme.textMuted, fontSize: 11, fontWeight: "800", letterSpacing: 2, marginBottom: 8, marginTop: 14 },
  input: {
    backgroundColor: theme.bgSurface,
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 14,
    color: theme.text,
    fontSize: 15,
    borderWidth: 1,
    borderColor: theme.border,
  },
  err: { color: theme.primary, marginTop: 10, fontSize: 13 },
  primaryBtn: {
    backgroundColor: theme.primary,
    borderRadius: 999,
    paddingVertical: 16,
    alignItems: "center",
    marginTop: 22,
    shadowColor: theme.primary,
    shadowOpacity: 0.5,
    shadowRadius: 20,
    elevation: 6,
  },
  primaryBtnText: { color: "#fff", fontWeight: "900", letterSpacing: 2, fontSize: 14 },
  divider: { flexDirection: "row", alignItems: "center", marginVertical: 20, gap: 10 },
  dividerLine: { flex: 1, height: 1, backgroundColor: theme.border },
  dividerText: { color: theme.textMuted, fontSize: 11, letterSpacing: 2 },
  googleBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
    borderRadius: 999,
    paddingVertical: 14,
    borderWidth: 1,
    borderColor: theme.border,
    backgroundColor: theme.bgSurface,
  },
  googleBtnText: { color: theme.text, fontWeight: "700", fontSize: 14 },
});
