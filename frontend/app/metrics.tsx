import React, { useEffect, useMemo, useState } from "react";
import {
  Alert,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { MetricEntry } from "../src/lib/api";
import { theme } from "../src/theme";
import {
  useAddMetricMutation,
  useGetChallengesQuery,
  useGetMetricsPageQuery,
  useGetMetricsSummaryQuery,
  useJoinChallengeMutation,
} from "../src/store/apiSlice";

const PAGE_SIZE = 12;

export default function Metrics() {
  const router = useRouter();
  const [offset, setOffset] = useState(0);
  const [metrics, setMetrics] = useState<MetricEntry[]>([]);
  const { data: metricsPage, isFetching, refetch } = useGetMetricsPageQuery({ offset, limit: PAGE_SIZE });
  const { data: summary, isFetching: isSummaryFetching } = useGetMetricsSummaryQuery();
  const { data: challenges = [] } = useGetChallengesQuery();
  const [addMetric, { isLoading }] = useAddMetricMutation();
  const [joinChallenge, { isLoading: isJoiningChallenge }] = useJoinChallengeMutation();

  const [weight, setWeight] = useState("");
  const [fat, setFat] = useState("");
  const [muscle, setMuscle] = useState("");
  const [note, setNote] = useState("");

  useEffect(() => {
    if (!metricsPage) return;
    setMetrics((prev) =>
      offset === 0
        ? metricsPage.items
        : [...prev, ...metricsPage.items.filter((item) => !prev.some((prevItem) => prevItem.metric_id === item.metric_id))]
    );
  }, [metricsPage, offset]);

  const relevantChallenges = useMemo(
    () => challenges.filter((challenge) => challenge.metric_type === "metrics_logged").slice(0, 2),
    [challenges]
  );

  const weightPoints = useMemo(
    () => (summary?.timeline ?? []).filter((item) => item.weight_kg != null),
    [summary?.timeline]
  );

  const chartMax = useMemo(() => {
    const values = weightPoints.map((item) => item.weight_kg ?? 0);
    return values.length ? Math.max(...values) + 1 : 100;
  }, [weightPoints]);

  const chartMin = useMemo(() => {
    const values = weightPoints.map((item) => item.weight_kg ?? 0);
    return values.length ? Math.min(...values) - 1 : 0;
  }, [weightPoints]);

  const chartRange = Math.max(chartMax - chartMin, 1);

  const onSubmit = async () => {
    if (!weight && !fat && !muscle && !note.trim()) {
      Alert.alert("Add some data", "Log at least one measurement or a short note.");
      return;
    }
    try {
      await addMetric({
        weight_kg: weight ? parseFloat(weight) : null,
        body_fat: fat ? parseFloat(fat) : null,
        muscle_mass: muscle ? parseFloat(muscle) : null,
        note: note.trim(),
      }).unwrap();
      setWeight("");
      setFat("");
      setMuscle("");
      setNote("");
    } catch {
      Alert.alert("Could not save metric", "Please try again.");
    }
  };

  const refreshAll = () => {
    setOffset(0);
    refetch();
  };

  return (
    <SafeAreaView style={styles.container} edges={["top"]} testID="metrics-screen">
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()}>
          <Ionicons name="chevron-back" size={26} color={theme.text} />
        </TouchableOpacity>
        <Text style={styles.title}>BODY METRICS</Text>
        <TouchableOpacity onPress={refetch}>
          <Ionicons name="refresh" size={20} color={theme.textSecondary} />
        </TouchableOpacity>
      </View>

      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            tintColor={theme.primary}
            refreshing={isFetching || isSummaryFetching}
            onRefresh={refreshAll}
          />
        }
      >
        <View style={styles.hero}>
          <Text style={styles.heroEyebrow}>Progress, not guesswork</Text>
          <Text style={styles.heroTitle}>
            {summary?.latest_entry?.weight_kg != null ? `${summary.latest_entry.weight_kg} kg` : "No weigh-in yet"}
          </Text>
          <Text style={styles.heroSub}>
            {summary?.change_since_start?.weight_kg != null
              ? `${summary.change_since_start.weight_kg > 0 ? "+" : ""}${summary.change_since_start.weight_kg} kg since your first tracked entry`
              : "Start tracking to unlock change trends and body composition movement."}
          </Text>
        </View>

        {!!summary?.ai_insights && (
          <View style={styles.aiCard}>
            <View style={styles.aiHeader}>
              <View style={{ flex: 1 }}>
                <Text style={styles.aiEyebrow}>AI COACH</Text>
                <Text style={styles.aiTitle}>Momentum {summary.ai_insights.momentum_score}/100</Text>
              </View>
              <View style={styles.aiScoreStack}>
                <View style={styles.aiScoreBadge}>
                  <Ionicons name="flash" size={14} color={theme.primary} />
                  <Text style={styles.aiScoreText}>{summary.ai_insights.momentum_score}</Text>
                </View>
                <View style={styles.aiScoreBadge}>
                  <Ionicons name="analytics" size={14} color={theme.success} />
                  <Text style={styles.aiScoreText}>{summary.ai_insights.consistency_score}</Text>
                </View>
              </View>
            </View>
            <Text style={styles.aiSummary}>{summary.ai_insights.summary}</Text>
            {!!summary.ai_insights.wins.length && (
              <View style={styles.aiListBlock}>
                {summary.ai_insights.wins.map((item) => (
                  <View key={item} style={styles.aiListRow}>
                    <Ionicons name="checkmark-circle" size={16} color={theme.success} />
                    <Text style={styles.aiListText}>{item}</Text>
                  </View>
                ))}
              </View>
            )}
            {!!summary.ai_insights.recommendations.length && (
              <View style={styles.aiTipBox}>
                <Text style={styles.aiTipTitle}>AI recommendations</Text>
                {summary.ai_insights.recommendations.map((item) => (
                  <Text key={item} style={styles.aiTipText}>• {item}</Text>
                ))}
              </View>
            )}
            {!!summary.ai_insights.risk_flags.length && (
              <View style={styles.aiRiskWrap}>
                {summary.ai_insights.risk_flags.map((flag) => (
                  <View key={flag.title} style={styles.aiRiskCard}>
                    <Text style={styles.aiRiskTitle}>{flag.title}</Text>
                    <Text style={styles.aiRiskText}>{flag.detail}</Text>
                  </View>
                ))}
              </View>
            )}
            <View style={styles.aiMilestone}>
              <Ionicons name="flag" size={15} color={theme.warning} />
              <Text style={styles.aiMilestoneText}>{summary.ai_insights.next_milestone}</Text>
            </View>
          </View>
        )}

        <View style={styles.statGrid}>
          <StatTile label="Logging streak" value={`${summary?.logging_streak_days ?? 0}d`} icon="flame" color={theme.primary} />
          <StatTile label="30-day entries" value={`${summary?.entries_last_30_days ?? 0}`} icon="calendar" color={theme.secondary} />
          <StatTile
            label="Body fat"
            value={summary?.latest_entry?.body_fat != null ? `${summary.latest_entry.body_fat}%` : "--"}
            icon="water"
            color={theme.warning}
          />
          <StatTile
            label="Muscle mass"
            value={summary?.latest_entry?.muscle_mass != null ? `${summary.latest_entry.muscle_mass}kg` : "--"}
            icon="barbell"
            color={theme.success}
          />
        </View>

        <View style={styles.card}>
          <Text style={styles.cardEyebrow}>Weight timeline</Text>
          <Text style={styles.cardTitle}>Recent body trend</Text>
          <View style={styles.chartWrap}>
            {weightPoints.length === 0 ? (
              <Text style={styles.emptyChart}>Your chart will appear after the first weight log.</Text>
            ) : (
              weightPoints.map((point, index) => {
                const height = (((point.weight_kg ?? 0) - chartMin) / chartRange) * 118 + 12;
                return (
                  <View key={`${point.label}-${point.weight_kg ?? "na"}-${index}`} style={styles.chartBarCol}>
                    <View style={[styles.chartBar, { height }]} />
                    <Text style={styles.chartLabel}>{point.label.split(" ")[0]}</Text>
                  </View>
                );
              })
            )}
          </View>
        </View>

        <View style={styles.deltaRow}>
          <DeltaCard
            label="Since previous"
            value={summary?.change_since_previous?.weight_kg}
            suffix="kg"
          />
          <DeltaCard
            label="Body fat shift"
            value={summary?.change_since_start?.body_fat}
            suffix="%"
          />
        </View>

        {relevantChallenges.length > 0 && (
          <View style={styles.card}>
            <Text style={styles.cardEyebrow}>Challenges</Text>
            <Text style={styles.cardTitle}>Metric accountability</Text>
            {relevantChallenges.map((challenge) => (
              <View key={challenge.challenge_id} style={styles.challengeRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.challengeTitle}>{challenge.title}</Text>
                  <Text style={styles.challengeSub}>
                    {challenge.progress_value}/{challenge.goal_value} logged
                  </Text>
                </View>
                <TouchableOpacity
                  style={[styles.challengeBtn, challenge.joined && styles.challengeBtnMuted]}
                  onPress={() => joinChallenge(challenge.challenge_id)}
                  disabled={isJoiningChallenge}
                >
                  <Text style={styles.challengeBtnText}>
                    {challenge.completed ? (challenge.reward_claimed ? "DONE" : "CLAIM") : challenge.joined ? "TRACKING" : "JOIN"}
                  </Text>
                </TouchableOpacity>
              </View>
            ))}
          </View>
        )}

        <View style={styles.card}>
          <Text style={styles.cardEyebrow}>New entry</Text>
          <Text style={styles.cardTitle}>Log your check-in</Text>
          <TextInput
            value={weight}
            onChangeText={setWeight}
            placeholder="Weight (kg)"
            placeholderTextColor={theme.textMuted}
            keyboardType="numeric"
            style={styles.input}
            testID="metric-weight"
          />
          <View style={styles.inlineInputs}>
            <TextInput
              value={fat}
              onChangeText={setFat}
              placeholder="Body fat %"
              placeholderTextColor={theme.textMuted}
              keyboardType="numeric"
              style={[styles.input, styles.inlineInput]}
              testID="metric-fat"
            />
            <TextInput
              value={muscle}
              onChangeText={setMuscle}
              placeholder="Muscle mass"
              placeholderTextColor={theme.textMuted}
              keyboardType="numeric"
              style={[styles.input, styles.inlineInput]}
              testID="metric-muscle"
            />
          </View>
          <TextInput
            value={note}
            onChangeText={setNote}
            placeholder="Quick note: cut phase, sleep quality, hydration, confidence..."
            placeholderTextColor={theme.textMuted}
            style={[styles.input, styles.noteInput]}
            multiline
          />
          <TouchableOpacity style={styles.primaryBtn} onPress={onSubmit} disabled={isLoading} testID="metric-submit">
            <Text style={styles.primaryBtnText}>{isLoading ? "SAVING..." : "ADD ENTRY"}</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.card}>
          <Text style={styles.cardEyebrow}>History</Text>
          <Text style={styles.cardTitle}>Every check-in counts</Text>
          {metrics.length === 0 ? (
            <Text style={styles.emptyChart}>Your metric history will build here once you start logging.</Text>
          ) : (
            metrics.map((entry) => (
                <View key={entry.metric_id} style={styles.historyRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.historyDate}>
                      {new Date(entry.created_at).toLocaleDateString()}
                    </Text>
                    {!!entry.note && <Text style={styles.historyNote}>{entry.note}</Text>}
                  </View>
                  <View style={styles.historyChips}>
                    {entry.weight_kg != null && <DataChip label={`${entry.weight_kg}kg`} />}
                    {entry.body_fat != null && <DataChip label={`${entry.body_fat}% BF`} />}
                    {entry.muscle_mass != null && <DataChip label={`${entry.muscle_mass}kg muscle`} />}
                  </View>
                </View>
              ))
          )}
          {metricsPage?.has_more && (
            <TouchableOpacity style={styles.loadMoreBtn} onPress={() => setOffset(metricsPage.next_offset)}>
              <Text style={styles.loadMoreBtnText}>LOAD MORE</Text>
            </TouchableOpacity>
          )}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

