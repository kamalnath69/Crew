import React, { useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  ScrollView,
  Image,
  Alert,
  ActivityIndicator,
  Platform,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import * as ImagePicker from "expo-image-picker";
import { Video, ResizeMode } from "expo-av";
import { api } from "../../src/lib/api";
import { theme } from "../../src/theme";
import { uploadToCloudinary } from "../../src/lib/cloudinary";
import { EditableMediaAsset, EditedMediaResult, MediaEditorModal } from "../../src/components/MediaEditorModal";
import { MediaSourceSheet } from "../../src/components/MediaSourceSheet";

const DEMO = [
  "https://images.pexels.com/photos/17840/pexels-photo.jpg?auto=compress&cs=tinysrgb&w=900",
  "https://images.pexels.com/photos/4720796/pexels-photo-4720796.jpeg?auto=compress&cs=tinysrgb&w=900",
  "https://images.pexels.com/photos/841130/pexels-photo-841130.jpeg?auto=compress&cs=tinysrgb&w=900",
  "https://images.pexels.com/photos/1552252/pexels-photo-1552252.jpeg?auto=compress&cs=tinysrgb&w=900",
  "https://images.pexels.com/photos/3838389/pexels-photo-3838389.jpeg?auto=compress&cs=tinysrgb&w=900",
  "https://images.pexels.com/photos/2261485/pexels-photo-2261485.jpeg?auto=compress&cs=tinysrgb&w=900",
];

const TYPE_META = [
  { value: "post", label: "CLICK" },
  { value: "reel", label: "CLIP" },
  { value: "article", label: "ARTICLE" },
  { value: "story", label: "MOMENT" },
] as const;

export default function CreatePost() {
  const router = useRouter();
  const { type: initialType } = useLocalSearchParams<{ type?: "post" | "reel" | "article" | "story" }>();
  const [type, setType] = useState<"post" | "reel" | "article" | "story">(
    initialType && ["post", "reel", "article", "story"].includes(initialType) ? initialType : "post"
  );
  const [media, setMedia] = useState(DEMO[0]);
  const [mediaKind, setMediaKind] = useState<"image" | "video">(initialType === "reel" ? "video" : "image");
  const [mediaPreview, setMediaPreview] = useState<string | null>(DEMO[0]);
  const [editorAsset, setEditorAsset] = useState<EditableMediaAsset | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [sourceSheetOpen, setSourceSheetOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [caption, setCaption] = useState("");
  const [taggedUsers, setTaggedUsers] = useState("");
  const [commentsEnabled, setCommentsEnabled] = useState(true);
  const [hideReactionCounts, setHideReactionCounts] = useState(false);
  const [hideShareCount, setHideShareCount] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const uploadEditedAsset = async (edited: EditedMediaResult) => {
    setEditorOpen(false);
    setEditorAsset(null);
    setUploading(true);
    try {
      let file: any;
      if (Platform.OS === "web") {
        const r = await fetch(edited.uri);
        file = await r.blob();
      } else {
        file = {
          uri: edited.uri,
          name:
            edited.fileName ??
            `upload.${edited.mediaType === "video" ? "mp4" : "jpg"}`,
          type: edited.mimeType ?? (edited.mediaType === "video" ? "video/mp4" : "image/jpeg"),
        };
      }
      const resourceType = edited.mediaType;
      const folder = type === "story" ? "moments" : type === "article" ? "articles" : type === "reel" ? "clips" : "clicks";
      const up = await uploadToCloudinary(file, resourceType as any, folder);
      setMedia(up.secure_url);
      setMediaKind(edited.mediaType);
      setMediaPreview(edited.previewUri ?? up.secure_url);
    } catch (e: any) {
      const detail = e?.response?.data?.detail ?? e?.message ?? "Upload failed";
      Alert.alert("Upload failed", `${detail}\n\nTip: provide Cloudinary keys in backend/.env, or pick a demo image below.`);
    } finally {
      setUploading(false);
    }
  };

  const openEditorForAsset = (asset: ImagePicker.ImagePickerAsset) => {
    setEditorAsset({
      uri: asset.uri,
      mediaType: asset.mimeType?.startsWith("video") || type === "reel" ? "video" : "image",
      fileName: asset.fileName,
      mimeType: asset.mimeType,
      durationMs: asset.duration ? asset.duration * 1000 : undefined,
      aspectRatio: type === "story" ? 9 / 16 : type === "reel" ? 9 / 16 : 1,
    });
    setEditorOpen(true);
  };

  const pickAndUpload = async () => {
    try {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) {
        Alert.alert("Permission needed");
        return;
      }
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: type === "reel" ? "videos" : ["images", "videos"],
        allowsEditing: type !== "reel",
        aspect: type === "story" ? [9, 16] : [1, 1],
        quality: 0.8,
        videoMaxDuration: 30,
      });
      if (result.canceled) return;
      openEditorForAsset(result.assets[0]);
    } catch {}
  };

  const captureMedia = async (cameraKind: "photo" | "video") => {
    try {
      const permission = await ImagePicker.requestCameraPermissionsAsync();
      if (!permission.granted) {
        Alert.alert("Permission needed", "Allow camera access to capture media.");
        return;
      }
      const result = await ImagePicker.launchCameraAsync({
        mediaTypes: cameraKind === "video" ? "videos" : "images",
        allowsEditing: cameraKind === "photo",
        aspect: cameraKind === "photo" ? (type === "story" ? [9, 16] : [1, 1]) : undefined,
        quality: 0.8,
        videoMaxDuration: cameraKind === "video" ? 30 : undefined,
      });
      if (result.canceled || !result.assets?.length) return;
      openEditorForAsset(result.assets[0]);
    } catch {}
  };

  const submit = async () => {
    const requiresMedia = type !== "article";
    if (requiresMedia && !media.startsWith("http://") && !media.startsWith("https://")) {
      Alert.alert("Pick media first");
      return;
    }
    if (caption.trim().length > 2200) {
      Alert.alert("Caption too long", "Keep captions under 2200 characters.");
      return;
    }
    setSubmitting(true);
    try {
      await api.post("/posts", {
        media_url: requiresMedia ? media : media.trim(),
        caption: caption.trim(),
        title: title.trim(),
        body: body.trim(),
        type,
        comments_enabled: commentsEnabled,
        hide_reaction_counts: hideReactionCounts,
        hide_share_count: hideShareCount,
        tagged_usernames: taggedUsers
          .split(",")
          .map((username) => username.replace(/^@/, "").trim())
          .filter(Boolean),
      });
      router.back();
    } catch (error: any) {
      Alert.alert("Failed to publish", error?.response?.data?.detail ?? "Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <SafeAreaView style={styles.container} testID="create-post-screen">
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()}>
          <Ionicons name="close" size={26} color={theme.text} />
        </TouchableOpacity>
        <Text style={styles.title}>NEW ENTRY</Text>
        <TouchableOpacity onPress={submit} disabled={submitting} testID="post-submit">
          {submitting ? <ActivityIndicator color={theme.primary} /> : <Text style={styles.publishText}>PUBLISH</Text>}
        </TouchableOpacity>
      </View>

      <ScrollView contentContainerStyle={{ padding: 16 }}>
        <View style={styles.toggle}>
          {TYPE_META.map((entry) => (
            <TouchableOpacity
              key={entry.value}
              onPress={() => setType(entry.value)}
              style={[styles.toggleBtn, type === entry.value && styles.toggleActive]}
              testID={`type-${entry.value}`}
            >
              <Text style={[styles.toggleText, type === entry.value && { color: "#fff" }]}>{entry.label}</Text>
            </TouchableOpacity>
          ))}
        </View>

        {type !== "article" && (
          <>
            <View style={styles.editorHintCard}>
              <Text style={styles.editorHintTitle}>Quick editor</Text>
              <Text style={styles.editorHintText}>
                Image picks open with crop editing enabled. Use square framing for clicks and tall framing for moments.
                Video uploads stay capped for quick social posting.
              </Text>
            </View>
            <View style={{ position: "relative" }}>
              {mediaKind === "video" ? (
                <View style={[styles.preview, type === "story" && styles.storyPreview, styles.videoPreviewWrap]}>
                  {mediaPreview ? (
                    <Image source={{ uri: mediaPreview }} style={styles.videoPoster} />
                  ) : (
                    <Video source={{ uri: media }} style={styles.videoPoster} resizeMode={ResizeMode.COVER} isMuted />
                  )}
                  <View style={styles.videoPreviewBadge}>
                    <Ionicons name="play" size={22} color="#fff" />
                  </View>
                </View>
              ) : (
                <Image source={{ uri: mediaPreview ?? media }} style={[styles.preview, type === "story" && styles.storyPreview]} />
              )}
              {uploading && (
                <View style={styles.overlay}>
                  <ActivityIndicator color="#fff" size="large" />
                  <Text style={styles.overlayText}>Uploading...</Text>
                </View>
              )}
            </View>

            <TouchableOpacity
              style={styles.uploadBtn}
              onPress={() => setSourceSheetOpen(true)}
              disabled={uploading}
              testID="pick-media"
            >
              <Ionicons name="camera-outline" size={20} color="#fff" />
              <Text style={styles.uploadBtnText}>
                {type === "reel" ? "ADD CLIP" : type === "story" ? "ADD MOMENT MEDIA" : "ADD PHOTO OR VIDEO"}
              </Text>
            </TouchableOpacity>

            <Text style={styles.label}>OR PICK A DEMO VISUAL</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
              {DEMO.map((url) => (
                <TouchableOpacity
                  key={url}
                  onPress={() => {
                    setMedia(url);
                    setMediaPreview(url);
                    setMediaKind("image");
                  }}
                >
                  <Image source={{ uri: url }} style={[styles.thumb, media === url && { borderColor: theme.primary, borderWidth: 3 }]} />
                </TouchableOpacity>
              ))}
            </ScrollView>
          </>
        )}

        {type === "article" && (
          <>
            <Text style={styles.label}>ARTICLE TITLE</Text>
            <TextInput
              value={title}
              onChangeText={setTitle}
              placeholder="What are you writing about?"
              placeholderTextColor={theme.textMuted}
              style={styles.input}
            />
            <Text style={styles.label}>ARTICLE BODY</Text>
            <TextInput
              value={body}
              onChangeText={setBody}
              placeholder="Write the long-form piece here..."
              placeholderTextColor={theme.textMuted}
              style={[styles.input, styles.articleBodyInput]}
              multiline
            />
          </>
        )}

        <Text style={styles.label}>{type === "article" ? "SUMMARY / HOOK" : "CAPTION"}</Text>
        <TextInput
          value={caption}
          onChangeText={setCaption}
          placeholder={type === "story" ? "What's happening right now?" : "Share your grind... use #tags and @handles"}
          placeholderTextColor={theme.textMuted}
          style={[styles.input, { height: 100 }]}
          multiline
          testID="caption-input"
        />

        <Text style={styles.label}>TAG PROFILES</Text>
        <TextInput
          value={taggedUsers}
          onChangeText={setTaggedUsers}
          placeholder="@coach,@trainingpartner"
          placeholderTextColor={theme.textMuted}
          style={styles.input}
        />

        <Text style={styles.helpText}>
          Tip: mention people in captions or comments with `@username`, and add topics with `#hashtags`.
        </Text>
        <Text style={styles.label}>VISIBILITY CONTROLS</Text>
        <View style={styles.optionStack}>
          <ToggleRow label="Comments" value={commentsEnabled} onToggle={() => setCommentsEnabled((prev) => !prev)} onText="On" offText="Off" />
          <ToggleRow label="Reaction totals" value={!hideReactionCounts} onToggle={() => setHideReactionCounts((prev) => !prev)} onText="Visible" offText="Hidden" />
          <ToggleRow label="Share total" value={!hideShareCount} onToggle={() => setHideShareCount((prev) => !prev)} onText="Visible" offText="Hidden" />
        </View>
        <Text style={styles.countLabel}>{caption.trim().length}/2200</Text>
      </ScrollView>
      <MediaEditorModal
        visible={editorOpen}
        asset={editorAsset}
        aspectRatio={type === "story" ? 9 / 16 : type === "reel" ? 9 / 16 : 1}
        onClose={() => {
          setEditorOpen(false);
          setEditorAsset(null);
        }}
        onApply={uploadEditedAsset}
      />
      <MediaSourceSheet
        visible={sourceSheetOpen}
        title={type === "reel" ? "Add clip" : type === "story" ? "Add moment media" : "Add media"}
        subtitle="Choose from your device or capture something new."
        onClose={() => setSourceSheetOpen(false)}
        options={
          type === "reel"
            ? [
                { key: "device-video", label: "Choose video from device", icon: "images-outline", onPress: pickAndUpload },
                { key: "camera-video", label: "Capture video now", icon: "videocam-outline", onPress: () => captureMedia("video") },
              ]
            : [
                { key: "device", label: "Choose from device", icon: "images-outline", onPress: pickAndUpload },
                { key: "camera-photo", label: "Capture photo", icon: "camera-outline", onPress: () => captureMedia("photo") },
                { key: "camera-video", label: "Capture video", icon: "videocam-outline", onPress: () => captureMedia("video") },
              ]
        }
      />
    </SafeAreaView>
  );
}

