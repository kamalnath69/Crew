import * as ImagePicker from "expo-image-picker";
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
import { api, EMPTY_SOCIAL_LINKS } from "../src/lib/api";
import { COPYRIGHT_SAFE_PLATFORM_LABELS } from "../src/config/controlHub";
import { useAuth } from "../src/lib/auth";
import { uploadToCloudinary } from "../src/lib/cloudinary";
import { theme } from "../src/theme";
import { EditableMediaAsset, EditedMediaResult, MediaEditorModal } from "../src/components/MediaEditorModal";
import { MediaSourceSheet } from "../src/components/MediaSourceSheet";

export default function EditProfileScreen() {
  const router = useRouter();
  const { user, refresh } = useAuth();
  const [saving, setSaving] = useState(false);
  const [editorAsset, setEditorAsset] = useState<EditableMediaAsset | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [sourceSheetOpen, setSourceSheetOpen] = useState(false);
  const [form, setForm] = useState(() => ({
    name: user?.name ?? "",
    username: user?.username ?? "",
    bio: user?.bio ?? "",
    pronouns: user?.pronouns ?? "",
    location: user?.location ?? "",
    website: user?.website ?? "",
    goals: (user?.goals ?? []).join(", "),
    avatar: user?.avatar ?? "",
    social_links: user?.social_links ?? EMPTY_SOCIAL_LINKS,
    profile_visibility: {
      show_click_count: user?.profile_visibility?.show_click_count ?? true,
      show_crew_count: user?.profile_visibility?.show_crew_count ?? true,
      show_following_count: user?.profile_visibility?.show_following_count ?? true,
      show_wins_count: user?.profile_visibility?.show_wins_count ?? true,
      show_rating_count:
        user?.profile_visibility?.show_rating_count ?? user?.profile_visibility?.show_points_count ?? true,
      show_bio: user?.profile_visibility?.show_bio ?? true,
      show_goals: user?.profile_visibility?.show_goals ?? true,
      show_location: user?.profile_visibility?.show_location ?? true,
      show_website: user?.profile_visibility?.show_website ?? true,
      show_trainer_badge: user?.profile_visibility?.show_trainer_badge ?? true,
      show_highlights: user?.profile_visibility?.show_highlights ?? true,
    },
  }));

  const socialRows = useMemo(
    () => [
      { key: "instagram" as const, ...COPYRIGHT_SAFE_PLATFORM_LABELS.instagram },
      { key: "tiktok" as const, ...COPYRIGHT_SAFE_PLATFORM_LABELS.tiktok },
      { key: "youtube" as const, ...COPYRIGHT_SAFE_PLATFORM_LABELS.youtube },
      { key: "x" as const, ...COPYRIGHT_SAFE_PLATFORM_LABELS.x },
    ],
    []
  );

  if (!user) return null;

  const uploadEditedAvatar = async (edited: EditedMediaResult) => {
    setEditorOpen(false);
    setEditorAsset(null);
    setSaving(true);
    try {
      const uploaded = await uploadToCloudinary(
        {
          uri: edited.uri,
          name: edited.fileName ?? `avatar-${Date.now()}.jpg`,
          type: edited.mimeType ?? "image/jpeg",
        },
        "image",
        "avatars"
      );
      setForm((prev) => ({ ...prev, avatar: uploaded.secure_url }));
    } catch {
      Alert.alert("Upload failed", "We couldn't upload the new profile photo.");
    } finally {
      setSaving(false);
    }
  };

  const openAvatarEditor = (asset: ImagePicker.ImagePickerAsset) => {
    setEditorAsset({
      uri: asset.uri,
      mediaType: "image",
      fileName: asset.fileName,
      mimeType: asset.mimeType,
      aspectRatio: 1,
    });
    setEditorOpen(true);
  };

  const pickAvatar = async () => {
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      Alert.alert("Permission needed", "Allow photo access to change your profile photo.");
      return;
    }

    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: "images",
      allowsEditing: true,
      aspect: [1, 1],
      quality: 0.85,
    });

    if (result.canceled || !result.assets?.length) return;
    openAvatarEditor(result.assets[0]);
  };

  const captureAvatar = async () => {
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) {
      Alert.alert("Permission needed", "Allow camera access to capture your profile photo.");
      return;
    }
    const result = await ImagePicker.launchCameraAsync({
      mediaTypes: "images",
      allowsEditing: true,
      aspect: [1, 1],
      quality: 0.85,
    });
    if (result.canceled || !result.assets?.length) return;
    openAvatarEditor(result.assets[0]);
  };

  const save = async () => {
    setSaving(true);
    try {
      await api.put("/auth/profile", {
        name: form.name.trim(),
        username: form.username.trim(),
        bio: form.bio.trim(),
        pronouns: form.pronouns.trim(),
        location: form.location.trim(),
        website: form.website.trim(),
        avatar: form.avatar,
        goals: form.goals
          .split(",")
          .map((goal) => goal.trim())
          .filter(Boolean),
        profile_visibility: form.profile_visibility,
        social_links: {
          instagram: form.social_links.instagram.trim(),
          tiktok: form.social_links.tiktok.trim(),
          youtube: form.social_links.youtube.trim(),
          x: form.social_links.x.trim(),
        },
      });
      await refresh();
      router.back();
    } catch (error: any) {
      Alert.alert(error?.response?.data?.detail ?? "Could not save profile");
    } finally {
      setSaving(false);
    }
  };

  return (
    <SafeAreaView style={styles.container} edges={["top"]}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()}>
          <Ionicons name="close" size={26} color={theme.text} />
        </TouchableOpacity>
        <Text style={styles.title}>Edit Profile</Text>
        <TouchableOpacity onPress={save} disabled={saving}>
          <Text style={[styles.saveText, saving && { opacity: 0.6 }]}>SAVE</Text>
        </TouchableOpacity>
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.avatarWrap}>
          <Image source={{ uri: form.avatar || user.avatar }} style={styles.avatar} />
          <TouchableOpacity style={styles.avatarBtn} onPress={() => setSourceSheetOpen(true)} disabled={saving}>
            <Ionicons name="camera" size={16} color="#fff" />
            <Text style={styles.avatarBtnText}>Change Photo</Text>
          </TouchableOpacity>
        </View>

        <Field label="Name">
          <TextInput value={form.name} onChangeText={(name) => setForm((prev) => ({ ...prev, name }))} style={styles.input} placeholder="Display name" placeholderTextColor={theme.textMuted} />
        </Field>
        <Field label="Username">
          <TextInput value={form.username} onChangeText={(username) => setForm((prev) => ({ ...prev, username }))} autoCapitalize="none" style={styles.input} placeholder="Username" placeholderTextColor={theme.textMuted} />
        </Field>
        <Field label="Bio">
          <TextInput value={form.bio} onChangeText={(bio) => setForm((prev) => ({ ...prev, bio }))} style={[styles.input, styles.textArea]} multiline placeholder="Tell people about yourself" placeholderTextColor={theme.textMuted} />
        </Field>
        <View style={styles.row}>
          <Field label="Pronouns" style={{ flex: 1 }}>
            <TextInput value={form.pronouns} onChangeText={(pronouns) => setForm((prev) => ({ ...prev, pronouns }))} style={styles.input} placeholder="she/her" placeholderTextColor={theme.textMuted} />
          </Field>
          <Field label="Location" style={{ flex: 1 }}>
            <TextInput value={form.location} onChangeText={(location) => setForm((prev) => ({ ...prev, location }))} style={styles.input} placeholder="City, Country" placeholderTextColor={theme.textMuted} />
          </Field>
        </View>
        <Field label="Website">
          <TextInput value={form.website} onChangeText={(website) => setForm((prev) => ({ ...prev, website }))} autoCapitalize="none" style={styles.input} placeholder="https://your-link.com" placeholderTextColor={theme.textMuted} />
        </Field>
        <Field label="Goals">
          <TextInput value={form.goals} onChangeText={(goals) => setForm((prev) => ({ ...prev, goals }))} style={[styles.input, styles.textArea]} multiline placeholder="Comma-separated goals" placeholderTextColor={theme.textMuted} />
        </Field>

        <Text style={styles.sectionTitle}>Social Links</Text>
        {socialRows.map((row) => (
          <View key={row.key} style={styles.socialRow}>
            <View style={styles.socialLabel}>
              <Ionicons name={row.icon as any} size={18} color={theme.textSecondary} />
              <Text style={styles.socialLabelText}>{row.label}</Text>
            </View>
            <TextInput
              value={form.social_links[row.key]}
              onChangeText={(value) =>
                setForm((prev) => ({
                  ...prev,
                  social_links: { ...prev.social_links, [row.key]: value },
                }))
              }
              autoCapitalize="none"
              style={[styles.input, { flex: 1 }]}
              placeholder={row.placeholder}
              placeholderTextColor={theme.textMuted}
            />
          </View>
        ))}

        <Text style={styles.sectionTitle}>Profile Counts</Text>
        <View style={styles.visibilityStack}>
          <VisibilityRow
            label="Show click count"
            value={form.profile_visibility.show_click_count}
            onToggle={() =>
              setForm((prev) => ({
                ...prev,
                profile_visibility: { ...prev.profile_visibility, show_click_count: !prev.profile_visibility.show_click_count },
              }))
            }
          />
          <VisibilityRow
            label="Show crew count"
            value={form.profile_visibility.show_crew_count}
            onToggle={() =>
              setForm((prev) => ({
                ...prev,
                profile_visibility: { ...prev.profile_visibility, show_crew_count: !prev.profile_visibility.show_crew_count },
              }))
            }
          />
          <VisibilityRow
            label="Show following count"
            value={form.profile_visibility.show_following_count}
            onToggle={() =>
              setForm((prev) => ({
                ...prev,
                profile_visibility: { ...prev.profile_visibility, show_following_count: !prev.profile_visibility.show_following_count },
              }))
            }
          />
          <VisibilityRow
            label="Show wins count"
            value={form.profile_visibility.show_wins_count}
            onToggle={() =>
              setForm((prev) => ({
                ...prev,
                profile_visibility: { ...prev.profile_visibility, show_wins_count: !prev.profile_visibility.show_wins_count },
              }))
            }
          />
          <VisibilityRow
            label="Show rating count"
            value={form.profile_visibility.show_rating_count}
            onToggle={() =>
              setForm((prev) => ({
                ...prev,
                profile_visibility: { ...prev.profile_visibility, show_rating_count: !prev.profile_visibility.show_rating_count },
              }))
            }
          />
          <VisibilityRow
            label="Show bio"
            value={form.profile_visibility.show_bio}
            onToggle={() =>
              setForm((prev) => ({
                ...prev,
                profile_visibility: { ...prev.profile_visibility, show_bio: !prev.profile_visibility.show_bio },
              }))
            }
          />
          <VisibilityRow
            label="Show location"
            value={form.profile_visibility.show_location}
            onToggle={() =>
              setForm((prev) => ({
                ...prev,
                profile_visibility: { ...prev.profile_visibility, show_location: !prev.profile_visibility.show_location },
              }))
            }
          />
          <VisibilityRow
            label="Show website"
            value={form.profile_visibility.show_website}
            onToggle={() =>
              setForm((prev) => ({
                ...prev,
                profile_visibility: { ...prev.profile_visibility, show_website: !prev.profile_visibility.show_website },
              }))
            }
          />
          <VisibilityRow
            label="Show goals"
            value={form.profile_visibility.show_goals}
            onToggle={() =>
              setForm((prev) => ({
                ...prev,
                profile_visibility: { ...prev.profile_visibility, show_goals: !prev.profile_visibility.show_goals },
              }))
            }
          />
          <VisibilityRow
            label="Show trainer badge"
            value={form.profile_visibility.show_trainer_badge}
            onToggle={() =>
              setForm((prev) => ({
                ...prev,
                profile_visibility: { ...prev.profile_visibility, show_trainer_badge: !prev.profile_visibility.show_trainer_badge },
              }))
            }
          />
          <VisibilityRow
            label="Show highlights"
            value={form.profile_visibility.show_highlights}
            onToggle={() =>
              setForm((prev) => ({
                ...prev,
                profile_visibility: { ...prev.profile_visibility, show_highlights: !prev.profile_visibility.show_highlights },
              }))
            }
          />
        </View>
      </ScrollView>

      {saving && (
        <View style={styles.savingOverlay}>
          <ActivityIndicator color={theme.primary} />
        </View>
      )}
      <MediaEditorModal
        visible={editorOpen}
        asset={editorAsset}
        aspectRatio={1}
        onClose={() => {
          setEditorOpen(false);
          setEditorAsset(null);
        }}
        onApply={uploadEditedAvatar}
      />
      <MediaSourceSheet
        visible={sourceSheetOpen}
        title="Update profile photo"
        subtitle="Choose a photo from your device or capture a new one."
        onClose={() => setSourceSheetOpen(false)}
        options={[
          { key: "device-photo", label: "Choose from device", icon: "images-outline", onPress: pickAvatar },
          { key: "camera-photo", label: "Capture photo", icon: "camera-outline", onPress: captureAvatar },
        ]}
      />
    </SafeAreaView>
  );
}