function StatTile({
  label,
  value,
  icon,
  color,
}: {
  label: string;
  value: string;
  icon: keyof typeof Ionicons.glyphMap;
  color: string;
}) {
  return (
    <View style={styles.statTile}>
      <View style={[styles.statIcon, { backgroundColor: `${color}1d` }]}>
        <Ionicons name={icon} size={16} color={color} />
      </View>
      <Text style={styles.statLabel}>{label}</Text>
      <Text style={styles.statValue}>{value}</Text>
    </View>
  );
}

function DeltaCard({
  label,
  value,
  suffix,
}: {
  label: string;
  value?: number | null;
  suffix: string;
}) {
  const pretty = value == null ? "--" : `${value > 0 ? "+" : ""}${value}${suffix}`;
  const positive = value != null && value > 0;
  return (
    <View style={styles.deltaCard}>
      <Text style={styles.deltaLabel}>{label}</Text>
      <Text style={[styles.deltaValue, positive && { color: theme.success }, value != null && value < 0 && { color: theme.primary }]}>
        {pretty}
      </Text>
    </View>
  );
}

function DataChip({ label }: { label: string }) {
  return (
    <View style={styles.dataChip}>
      <Text style={styles.dataChipText}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.bg },
  header: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  title: { color: theme.text, fontSize: 14, fontWeight: "900", letterSpacing: 2 },
  content: { padding: 16, paddingTop: 4, paddingBottom: 60 },
  hero: {
    backgroundColor: theme.bgElevated,
    borderRadius: 22,
    padding: 18,
    borderWidth: 1,
    borderColor: theme.border,
  },
  heroEyebrow: { color: theme.textMuted, fontSize: 11, letterSpacing: 2, fontWeight: "800" },
  heroTitle: { color: theme.text, fontSize: 32, fontWeight: "900", marginTop: 8 },
  heroSub: { color: theme.textSecondary, marginTop: 8, lineHeight: 20 },
  aiCard: {
    marginTop: 14,
    backgroundColor: theme.bgElevated,
    borderRadius: 22,
    padding: 16,
    borderWidth: 1,
    borderColor: theme.primary + "33",
  },
  aiHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 },
  aiEyebrow: { color: theme.textMuted, fontSize: 11, letterSpacing: 2, fontWeight: "800" },
  aiTitle: { color: theme.text, fontSize: 20, fontWeight: "900", marginTop: 6 },
  aiScoreStack: { gap: 8 },
  aiScoreBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    alignSelf: "flex-end",
    backgroundColor: theme.bgSurface,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderWidth: 1,
    borderColor: theme.border,
  },
  aiScoreText: { color: theme.text, fontWeight: "900", fontSize: 12 },
  aiSummary: { color: theme.textSecondary, marginTop: 12, lineHeight: 20 },
  aiListBlock: { gap: 10, marginTop: 14 },
  aiListRow: { flexDirection: "row", gap: 8, alignItems: "flex-start" },
  aiListText: { flex: 1, color: theme.text, lineHeight: 18, fontSize: 13 },
  aiTipBox: {
    marginTop: 14,
    padding: 12,
    borderRadius: 16,
    backgroundColor: theme.bgSurface,
    borderWidth: 1,
    borderColor: theme.border,
  },
  aiTipTitle: { color: theme.text, fontWeight: "800", marginBottom: 6 },
  aiTipText: { color: theme.textSecondary, lineHeight: 18, fontSize: 12 },
  aiRiskWrap: { gap: 10, marginTop: 14 },
  aiRiskCard: {
    borderRadius: 16,
    padding: 12,
    backgroundColor: theme.warning + "12",
    borderWidth: 1,
    borderColor: theme.warning + "35",
  },
  aiRiskTitle: { color: theme.warning, fontWeight: "900", fontSize: 12, letterSpacing: 1.1 },
  aiRiskText: { color: theme.text, marginTop: 6, lineHeight: 18, fontSize: 12 },
  aiMilestone: { flexDirection: "row", gap: 8, alignItems: "center", marginTop: 14 },
  aiMilestoneText: { flex: 1, color: theme.text, lineHeight: 18, fontSize: 13, fontWeight: "700" },
  statGrid: { flexDirection: "row", flexWrap: "wrap", gap: 10, marginTop: 14 },
  statTile: {
    width: "47%",
    backgroundColor: theme.bgElevated,
    borderRadius: 18,
    padding: 14,
    borderWidth: 1,
    borderColor: theme.border,
  },
  statIcon: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 10,
  },
  statLabel: { color: theme.textMuted, fontSize: 11, fontWeight: "800", letterSpacing: 1.5 },
  statValue: { color: theme.text, fontSize: 24, fontWeight: "900", marginTop: 6 },
  card: {
    backgroundColor: theme.bgElevated,
    borderRadius: 22,
    padding: 16,
    borderWidth: 1,
    borderColor: theme.border,
    marginTop: 14,
  },
  cardEyebrow: { color: theme.textMuted, fontSize: 11, letterSpacing: 2, fontWeight: "800" },
  cardTitle: { color: theme.text, fontSize: 20, fontWeight: "900", marginTop: 6, marginBottom: 12 },
  chartWrap: {
    minHeight: 150,
    flexDirection: "row",
    alignItems: "flex-end",
    justifyContent: "space-between",
    gap: 8,
  },
  chartBarCol: { flex: 1, alignItems: "center", justifyContent: "flex-end" },
  chartBar: {
    width: "90%",
    borderRadius: 10,
    backgroundColor: theme.primary,
    minHeight: 12,
  },
  chartLabel: { color: theme.textMuted, fontSize: 10, marginTop: 8 },
  emptyChart: { color: theme.textSecondary, lineHeight: 20 },
  deltaRow: { flexDirection: "row", gap: 10, marginTop: 14 },
  deltaCard: {
    flex: 1,
    backgroundColor: theme.bgElevated,
    borderRadius: 18,
    padding: 16,
    borderWidth: 1,
    borderColor: theme.border,
  },
  deltaLabel: { color: theme.textMuted, fontSize: 11, fontWeight: "800", letterSpacing: 1.5 },
  deltaValue: { color: theme.text, fontSize: 24, fontWeight: "900", marginTop: 8 },
  challengeRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: theme.bgSurface,
    borderRadius: 16,
    padding: 12,
    marginTop: 8,
    borderWidth: 1,
    borderColor: theme.border,
  },
  challengeTitle: { color: theme.text, fontWeight: "800" },
  challengeSub: { color: theme.textSecondary, marginTop: 4, fontSize: 12 },
  challengeBtn: {
    backgroundColor: theme.primary,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  challengeBtnMuted: { backgroundColor: theme.bg },
  challengeBtnText: { color: "#fff", fontSize: 10, fontWeight: "900", letterSpacing: 1.2 },
  input: {
    backgroundColor: theme.bgSurface,
    color: theme.text,
    padding: 12,
    borderRadius: 12,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: theme.border,
  },
  inlineInputs: { flexDirection: "row", gap: 10 },
  inlineInput: { flex: 1 },
  noteInput: { minHeight: 88, textAlignVertical: "top" },
  primaryBtn: {
    backgroundColor: theme.primary,
    paddingVertical: 14,
    alignItems: "center",
    borderRadius: 999,
    marginTop: 6,
  },
  primaryBtnText: { color: "#fff", fontWeight: "900", letterSpacing: 1.8 },
  historyRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: theme.borderMuted,
  },
  historyDate: { color: theme.text, fontWeight: "800" },
  historyNote: { color: theme.textSecondary, fontSize: 12, marginTop: 4, lineHeight: 18 },
  historyChips: { alignItems: "flex-end", gap: 6 },
  dataChip: {
    backgroundColor: theme.bgSurface,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderWidth: 1,
    borderColor: theme.border,
  },
  dataChipText: { color: theme.text, fontSize: 11, fontWeight: "700" },
  loadMoreBtn: {
    marginTop: 14,
    alignSelf: "center",
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 999,
    backgroundColor: theme.bgSurface,
    borderWidth: 1,
    borderColor: theme.border,
  },
  loadMoreBtnText: { color: theme.primary, fontWeight: "800", letterSpacing: 1.2, fontSize: 12 },
});
