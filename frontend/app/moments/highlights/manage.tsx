import React, { useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Image,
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
import { Post } from "../../../src/lib/api";
import { useAuth } from "../../../src/lib/auth";
import {
  useCreateMomentHighlightMutation,
  useDeleteMomentHighlightMutation,
  useGetMomentArchiveQuery,
  useGetMomentHighlightsQuery,
} from "../../../src/store/apiSlice";
import { theme } from "../../../src/theme";

function MomentThumb({ moment, selected, onPress }: { moment: Post; selected: boolean; onPress: () => void }) {
  return (
    <TouchableOpacity style={[styles.momentCard, selected && styles.momentCardSelected]} onPress={onPress}>
      <Image source={{ uri: moment.media_url }} style={styles.momentImage} />
      <View style={styles.momentOverlay}>
        <Text style={styles.momentCaption} numberOfLines={2}>
          {moment.caption || "Moment"}
        </Text>
      </View>
      {selected && (
        <View style={styles.selectedBadge}>
          <Ionicons name="checkmark" size={16} color="#fff" />
        </View>
      )}
    </TouchableOpacity>
  );
}

export default function ManageMomentHighlightsScreen() {
  const router = useRouter();
  const { user } = useAuth();
  const userId = user?.user_id ?? "";
  const { data: archive = [], isLoading } = useGetMomentArchiveQuery(undefined, { skip: !userId });
  const { data: highlights = [] } = useGetMomentHighlightsQuery(userId, { skip: !userId });
  const [createHighlight, { isLoading: isSaving }] = useCreateMomentHighlightMutation();
  const [deleteHighlight, { isLoading: isDeleting }] = useDeleteMomentHighlightMutation();
  const [title, setTitle] = useState("");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  const selectedMoments = useMemo(
    () => archive.filter((moment) => selectedIds.includes(moment.post_id)),
    [archive, selectedIds]
  );

  const toggleMoment = (postId: string) => {
    setSelectedIds((current) =>
      current.includes(postId) ? current.filter((id) => id !== postId) : [...current, postId]
    );
  };

  const handleCreate = async () => {
    const trimmed = title.trim();
    if (!trimmed) {
      Alert.alert("Title needed", "Give your highlight a short title.");
      return;
    }
    if (!selectedIds.length) {
      Alert.alert("Select moments", "Pick at least one archived moment for this highlight.");
      return;
    }
    try {
      await createHighlight({ title: trimmed, momentIds: selectedIds, userId }).unwrap();
      setTitle("");
      setSelectedIds([]);
      Alert.alert("Highlight created", "Your highlight is now pinned on your profile.");
    } catch (error: any) {
      Alert.alert("Couldn't create highlight", error?.data?.detail ?? "Please try again.");
    }
  };

  const handleDelete = (highlightId: string) => {
    Alert.alert("Delete highlight?", "This removes the highlight from your profile but keeps the archived moments.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: async () => {
          try {
            await deleteHighlight({ highlightId, userId }).unwrap();
          } catch (error: any) {
            Alert.alert("Couldn't delete", error?.data?.detail ?? "Please try again.");
          }
        },
      },
    ]);
  };

  return (
    <SafeAreaView style={styles.container} edges={["top"]}>
      <View style={styles.header}>
        <TouchableOpacity style={styles.iconButton} onPress={() => router.back()}>
          <Ionicons name="chevron-back" size={22} color={theme.text} />
        </TouchableOpacity>
        <Text style={styles.title}>Moment Highlights</Text>
        <View style={styles.iconButton} />
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.panel}>
          <Text style={styles.panelTitle}>Create a highlight</Text>
          <Text style={styles.panelHint}>
            Archived moments live here after 24 hours. Pick a few and pin them to your profile.
          </Text>
          <TextInput
            value={title}
            onChangeText={setTitle}
            placeholder="Highlight title"
            placeholderTextColor={theme.textSecondary}
            style={styles.input}
            maxLength={40}
          />
          {!!selectedMoments.length && (
            <Text style={styles.selectionText}>{selectedMoments.length} archived moment(s) selected</Text>
          )}
          <TouchableOpacity
            style={[styles.primaryButton, (!selectedIds.length || !title.trim() || isSaving) && styles.primaryButtonDisabled]}
            onPress={handleCreate}
            disabled={!selectedIds.length || !title.trim() || isSaving}
          >
            {isSaving ? (
              <ActivityIndicator color="#fff" />
            ) : (
              <>
                <Ionicons name="sparkles" size={16} color="#fff" />
                <Text style={styles.primaryButtonText}>Create highlight</Text>
              </>
            )}
          </TouchableOpacity>
        </View>

        <View style={styles.panel}>
          <Text style={styles.panelTitle}>Pinned highlights</Text>
          {highlights.length ? (
            <View style={styles.highlightList}>
              {highlights.map((highlight) => (
                <View key={highlight.highlight_id} style={styles.highlightRow}>
                  <View style={styles.highlightInfo}>
                    <View style={styles.highlightThumbWrap}>
                      {highlight.cover_moment ? (
                        <Image source={{ uri: highlight.cover_moment.media_url }} style={styles.highlightThumb} />
                      ) : (
                        <View style={[styles.highlightThumb, styles.highlightThumbEmpty]}>
                          <Ionicons name="sparkles-outline" size={16} color={theme.textSecondary} />
                        </View>
                      )}
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.highlightName}>{highlight.title}</Text>
                      <Text style={styles.highlightMeta}>{highlight.moments.length} moment(s)</Text>
                    </View>
                  </View>
                  <TouchableOpacity
                    style={styles.deleteButton}
                    onPress={() => handleDelete(highlight.highlight_id)}
                    disabled={isDeleting}
                  >
                    <Ionicons name="trash-outline" size={18} color={theme.primary} />
                  </TouchableOpacity>
                </View>
              ))}
            </View>
          ) : (
            <Text style={styles.emptyText}>No highlights yet. Create one from your archived moments below.</Text>
          )}
        </View>

        <View style={styles.panel}>
          <Text style={styles.panelTitle}>Archived moments</Text>
          <Text style={styles.panelHint}>Tap moments to add or remove them from the new highlight draft.</Text>
          {isLoading ? (
            <ActivityIndicator color={theme.primary} style={{ marginVertical: 28 }} />
          ) : archive.length ? (
            <View style={styles.archiveGrid}>
              {archive.map((moment) => (
                <MomentThumb
                  key={moment.post_id}
                  moment={moment}
                  selected={selectedIds.includes(moment.post_id)}
                  onPress={() => toggleMoment(moment.post_id)}
                />
              ))}
            </View>
          ) : (
            <Text style={styles.emptyText}>Moments start here, disappear after 24 hours, then land in your archive.</Text>
          )}
        </View>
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
    paddingHorizontal: 18,
    paddingBottom: 14,
  },
  iconButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
  },
  title: { color: theme.text, fontSize: 18, fontWeight: "900" },
  content: { paddingHorizontal: 18, paddingBottom: 36, gap: 16 },
  panel: {
    backgroundColor: theme.bgSurface,
    borderRadius: 22,
    padding: 16,
    borderWidth: 1,
    borderColor: theme.border,
    gap: 10,
  },
  panelTitle: { color: theme.text, fontSize: 16, fontWeight: "800" },
  panelHint: { color: theme.textSecondary, fontSize: 13, lineHeight: 19 },
  input: {
    backgroundColor: "#0C1018",
    borderRadius: 14,
    borderWidth: 1,
    borderColor: theme.border,
    color: theme.text,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 14,
    fontWeight: "700",
  },
  selectionText: { color: theme.primary, fontSize: 13, fontWeight: "700" },
  primaryButton: {
    minHeight: 48,
    borderRadius: 14,
    backgroundColor: theme.primary,
    alignItems: "center",
    justifyContent: "center",
    flexDirection: "row",
    gap: 8,
  },
  primaryButtonDisabled: { opacity: 0.5 },
  primaryButtonText: { color: "#fff", fontSize: 14, fontWeight: "900" },
  highlightList: { gap: 10 },
  highlightRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: "#0C1018",
    borderRadius: 16,
    padding: 12,
    borderWidth: 1,
    borderColor: theme.border,
  },
  highlightInfo: { flexDirection: "row", alignItems: "center", gap: 12, flex: 1 },
  highlightThumbWrap: {
    width: 54,
    height: 54,
    borderRadius: 27,
    padding: 2,
    backgroundColor: theme.primary,
  },
  highlightThumb: { width: "100%", height: "100%", borderRadius: 25 },
  highlightThumbEmpty: {
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: theme.bgSurface,
  },
  highlightName: { color: theme.text, fontSize: 14, fontWeight: "800" },
  highlightMeta: { color: theme.textSecondary, fontSize: 12, marginTop: 2 },
  deleteButton: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(255,78,78,0.08)",
  },
  archiveGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "space-between",
    rowGap: 12,
  },
  momentCard: {
    width: "48%",
    aspectRatio: 0.78,
    borderRadius: 18,
    overflow: "hidden",
    backgroundColor: "#0C1018",
    borderWidth: 1,
    borderColor: theme.border,
  },
  momentCardSelected: {
    borderColor: theme.primary,
    borderWidth: 2,
  },
  momentImage: { width: "100%", height: "100%" },
  momentOverlay: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: 12,
    paddingVertical: 10,
    backgroundColor: "rgba(0,0,0,0.38)",
  },
  momentCaption: { color: "#fff", fontSize: 13, fontWeight: "700" },
  selectedBadge: {
    position: "absolute",
    top: 10,
    right: 10,
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: theme.primary,
    alignItems: "center",
    justifyContent: "center",
  },
  emptyText: { color: theme.textSecondary, fontSize: 13, lineHeight: 19 },
});
