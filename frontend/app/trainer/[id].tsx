import React, { useCallback, useEffect, useState } from "react";
import { View, Text, StyleSheet, ScrollView, TextInput, TouchableOpacity, Alert, Image, Platform } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import { api } from "../../src/lib/api";
import { theme } from "../../src/theme";
import { useAuth } from "../../src/lib/auth";

type Plan = {
  plan_id: string; trainer_id: string; title: string; description: string;
  price_inr: number; period_days: number; is_active: boolean;
};

export default function TrainerSubscriptions() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { user } = useAuth();
  const [plans, setPlans] = useState<Plan[]>([]);
  const [trainer, setTrainer] = useState<any>(null);
  const [busy, setBusy] = useState<string | null>(null);

  // creation form (only shown when viewing own profile and is_trainer)
  const [showCreate, setShowCreate] = useState(false);
  const [title, setTitle] = useState("Premium Coaching");
  const [desc, setDesc] = useState("Personalized programs, weekly form checks, exclusive video drops.");
  const [price, setPrice] = useState("499");
  const [days, setDays] = useState("30");

  const load = useCallback(async () => {
    try {
      const [u, p] = await Promise.all([
        api.get(`/users/${id}`),
        api.get(`/trainer/${id}/plans`),
      ]);
      setTrainer(u.data);
      setPlans(p.data);
    } catch {}
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  const isOwn = user?.user_id === id;

  const createPlan = async () => {
    try {
      await api.post("/trainer/plans", {
        title, description: desc, price_inr: parseInt(price || "0"), period_days: parseInt(days || "30"),
      });
      setShowCreate(false);
      load();
    } catch (e: any) {
      Alert.alert(e?.response?.data?.detail ?? "Failed");
    }
  };

  const subscribe = async (plan: Plan) => {
    setBusy(plan.plan_id);
    try {
      const { data } = await api.post("/payments/order", { plan_id: plan.plan_id });
      // Open Razorpay checkout
      if (Platform.OS === "web" && (window as any).Razorpay) {
        // Web: razorpay checkout.js loaded
        openRazorpayWeb(data, plan);
      } else if (Platform.OS === "web") {
        // Inject script
        await loadRazorpayScript();
        openRazorpayWeb(data, plan);
      } else {
        // Mobile: would normally open RazorpayCheckout RN module; for now, show info
        Alert.alert(
          "Razorpay order created",
          `Order: ${data.order_id}\nAmount: ₹${plan.price_inr}\n\nIn a dev build with react-native-razorpay installed, checkout would open here. On web preview the native modal opens automatically.`,
        );
      }
    } catch (e: any) {
      const detail = e?.response?.data?.detail ?? "Razorpay not configured";
      Alert.alert("Subscription failed", `${detail}\n\nAdd RAZORPAY_KEY_ID + RAZORPAY_KEY_SECRET to /app/backend/.env to enable real checkout.`);
    } finally {
      setBusy(null);
    }
  };

  const loadRazorpayScript = () => new Promise<void>((resolve, reject) => {
    if (typeof document === "undefined") return reject();
    const existing = document.getElementById("razorpay-checkout-js");
    if (existing) return resolve();
    const s = document.createElement("script");
    s.id = "razorpay-checkout-js";
    s.src = "https://checkout.razorpay.com/v1/checkout.js";
    s.onload = () => resolve();
    s.onerror = () => reject();
    document.body.appendChild(s);
  });

  const openRazorpayWeb = (data: any, plan: Plan) => {
    // @ts-ignore
    const rzp = new window.Razorpay({
      key: data.key_id,
      amount: data.amount,
      currency: "INR",
      order_id: data.order_id,
      name: trainer?.name ?? "Trainer",
      description: plan.title,
      prefill: { email: user?.email, name: user?.name },
      handler: async (resp: any) => {
        try {
          await api.post("/payments/verify", {
            order_id: data.order_id,
            razorpay_payment_id: resp.razorpay_payment_id,
            razorpay_signature: resp.razorpay_signature,
          });
          Alert.alert("Subscribed!", `Welcome to ${plan.title}.`);
        } catch {
          Alert.alert("Verification failed");
        }
      },
      theme: { color: "#FF3B30" },
    });
    rzp.open();
  };

  if (!trainer) return null;

  return (
    <SafeAreaView style={styles.container} edges={["top"]} testID="trainer-subs-screen">
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()}>
          <Ionicons name="chevron-back" size={26} color={theme.text} />
        </TouchableOpacity>
        <Text style={styles.title}>SUBSCRIPTIONS</Text>
        <View style={{ width: 26 }} />
      </View>

      <ScrollView contentContainerStyle={{ padding: 16 }}>
        <View style={styles.trainerCard}>
          <Image source={{ uri: trainer.avatar }} style={styles.avatar} />
          <View style={{ flex: 1, marginLeft: 12 }}>
            <Text style={styles.trainerName}>{trainer.name}</Text>
            <Text style={styles.trainerSub}>{trainer.is_trainer ? "Certified Trainer" : "Athlete"}</Text>
          </View>
        </View>

        {plans.length === 0 ? (
          <Text style={styles.empty}>
            {isOwn ? "You haven't created any plans yet." : "This user has no active plans."}
          </Text>
        ) : (
          plans.map((p) => (
            <View key={p.plan_id} style={styles.planCard} testID={`plan-${p.plan_id}`}>
              <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start" }}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.planTitle}>{p.title}</Text>
                  <Text style={styles.planDesc}>{p.description}</Text>
                </View>
                <View style={styles.priceTag}>
                  <Text style={styles.priceText}>₹{p.price_inr}</Text>
                  <Text style={styles.periodText}>/ {p.period_days}d</Text>
                </View>
              </View>
              {!isOwn && (
                <TouchableOpacity
                  style={[styles.subscribeBtn, busy === p.plan_id && { opacity: 0.6 }]}
                  onPress={() => subscribe(p)}
                  disabled={busy === p.plan_id}
                  testID={`subscribe-${p.plan_id}`}
                >
                  <Text style={styles.subscribeText}>{busy === p.plan_id ? "PROCESSING…" : "SUBSCRIBE"}</Text>
                </TouchableOpacity>
              )}
            </View>
          ))
        )}

        {isOwn && trainer.is_trainer && (
          <>
            {!showCreate ? (
              <TouchableOpacity style={styles.createBtn} onPress={() => setShowCreate(true)} testID="show-create-plan">
                <Ionicons name="add-circle" size={20} color="#fff" />
                <Text style={styles.createBtnText}>NEW PLAN</Text>
              </TouchableOpacity>
            ) : (
              <View style={styles.formCard}>
                <Text style={styles.label}>TITLE</Text>
                <TextInput value={title} onChangeText={setTitle} style={styles.input} placeholderTextColor={theme.textMuted} testID="plan-title" />
                <Text style={styles.label}>DESCRIPTION</Text>
                <TextInput value={desc} onChangeText={setDesc} style={[styles.input, { height: 80 }]} multiline placeholderTextColor={theme.textMuted} testID="plan-desc" />
                <View style={{ flexDirection: "row", gap: 10 }}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.label}>PRICE (₹)</Text>
                    <TextInput value={price} onChangeText={setPrice} keyboardType="numeric" style={styles.input} placeholderTextColor={theme.textMuted} testID="plan-price" />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.label}>PERIOD (DAYS)</Text>
                    <TextInput value={days} onChangeText={setDays} keyboardType="numeric" style={styles.input} placeholderTextColor={theme.textMuted} testID="plan-days" />
                  </View>
                </View>
                <View style={{ flexDirection: "row", gap: 8, marginTop: 14 }}>
                  <TouchableOpacity style={[styles.cancelBtn]} onPress={() => setShowCreate(false)}>
                    <Text style={{ color: theme.text, fontWeight: "800" }}>CANCEL</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={styles.createBtnFull} onPress={createPlan} testID="create-plan-submit">
                    <Text style={styles.createBtnText}>CREATE</Text>
                  </TouchableOpacity>
                </View>
              </View>
            )}
          </>
        )}

        <Text style={styles.disclaimer}>
          Razorpay-powered. Subscriptions work fully when RAZORPAY_KEY_ID + RAZORPAY_KEY_SECRET are configured in backend env.
        </Text>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.bg },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", padding: 14, borderBottomWidth: 1, borderBottomColor: theme.borderMuted },
  title: { color: theme.text, fontWeight: "900", letterSpacing: 2 },
  trainerCard: { flexDirection: "row", alignItems: "center", padding: 14, backgroundColor: theme.bgElevated, borderRadius: 14, borderWidth: 1, borderColor: theme.border, marginBottom: 16 },
  avatar: { width: 60, height: 60, borderRadius: 30, borderWidth: 2, borderColor: theme.warning },
  trainerName: { color: theme.text, fontSize: 18, fontWeight: "900" },
  trainerSub: { color: theme.warning, fontSize: 11, fontWeight: "800", letterSpacing: 1.5, marginTop: 2 },
  empty: { color: theme.textSecondary, textAlign: "center", padding: 30 },
  planCard: { padding: 16, backgroundColor: theme.bgElevated, borderRadius: 14, borderWidth: 1, borderColor: theme.border, marginBottom: 12 },
  planTitle: { color: theme.text, fontSize: 17, fontWeight: "900" },
  planDesc: { color: theme.textSecondary, fontSize: 13, lineHeight: 19, marginTop: 4 },
  priceTag: { alignItems: "flex-end", marginLeft: 10 },
  priceText: { color: theme.warning, fontSize: 22, fontWeight: "900" },
  periodText: { color: theme.textMuted, fontSize: 11 },
  subscribeBtn: { backgroundColor: theme.primary, paddingVertical: 12, borderRadius: 999, alignItems: "center", marginTop: 12 },
  subscribeText: { color: "#fff", fontWeight: "900", letterSpacing: 1.5, fontSize: 13 },
  createBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, backgroundColor: theme.warning + "33", borderWidth: 1, borderColor: theme.warning, padding: 14, borderRadius: 14, marginTop: 6 },
  createBtnFull: { flex: 1, backgroundColor: theme.primary, padding: 12, borderRadius: 999, alignItems: "center" },
  createBtnText: { color: "#fff", fontWeight: "900", letterSpacing: 1.5 },
  cancelBtn: { flex: 1, padding: 12, borderRadius: 999, alignItems: "center", backgroundColor: theme.bgSurface, borderWidth: 1, borderColor: theme.border },
  formCard: { padding: 14, backgroundColor: theme.bgElevated, borderRadius: 14, borderWidth: 1, borderColor: theme.border, marginTop: 6 },
  label: { color: theme.textMuted, fontSize: 11, fontWeight: "800", letterSpacing: 2, marginTop: 8, marginBottom: 6 },
  input: { backgroundColor: theme.bgSurface, color: theme.text, padding: 12, borderRadius: 10, borderWidth: 1, borderColor: theme.border },
  disclaimer: { color: theme.textMuted, textAlign: "center", marginTop: 18, fontSize: 11 },
});
