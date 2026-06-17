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
import { WorkoutEntry } from "../src/lib/api";
import { theme } from "../src/theme";
import {
  useAddWorkoutMutation,
  useGetWorkoutsPageQuery,
  useGetWorkoutsSummaryQuery,
  useJoinChallengeMutation,
} from "../src/store/apiSlice";

const PAGE_SIZE = 12;

const QUICK_TEMPLATES = [
  { label: "Push strength", duration: "60", calories: "420", note: "Compound pressing focus", exercises: "Bench Press, Incline Dumbbell Press, Tricep Pushdown" },
  { label: "Pull hypertrophy", duration: "58", calories: "390", note: "Back width + thickness", exercises: "Lat Pulldown, Seated Row, Rear Delt Fly" },
  { label: "Leg power", duration: "72", calories: "520", note: "Heavy lower day", exercises: "Back Squat, Romanian Deadlift, Walking Lunges" },
  { label: "Conditioning", duration: "35", calories: "300", note: "Intervals and engine work", exercises: "Sled Push, Air Bike, Burpees" },
];

export default function Workouts() {
  const router = useRouter();
  const [offset, setOffset] = useState(0);
  const [workouts, setWorkouts] = useState<WorkoutEntry[]>([]);
  const { data: workoutsPage, isFetching, refetch } = useGetWorkoutsPageQuery({ offset, limit: PAGE_SIZE });
  const { data: summary, isFetching: isSummaryFetching } = useGetWorkoutsSummaryQuery();
  const [addWorkout, { isLoading }] = useAddWorkoutMutation();
  const [joinChallenge, { isLoading: isJoiningChallenge }] = useJoinChallengeMutation();

  const [name, setName] = useState("");
  const [duration, setDuration] = useState("");
  const [calories, setCalories] = useState("");
  const [note, setNote] = useState("");
  const [exerciseText, setExerciseText] = useState("");

  useEffect(() => {
    if (!workoutsPage) return;
    setWorkouts((prev) =>
      offset === 0
        ? workoutsPage.items
        : [...prev, ...workoutsPage.items.filter((item) => !prev.some((prevItem) => prevItem.workout_id === item.workout_id))]
    );
  }, [workoutsPage, offset]);

  const weeklyMax = useMemo(() => {
    const values = (summary?.weekly ?? []).map((item) => item.minutes);
    return values.length ? Math.max(...values, 1) : 1;
  }, [summary?.weekly]);

  const onApplyTemplate = (template: (typeof QUICK_TEMPLATES)[number]) => {
    setName(template.label);
    setDuration(template.duration);
    setCalories(template.calories);
    setNote(template.note);
    setExerciseText(template.exercises);
  };

  const onSubmit = async () => {
    if (!name.trim()) {
      Alert.alert("Workout name needed", "Give this session a clear name first.");
      return;
    }
    try {
      await addWorkout({
        name: name.trim(),
        duration_min: parseInt(duration || "0", 10) || 0,
        calories: parseInt(calories || "0", 10) || 0,
        note: note.trim(),
        exercises: exerciseText
          .split(",")
          .map((item) => item.trim())
          .filter(Boolean)
          .map((exercise) => ({ name: exercise })),
      }).unwrap();
      setName("");
      setDuration("");
      setCalories("");
      setNote("");
      setExerciseText("");
    } catch {
      Alert.alert("Could not log workout", "Please try again.");
    }
  };

  const refreshAll = () => {
    setOffset(0);
    refetch();
  };

  return (
    <SafeAreaView style={styles.container} edges={["top"]} testID="workouts-screen">
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()}>
          <Ionicons name="chevron-back" size={26} color={theme.text} />
        </TouchableOpacity>
        <Text style={styles.title}>WORKOUTS</Text>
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
          <Text style={styles.heroEyebrow}>Consistency engine</Text>
          <Text style={styles.heroTitle}>
            {summary?.totals.sessions ?? 0} sessions
          </Text>
          <Text style={styles.heroSub}>
            {summary?.totals.minutes ?? 0} total minutes tracked with a current streak of{" "}
            {summary?.totals.streak_days ?? 0} days.
          </Text>
        </View>

        <View style={styles.statGrid}>
          <SummaryTile label="Sessions" value={`${summary?.totals.sessions ?? 0}`} icon="barbell" color={theme.primary} />
          <SummaryTile label="Minutes" value={`${summary?.totals.minutes ?? 0}`} icon="time" color={theme.secondary} />
          <SummaryTile label="Calories" value={`${summary?.totals.calories ?? 0}`} icon="flash" color={theme.warning} />
          <SummaryTile label="Streak" value={`${summary?.totals.streak_days ?? 0}d`} icon="flame" color={theme.success} />
        </View>

        <View style={styles.card}>
          <Text style={styles.cardEyebrow}>Weekly volume</Text>
          <Text style={styles.cardTitle}>Minutes across the last 7 days</Text>
          <View style={styles.chartRow}>
            {(summary?.weekly ?? []).map((item) => (
              <View key={item.date} style={styles.chartCol}>
                <View
                  style={[
                    styles.chartBar,
                    { height: Math.max((item.minutes / weeklyMax) * 120, item.minutes > 0 ? 12 : 6) },
                  ]}
                />
                <Text style={styles.chartDay}>{item.date.slice(8)}</Text>
                <Text style={styles.chartMeta}>{item.sessions}</Text>
              </View>
            ))}
          </View>
        </View>

        {(summary?.active_challenges?.length ?? 0) > 0 && (
          <View style={styles.card}>
            <Text style={styles.cardEyebrow}>Challenge pressure</Text>
            <Text style={styles.cardTitle}>Active fitness challenges</Text>
            {summary?.active_challenges.map((challenge) => (
              <View key={challenge.challenge_id} style={styles.challengeRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.challengeTitle}>{challenge.title}</Text>
                  <Text style={styles.challengeSub}>
                    {challenge.progress_value}/{challenge.goal_value} complete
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
          <Text style={styles.cardEyebrow}>Quick templates</Text>
          <Text style={styles.cardTitle}>Start with a structured session</Text>
          <View style={styles.templateWrap}>
            {QUICK_TEMPLATES.map((template) => (
              <TouchableOpacity
                key={template.label}
                style={styles.templateChip}
                onPress={() => onApplyTemplate(template)}
              >
                <Text style={styles.templateChipText}>{template.label}</Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>

        <View style={styles.card}>
          <Text style={styles.cardEyebrow}>Log session</Text>
          <Text style={styles.cardTitle}>Capture the work while it’s fresh</Text>
          <TextInput
            value={name}
            onChangeText={setName}
            placeholder="Session name"
            placeholderTextColor={theme.textMuted}
            style={styles.input}
            testID="workout-name"
          />
          <View style={styles.inlineInputs}>
            <TextInput
              value={duration}
              onChangeText={setDuration}
              placeholder="Duration (min)"
              placeholderTextColor={theme.textMuted}
              keyboardType="numeric"
              style={[styles.input, styles.inlineInput]}
              testID="workout-duration"
            />
            <TextInput
              value={calories}
              onChangeText={setCalories}
              placeholder="Calories"
              placeholderTextColor={theme.textMuted}
              keyboardType="numeric"
              style={[styles.input, styles.inlineInput]}
              testID="workout-calories"
            />
          </View>
          <TextInput
            value={exerciseText}
            onChangeText={setExerciseText}
            placeholder="Exercises, comma separated"
            placeholderTextColor={theme.textMuted}
            style={styles.input}
          />
          <TextInput
            value={note}
            onChangeText={setNote}
            placeholder="How it felt, PR notes, intensity cues..."
            placeholderTextColor={theme.textMuted}
            multiline
            style={[styles.input, styles.noteInput]}
            testID="workout-note"
          />
          <TouchableOpacity style={styles.primaryBtn} onPress={onSubmit} disabled={isLoading} testID="workout-submit">
            <Text style={styles.primaryBtnText}>{isLoading ? "LOGGING..." : "LOG WORKOUT"}</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.infoRow}>
          <View style={[styles.card, styles.infoCard]}>
            <Text style={styles.cardEyebrow}>Top focus</Text>
            <Text style={styles.cardTitle}>What you train most</Text>
            <View style={styles.focusWrap}>
              {(summary?.top_focus ?? []).length === 0 ? (
                <Text style={styles.emptyText}>Your top focus areas will show up here.</Text>
              ) : (
                summary?.top_focus.map((item) => (
                  <View key={item.name} style={styles.focusChip}>
                    <Text style={styles.focusChipText}>{item.name}</Text>
                    <Text style={styles.focusChipCount}>{item.count}x</Text>
                  </View>
                ))
              )}
            </View>
          </View>

          <View style={[styles.card, styles.infoCard]}>
            <Text style={styles.cardEyebrow}>Personal bests</Text>
            <Text style={styles.cardTitle}>Heaviest recorded lifts</Text>
            {(summary?.personal_bests ?? []).length === 0 ? (
              <Text style={styles.emptyText}>Add weighted exercises to build PR tracking.</Text>
            ) : (
              summary?.personal_bests.map((item) => (
                <View key={item.name} style={styles.bestRow}>
                  <Text style={styles.bestName}>{item.name}</Text>
                  <Text style={styles.bestWeight}>{item.weight}kg</Text>
                </View>
              ))
            )}
          </View>
        </View>

        <View style={styles.card}>
          <Text style={styles.cardEyebrow}>History</Text>
          <Text style={styles.cardTitle}>Recent sessions</Text>
          {(workouts.length === 0 ? [] : workouts).map((workout) => (
            <View key={workout.workout_id} style={styles.historyRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.historyTitle}>{workout.name}</Text>
                <Text style={styles.historyMeta}>
                  {new Date(workout.created_at).toLocaleDateString()} | {workout.duration_min} min | {workout.calories} cal
                </Text>
                {!!workout.note && <Text style={styles.historyNote}>{workout.note}</Text>}
                {(workout.exercises ?? []).length > 0 && (
                  <Text style={styles.historyExercises}>
                    {(workout.exercises ?? []).map((exercise) => exercise.name).join(" | ")}
                  </Text>
                )}
              </View>
            </View>
          ))}
          {workouts.length === 0 && <Text style={styles.emptyText}>No workouts logged yet.</Text>}
          {workoutsPage?.has_more && (
            <TouchableOpacity style={styles.loadMoreBtn} onPress={() => setOffset(workoutsPage.next_offset)}>
              <Text style={styles.loadMoreBtnText}>LOAD MORE</Text>
            </TouchableOpacity>
          )}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

function SummaryTile({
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
    <View style={styles.summaryTile}>
      <View style={[styles.summaryIcon, { backgroundColor: `${color}18` }]}>
        <Ionicons name={icon} size={16} color={color} />
      </View>
      <Text style={styles.summaryLabel}>{label}</Text>
      <Text style={styles.summaryValue}>{value}</Text>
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
  heroEyebrow: { color: theme.textMuted, fontSize: 11, fontWeight: "800", letterSpacing: 2 },
  heroTitle: { color: theme.text, fontSize: 32, fontWeight: "900", marginTop: 8 },
  heroSub: { color: theme.textSecondary, marginTop: 8, lineHeight: 20 },
  statGrid: { flexDirection: "row", flexWrap: "wrap", gap: 10, marginTop: 14 },
  summaryTile: {
    width: "47%",
    backgroundColor: theme.bgElevated,
    borderRadius: 18,
    padding: 14,
    borderWidth: 1,
    borderColor: theme.border,
  },
  summaryIcon: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 10,
  },
  summaryLabel: { color: theme.textMuted, fontSize: 11, fontWeight: "800", letterSpacing: 1.4 },
  summaryValue: { color: theme.text, fontSize: 24, fontWeight: "900", marginTop: 6 },
  card: {
    backgroundColor: theme.bgElevated,
    borderRadius: 22,
    padding: 16,
    borderWidth: 1,
    borderColor: theme.border,
    marginTop: 14,
  },
  cardEyebrow: { color: theme.textMuted, fontSize: 11, fontWeight: "800", letterSpacing: 2 },
  cardTitle: { color: theme.text, fontSize: 20, fontWeight: "900", marginTop: 6, marginBottom: 12 },
  chartRow: { flexDirection: "row", alignItems: "flex-end", gap: 8, minHeight: 150 },
  chartCol: { flex: 1, alignItems: "center", justifyContent: "flex-end" },
  chartBar: { width: "92%", borderRadius: 10, backgroundColor: theme.secondary, minHeight: 6 },
  chartDay: { color: theme.textMuted, fontSize: 10, marginTop: 8 },
  chartMeta: { color: theme.textSecondary, fontSize: 10, marginTop: 2 },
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
  templateWrap: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  templateChip: {
    backgroundColor: theme.bgSurface,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: theme.border,
  },
  templateChipText: { color: theme.text, fontWeight: "800", fontSize: 12 },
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
  infoRow: { gap: 14 },
  infoCard: { marginTop: 14 },
  focusWrap: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  focusChip: {
    backgroundColor: theme.bgSurface,
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: theme.border,
  },
  focusChipText: { color: theme.text, fontWeight: "700" },
  focusChipCount: { color: theme.textMuted, fontSize: 11, marginTop: 4 },
  bestRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: theme.borderMuted,
  },
  bestName: { color: theme.text, fontWeight: "700" },
  bestWeight: { color: theme.warning, fontWeight: "900" },
  historyRow: {
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: theme.borderMuted,
  },
  historyTitle: { color: theme.text, fontWeight: "800" },
  historyMeta: { color: theme.textSecondary, fontSize: 12, marginTop: 4 },
  historyNote: { color: theme.text, marginTop: 6, lineHeight: 18 },
  historyExercises: { color: theme.textMuted, fontSize: 12, marginTop: 6, lineHeight: 18 },
  emptyText: { color: theme.textSecondary, lineHeight: 20 },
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