function ToggleRow({
  label,
  value,
  onToggle,
  onText,
  offText,
}: {
  label: string;
  value: boolean;
  onToggle: () => void;
  onText: string;
  offText: string;
}) {
  return (
    <TouchableOpacity style={styles.optionRow} onPress={onToggle} activeOpacity={0.85}>
      <View style={{ flex: 1 }}>
        <Text style={styles.optionLabel}>{label}</Text>
        <Text style={styles.optionHint}>{value ? onText : offText}</Text>
      </View>
      <View style={[styles.optionPill, value ? styles.optionPillOn : styles.optionPillOff]}>
        <Text style={[styles.optionPillText, value ? styles.optionPillTextOn : styles.optionPillTextOff]}>
          {value ? onText : offText}
        </Text>
      </View>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.bg },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", padding: 16, borderBottomWidth: 1, borderBottomColor: theme.borderMuted },
  title: { color: theme.text, fontSize: 14, fontWeight: "900", letterSpacing: 2 },
  publishText: { color: theme.primary, fontWeight: "900" },
  toggle: {
    flexDirection: "row",
    flexWrap: "wrap",
    backgroundColor: theme.bgSurface,
    borderRadius: 18,
    padding: 4,
    alignSelf: "center",
    justifyContent: "center",
    marginBottom: 16,
  },
  toggleBtn: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 14 },
  toggleActive: { backgroundColor: theme.primary },
  toggleText: { color: theme.textSecondary, fontWeight: "900", letterSpacing: 1.2, fontSize: 12 },
  editorHintCard: {
    backgroundColor: theme.bgElevated,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: theme.border,
    padding: 14,
    marginBottom: 14,
  },
  editorHintTitle: { color: theme.text, fontWeight: "900", fontSize: 13, letterSpacing: 1 },
  editorHintText: { color: theme.textSecondary, marginTop: 6, lineHeight: 18, fontSize: 12 },
  preview: { width: "100%", aspectRatio: 1, borderRadius: 16, backgroundColor: theme.bgSurface },
  storyPreview: { aspectRatio: 9 / 16 },
  videoPreviewWrap: { overflow: "hidden", justifyContent: "center", alignItems: "center" },
  videoPoster: { width: "100%", height: "100%" },
  videoPreviewBadge: {
    position: "absolute",
    width: 54,
    height: 54,
    borderRadius: 27,
    backgroundColor: "rgba(0,0,0,0.45)",
    alignItems: "center",
    justifyContent: "center",
  },
  overlay: { ...StyleSheet.absoluteFillObject, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(0,0,0,0.6)", borderRadius: 16 },
  overlayText: { color: "#fff", marginTop: 10 },
  uploadBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, backgroundColor: theme.primary, paddingVertical: 12, borderRadius: 999, marginTop: 14 },
  uploadBtnText: { color: "#fff", fontWeight: "900", fontSize: 12, letterSpacing: 1.5 },
  label: { color: theme.textMuted, fontSize: 11, fontWeight: "800", letterSpacing: 2, marginTop: 14, marginBottom: 8 },
  helpText: { color: theme.textSecondary, fontSize: 12, marginTop: 10, lineHeight: 18 },
  optionStack: { gap: 10, marginTop: 2, marginBottom: 8 },
  optionRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 14,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: theme.border,
    backgroundColor: theme.bgElevated,
  },
  optionLabel: { color: theme.text, fontWeight: "800", fontSize: 14 },
  optionHint: { color: theme.textSecondary, fontSize: 12, marginTop: 4 },
  optionPill: { minWidth: 86, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 999, alignItems: "center" },
  optionPillOn: { backgroundColor: theme.primary + "18", borderWidth: 1, borderColor: theme.primary + "44" },
  optionPillOff: { backgroundColor: theme.bgSurface, borderWidth: 1, borderColor: theme.border },
  optionPillText: { fontWeight: "900", fontSize: 12, letterSpacing: 0.6 },
  optionPillTextOn: { color: theme.primary },
  optionPillTextOff: { color: theme.textSecondary },
  countLabel: { color: theme.textMuted, fontSize: 11, textAlign: "right", marginTop: 6 },
  thumb: { width: 80, height: 80, borderRadius: 10 },
  input: { backgroundColor: theme.bgSurface, borderRadius: 12, padding: 12, color: theme.text, borderWidth: 1, borderColor: theme.border },
  articleBodyInput: { minHeight: 180, textAlignVertical: "top" },
});
