import React, { useState } from "react";
import {
  Alert,
  FlatList,
  Image,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { theme } from "../theme";
import type { SharedContentRef } from "../lib/api";
import { useGetChatsQuery, useSendMessageMutation } from "../store/apiSlice";

type Props = {
  visible: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  imageUrl?: string | null;
  shared: SharedContentRef;
};

export function ShareToChatSheet({ visible, onClose, title, subtitle, imageUrl, shared }: Props) {
  const { data: chats = [] } = useGetChatsQuery();
  const [note, setNote] = useState("");
  const [sendMessage, { isLoading }] = useSendMessageMutation();

  const handleSend = async (chatId: string) => {
    try {
      await sendMessage({
        chatId,
        text: note.trim(),
        shared,
        shared_preview: {
          kind: shared.kind,
          id: shared.id,
          title,
          subtitle,
          image_url: imageUrl,
        },
      }).unwrap();
      setNote("");
      onClose();
    } catch {
      Alert.alert("Couldn't share", "Try again when your connection is stable.");
    }
  };

  return (
    <Modal animationType="slide" transparent visible={visible} onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose}>
        <Pressable style={styles.card}>
          <View style={styles.preview}>
            {!!imageUrl && <Image source={{ uri: imageUrl }} style={styles.previewImage} />}
            <View style={{ flex: 1 }}>
              <Text style={styles.previewLabel}>Share inside chat</Text>
              <Text style={styles.previewTitle} numberOfLines={1}>
                {title}
              </Text>
              {!!subtitle && (
                <Text style={styles.previewSubtitle} numberOfLines={2}>
                  {subtitle}
                </Text>
              )}
            </View>
          </View>

          <View style={styles.inputWrap}>
            <Ionicons name="create-outline" size={18} color={theme.textSecondary} />
            <TextInput
              value={note}
              onChangeText={setNote}
              placeholder="Add a note"
              placeholderTextColor={theme.textMuted}
              style={styles.input}
            />
          </View>

          <FlatList
            data={chats}
            keyExtractor={(item) => item.chat_id}
            renderItem={({ item }) => (
              <TouchableOpacity style={styles.row} onPress={() => handleSend(item.chat_id)} disabled={isLoading}>
                <Image source={{ uri: item.display_avatar }} style={styles.avatar} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.name}>{item.display_name}</Text>
                  <Text style={styles.meta} numberOfLines={1}>
                    {item.last_message ?? (item.type === "group" ? "Group chat" : "Direct message")}
                  </Text>
                </View>
                <Ionicons name="paper-plane" size={18} color={theme.primary} />
              </TouchableOpacity>
            )}
            ListEmptyComponent={<Text style={styles.empty}>No chats yet. Start a chat first.</Text>}
          />
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.55)",
    justifyContent: "flex-end",
  },
  card: {
    backgroundColor: theme.bgElevated,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 16,
    maxHeight: "75%",
    borderTopWidth: 1,
    borderColor: theme.border,
  },
  preview: {
    flexDirection: "row",
    gap: 12,
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: theme.borderMuted,
  },
  previewImage: { width: 64, height: 64, borderRadius: 14, backgroundColor: theme.bgSurface },
  previewLabel: { color: theme.textMuted, fontSize: 11, fontWeight: "800", letterSpacing: 1.5, textTransform: "uppercase" },
  previewTitle: { color: theme.text, fontSize: 16, fontWeight: "800", marginTop: 4 },
  previewSubtitle: { color: theme.textSecondary, fontSize: 13, marginTop: 4, lineHeight: 18 },
  inputWrap: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: theme.bgSurface,
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginVertical: 14,
    borderWidth: 1,
    borderColor: theme.border,
  },
  input: { flex: 1, color: theme.text, fontSize: 14 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: theme.borderMuted,
  },
  avatar: { width: 48, height: 48, borderRadius: 24, backgroundColor: theme.bgSurface },
  name: { color: theme.text, fontSize: 15, fontWeight: "700" },
  meta: { color: theme.textSecondary, fontSize: 12, marginTop: 2 },
  empty: { color: theme.textSecondary, textAlign: "center", paddingVertical: 24 },
});