function Field({
  label,
  children,
  style,
}: {
  label: string;
  children: React.ReactNode;
  style?: object;
}) {
  return (
    <View style={[styles.field, style]}>
      <Text style={styles.label}>{label}</Text>
      {children}
    </View>
  );
}

function VisibilityRow({
  label,
  value,
  onToggle,
}: {
  label: string;
  value: boolean;
  onToggle: () => void;
}) {
  return (
    <TouchableOpacity style={styles.visibilityRow} onPress={onToggle} activeOpacity={0.85}>
      <Text style={styles.visibilityLabel}>{label}</Text>
      <View style={[styles.visibilityPill, value ? styles.visibilityPillOn : styles.visibilityPillOff]}>
        <Text style={[styles.visibilityPillText, value ? styles.visibilityPillTextOn : styles.visibilityPillTextOff]}>
          {value ? "Shown" : "Hidden"}
        </Text>
      </View>
    </TouchableOpacity>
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
  saveText: { color: theme.primary, fontWeight: "900", letterSpacing: 1 },
  content: { padding: 16, gap: 16, paddingBottom: 40 },
  avatarWrap: { alignItems: "center", gap: 12 },
  avatar: { width: 96, height: 96, borderRadius: 48, borderWidth: 2, borderColor: theme.primary },
  avatarBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: theme.primary,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 999,
  },
  avatarBtnText: { color: "#fff", fontWeight: "800" },
  field: { gap: 8 },
  label: { color: theme.textMuted, fontSize: 11, fontWeight: "800", letterSpacing: 2 },
  input: {
    backgroundColor: theme.bgSurface,
    borderWidth: 1,
    borderColor: theme.border,
    color: theme.text,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  textArea: { minHeight: 96, textAlignVertical: "top" },
  row: { flexDirection: "row", gap: 12 },
  sectionTitle: { color: theme.text, fontWeight: "900", fontSize: 16, marginTop: 8 },
  visibilityStack: { gap: 10 },
  visibilityRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    backgroundColor: theme.bgElevated,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 13,
  },
  visibilityLabel: { color: theme.text, fontWeight: "800", flex: 1 },
  visibilityPill: { minWidth: 84, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 8, alignItems: "center" },
  visibilityPillOn: { backgroundColor: theme.success + "18", borderWidth: 1, borderColor: theme.success + "44" },
  visibilityPillOff: { backgroundColor: theme.bgSurface, borderWidth: 1, borderColor: theme.border },
  visibilityPillText: { fontWeight: "900", fontSize: 12 },
  visibilityPillTextOn: { color: theme.success },
  visibilityPillTextOff: { color: theme.textSecondary },
  socialRow: { gap: 8 },
  socialLabel: { flexDirection: "row", alignItems: "center", gap: 8 },
  socialLabelText: { color: theme.textSecondary, fontWeight: "700" },
  savingOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "rgba(0,0,0,0.25)",
    alignItems: "center",
    justifyContent: "center",
  },
});
