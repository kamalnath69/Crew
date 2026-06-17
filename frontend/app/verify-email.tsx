import React, { useMemo, useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useAuth } from "../src/lib/auth";
import { theme } from "../src/theme";

function getMessage(error: any, fallback: string) {
  if (typeof error === "string") return error;
  if (error && typeof error === "object" && typeof error.message === "string") {
    return error.message;
  }
  const detail = error?.response?.data?.detail;
  if (typeof detail === "string") return detail;
  if (detail && typeof detail?.message === "string") return detail.message;
  return fallback;
}

export default function VerifyEmailScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ email?: string }>();
  const { verifyEmail, resendVerification } = useAuth();
  const [email, setEmail] = useState(typeof params.email === "string" ? params.email : "");
  const [code, setCode] = useState("");
  const [loading, setLoading] = useState(false);
  const [resent, setResent] = useState("");
  const [err, setErr] = useState("");

  const canSubmit = useMemo(
    () => email.trim().length > 3 && code.trim().length >= 4,
    [email, code]
  );

  const submit = async () => {
    setErr("");
    setResent("");
    setLoading(true);
    try {
      await verifyEmail(email.trim().toLowerCase(), code.trim());
    } catch (error) {
      setErr(getMessage(error, "Verification failed"));
    } finally {
      setLoading(false);
    }
  };

  const resend = async () => {
    setErr("");
    setResent("");
    setLoading(true);
    try {
      const message = await resendVerification(email.trim().toLowerCase());
      setResent(message);
    } catch (error) {
      setErr(getMessage(error, "Could not resend the code"));
    } finally {
      setLoading(false);
    }
  };

  return (
    <SafeAreaView style={styles.container}>
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
          <TouchableOpacity onPress={() => router.back()} style={styles.backButton}>
            <Ionicons name="chevron-back" size={24} color={theme.text} />
          </TouchableOpacity>

          <Text style={styles.title}>CONFIRM YOUR EMAIL</Text>
          <Text style={styles.subtitle}>
            Enter the confirmation code we sent to finish setting up your account.
          </Text>

          <Text style={styles.label}>EMAIL</Text>
          <TextInput
            value={email}
            onChangeText={setEmail}
            autoCapitalize="none"
            keyboardType="email-address"
            placeholder="you@example.com"
            placeholderTextColor={theme.textMuted}
            style={styles.input}
          />

          <Text style={styles.label}>CONFIRMATION CODE</Text>
          <TextInput
            value={code}
            onChangeText={setCode}
            keyboardType="number-pad"
            placeholder="6-digit code"
            placeholderTextColor={theme.textMuted}
            style={styles.input}
          />

          {!!err && <Text style={styles.err}>{err}</Text>}
          {!!resent && <Text style={styles.ok}>{resent}</Text>}

          <TouchableOpacity
            style={[styles.primaryBtn, (!canSubmit || loading) && { opacity: 0.6 }]}
            disabled={!canSubmit || loading}
            onPress={submit}
          >
            {loading ? <ActivityIndicator color="#fff" /> : <Text style={styles.primaryBtnText}>VERIFY EMAIL</Text>}
          </TouchableOpacity>

          <TouchableOpacity onPress={resend} disabled={loading} style={styles.secondaryBtn}>
            <Text style={styles.secondaryBtnText}>RESEND CODE</Text>
          </TouchableOpacity>

          <TouchableOpacity onPress={() => router.replace("/login")} style={{ marginTop: 18, alignItems: "center" }}>
            <Text style={{ color: theme.textSecondary }}>
              Already verified? <Text style={{ color: theme.primary, fontWeight: "700" }}>Sign in</Text>
            </Text>
          </TouchableOpacity>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.bg },
  scroll: { padding: 24, justifyContent: "center", flexGrow: 1 },
  backButton: { padding: 8, marginBottom: 10, alignSelf: "flex-start" },
  title: { color: theme.text, fontSize: 30, fontWeight: "900", letterSpacing: 2 },
  subtitle: { color: theme.textSecondary, marginTop: 8, marginBottom: 20, lineHeight: 22 },
  label: { color: theme.textMuted, fontSize: 11, fontWeight: "800", letterSpacing: 2, marginTop: 14, marginBottom: 8 },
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
  ok: { color: "#4ade80", marginTop: 10, fontSize: 13 },
  primaryBtn: {
    backgroundColor: theme.primary,
    borderRadius: 999,
    paddingVertical: 16,
    alignItems: "center",
    marginTop: 22,
  },
  primaryBtnText: { color: "#fff", fontWeight: "900", letterSpacing: 2, fontSize: 14 },
  secondaryBtn: {
    borderRadius: 999,
    borderWidth: 1,
    borderColor: theme.border,
    paddingVertical: 14,
    alignItems: "center",
    marginTop: 12,
    backgroundColor: theme.bgSurface,
  },
  secondaryBtnText: { color: theme.text, fontWeight: "800", letterSpacing: 1.5 },
});
