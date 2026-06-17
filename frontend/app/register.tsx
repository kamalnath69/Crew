import React, { useState } from "react";
import {
  View, Text, TextInput, TouchableOpacity, StyleSheet,
  KeyboardAvoidingView, Platform, ScrollView, ActivityIndicator,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useAuth } from "../src/lib/auth";
import { theme } from "../src/theme";
import { BrandLockup } from "../src/components/BrandLockup";

export default function Register() {
  const router = useRouter();
  const { register } = useAuth();
  const [form, setForm] = useState({ name: "", username: "", email: "", password: "" });
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState("");

  const submit = async () => {
    setErr(""); setLoading(true);
    try {
      const result = await register(form);
      router.replace({
        pathname: "/verify-email",
        params: { email: result.email },
      });
    } catch (e: any) {
      if (typeof e === "string") {
        setErr(e);
      } else if (e && typeof e.message === "string") {
        setErr(e.message);
      } else {
        const d = e?.response?.data?.detail;
        setErr(typeof d === "string" ? d : "Registration failed");
      }
    } finally { setLoading(false); }
  };

  return (
    <SafeAreaView style={styles.container} testID="register-screen">
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
          <TouchableOpacity onPress={() => router.back()} style={{ padding: 8, marginBottom: 10 }} testID="back-btn">
            <Ionicons name="chevron-back" size={24} color={theme.text} />
          </TouchableOpacity>

          <View style={styles.brandWrap}>
            <View style={styles.brandGlow} />
            <BrandLockup animated imageStyle={styles.lockup} />
          </View>
          <Text style={styles.title}>JOIN THE CREW</Text>
          <Text style={styles.subtitle}>Start your fitness journey with a sharper, brighter Crew experience.</Text>

          {[
            { k: "name", label: "NAME", placeholder: "Your full name" },
            { k: "username", label: "USERNAME", placeholder: "handle" },
            { k: "email", label: "EMAIL", placeholder: "you@example.com" },
            { k: "password", label: "PASSWORD", placeholder: "at least 6 chars", secure: true },
          ].map((f) => (
            <View key={f.k}>
              <Text style={styles.label}>{f.label}</Text>
              <TextInput
                testID={`register-${f.k}-input`}
                value={(form as any)[f.k]}
                onChangeText={(v) => setForm((s) => ({ ...s, [f.k]: v }))}
                placeholder={f.placeholder}
                placeholderTextColor={theme.textMuted}
                secureTextEntry={!!f.secure}
                autoCapitalize={f.k === "name" ? "words" : "none"}
                keyboardType={f.k === "email" ? "email-address" : "default"}
                style={styles.input}
              />
            </View>
          ))}

          {!!err && <Text style={styles.err}>{err}</Text>}

          <TouchableOpacity
            testID="register-submit-button"
            style={[styles.primaryBtn, loading && { opacity: 0.6 }]}
            onPress={submit}
            disabled={loading}
          >
            {loading ? <ActivityIndicator color="#fff" /> : <Text style={styles.primaryBtnText}>CREATE ACCOUNT</Text>}
          </TouchableOpacity>

          <TouchableOpacity onPress={() => router.back()} style={{ marginTop: 18, alignItems: "center" }}>
            <Text style={{ color: theme.textSecondary }}>
              Already have an account? <Text style={{ color: theme.primary, fontWeight: "700" }}>Sign in</Text>
            </Text>
          </TouchableOpacity>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.bg },
  scroll: { padding: 24 },
  brandWrap: { alignItems: "center", marginBottom: 12, position: "relative" },
  brandGlow: {
    position: "absolute",
    width: 250,
    height: 170,
    borderRadius: 90,
    backgroundColor: theme.primary + "14",
    top: -12,
  },
  lockup: { width: 212, height: 132 },
  title: { color: theme.text, fontSize: 32, fontWeight: "900", letterSpacing: 3 },
  subtitle: { color: theme.textSecondary, marginTop: 6, marginBottom: 20, lineHeight: 20 },
  label: { color: theme.textMuted, fontSize: 11, fontWeight: "800", letterSpacing: 2, marginTop: 14, marginBottom: 8 },
  input: {
    backgroundColor: theme.bgSurface, borderRadius: 12, paddingHorizontal: 16, paddingVertical: 14,
    color: theme.text, fontSize: 15, borderWidth: 1, borderColor: theme.border,
  },
  err: { color: theme.primary, marginTop: 10, fontSize: 13 },
  primaryBtn: {
    backgroundColor: theme.primary, borderRadius: 999, paddingVertical: 16, alignItems: "center", marginTop: 22,
  },
  primaryBtnText: { color: "#fff", fontWeight: "900", letterSpacing: 2, fontSize: 14 },
});
