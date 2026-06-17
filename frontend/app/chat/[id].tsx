import * as DocumentPicker from "expo-document-picker";
import * as ImagePicker from "expo-image-picker";
import { Audio, AVPlaybackStatus, ResizeMode, Video } from "expo-av";
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Image,
  LayoutChangeEvent,
  KeyboardAvoidingView,
  Linking,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { theme } from "../../src/theme";
import { useAuth } from "../../src/lib/auth";
import { useCallManager } from "../../src/lib/callManager";
import { BASE_URL, Chat, ChatMessage, MessageAttachment, User, api } from "../../src/lib/api";
import { uploadToCloudinary } from "../../src/lib/cloudinary";
import { EditableMediaAsset, EditedMediaResult, MediaEditorModal } from "../../src/components/MediaEditorModal";
import { MediaSourceSheet } from "../../src/components/MediaSourceSheet";
import { mergeCachedMessagesPage } from "../../src/lib/chatCache";
import { applyDmDecryption, buildEncryptedDmPayload, ensurePublishedChatKey } from "../../src/lib/chatE2EE";
import { useChatSocket } from "../../src/lib/chatSocket";
import { getChatTheme } from "../../src/lib/chatThemes";
import {
  useConsumeViewOnceMessageMutation,
  useDeleteMessageMutation,
  useEndChatCallMutation,
  useForwardMessageMutation,
  useGetActiveChatCallQuery,
  useGetChatMessagesQuery,
  useGetChatQuery,
  useGetChatsQuery,
  useRespondChatCallMutation,
  useSendMessageMutation,
  useStartChatCallMutation,
} from "../../src/store/apiSlice";

const QUICK_EMOJIS = ["\u{1F525}", "\u{1F4AA}", "\u{1F602}", "\u{2764}\u{FE0F}", "\u{1F44F}", "\u{1F62E}", "\u{1F60E}", "\u{1F64F}"];

type ComposerAttachment = MessageAttachment & { localUri?: string };
type MediaViewerState = {
  messageId: string;
  attachmentIndex: number;
  attachment: MessageAttachment;
  senderId: string;
};
type GroupedAttachmentItem = {
  message: ChatMessage;
  attachment: MessageAttachment;
  attachmentIndex: number;
};
type ChatRow =
  | { type: "message"; id: string; message: ChatMessage }
  | {
      type: "media-group";
      id: string;
      senderId: string;
      items: GroupedAttachmentItem[];
      messages: ChatMessage[];
      createdAt: string;
    }
  | {
      type: "file-group";
      id: string;
      senderId: string;
      items: GroupedAttachmentItem[];
      messages: ChatMessage[];
      createdAt: string;
    };

const HISTORY_GROUP_DELAY_MS = 90 * 1000;
const HISTORY_GROUP_MAX_GAP_MS = 10 * 60 * 1000;
const MEDIA_ATTACHMENT_KINDS = new Set<MessageAttachment["kind"]>(["image", "video"]);

function getHistoryGroupKind(message: ChatMessage): "media-group" | "file-group" | null {
  if (
    message.is_deleted ||
    !!message.text?.trim() ||
    !!message.reply_to_message ||
    !!message.shared_preview ||
    !!message.forwarded_from_message_id ||
    !message.attachments.length
  ) {
    return null;
  }
  if (message.attachments.every((attachment) => MEDIA_ATTACHMENT_KINDS.has(attachment.kind))) {
    return "media-group";
  }
  if (message.attachments.every((attachment) => attachment.kind === "file")) {
    return "file-group";
  }
  return null;
}

function buildChatRows(messages: ChatMessage[]) {
  const rows: ChatRow[] = [];
  const now = Date.now();
  let pending:
    | {
        type: "media-group" | "file-group";
        senderId: string;
        items: GroupedAttachmentItem[];
        messages: ChatMessage[];
      }
    | null = null;

  const flushPending = () => {
    if (!pending) return;
    if (pending.items.length >= 2) {
      rows.push({
        type: pending.type,
        id: `${pending.type}-${pending.messages[0]?.message_id ?? Math.random()}`,
        senderId: pending.senderId,
        items: pending.items,
        messages: pending.messages,
        createdAt: pending.messages[pending.messages.length - 1]?.created_at ?? new Date().toISOString(),
      });
    } else {
      pending.messages.forEach((message) => {
        rows.push({ type: "message", id: message.message_id, message });
      });
    }
    pending = null;
  };

  messages.forEach((message) => {
    const groupKind =
      now - new Date(message.created_at).getTime() >= HISTORY_GROUP_DELAY_MS ? getHistoryGroupKind(message) : null;

    if (!groupKind) {
      flushPending();
      rows.push({ type: "message", id: message.message_id, message });
      return;
    }

    const canAppend =
      !!pending &&
      pending.type === groupKind &&
      pending.senderId === message.sender_id &&
      new Date(message.created_at).getTime() -
        new Date(pending.messages[pending.messages.length - 1]?.created_at ?? message.created_at).getTime() <=
        HISTORY_GROUP_MAX_GAP_MS;

    if (!canAppend) {
      flushPending();
      pending = {
        type: groupKind,
        senderId: message.sender_id,
        items: [],
        messages: [],
      };
    }

    const currentGroup = pending;
    if (!currentGroup) {
      rows.push({ type: "message", id: message.message_id, message });
      return;
    }
    currentGroup.messages.push(message);
    message.attachments.forEach((attachment, attachmentIndex) => {
      currentGroup.items.push({ message, attachment, attachmentIndex });
    });
  });

  flushPending();
  return rows;
}

function buildCallRoute(callId: string, chatId: string, mode: "voice" | "video", title: string) {
  return {
    pathname: "/chat/call/[callId]" as const,
    params: {
      callId,
      chatId,
      mode,
      title,
    },
  };
}

function activeMentionQuery(text: string) {
  const match = text.match(/(?:^|\s)@([a-zA-Z0-9._-]*)$/);
  return match ? match[1] ?? "" : null;
}

function injectMention(text: string, username: string) {
  return text.replace(/(?:^|\s)@([a-zA-Z0-9._-]*)$/, (full) => `${full.startsWith(" ") ? " " : ""}@${username} `);
}

export default function ChatRoom() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { user } = useAuth();
  const { ensureCall } = useCallManager();
  const chatId = id ?? "";
  const insets = useSafeAreaInsets();
  const listRef = useRef<FlatList<ChatRow>>(null);
  const messagesRef = useRef<ChatMessage[]>([]);
  const highlightTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [text, setText] = useState("");
  const [replyingTo, setReplyingTo] = useState<ChatMessage | null>(null);
  const [attachments, setAttachments] = useState<ComposerAttachment[]>([]);
  const [selectedMessage, setSelectedMessage] = useState<ChatMessage | null>(null);
  const [forwardOpen, setForwardOpen] = useState(false);
  const [forwardNote, setForwardNote] = useState("");
  const [uploading, setUploading] = useState(false);
  const [typingUsers, setTypingUsers] = useState<string[]>([]);
  const [onlineUserIds, setOnlineUserIds] = useState<string[]>([]);
  const [olderMessages, setOlderMessages] = useState<ChatMessage[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [nextBefore, setNextBefore] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [recording, setRecording] = useState<Audio.Recording | null>(null);
  const [recordingMs, setRecordingMs] = useState(0);
  const [recordingPaused, setRecordingPaused] = useState(false);
  const [mediaViewer, setMediaViewer] = useState<MediaViewerState | null>(null);
  const [messageInfoOpen, setMessageInfoOpen] = useState(false);
  const [highlightedMessageId, setHighlightedMessageId] = useState<string | null>(null);
  const [editorAsset, setEditorAsset] = useState<EditableMediaAsset | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editorAttachmentKind, setEditorAttachmentKind] = useState<"image" | "video" | null>(null);
  const [sourceSheetOpen, setSourceSheetOpen] = useState(false);
  const [sourceSheetKind, setSourceSheetKind] = useState<"image" | "video" | null>(null);
  const [dmKeyPairReady, setDmKeyPairReady] = useState<Awaited<ReturnType<typeof ensurePublishedChatKey>>>(null);

  const { data: chat } = useGetChatQuery(chatId, { skip: !chatId });
  const { data: activeCall } = useGetActiveChatCallQuery(chatId, {
    skip: !chatId,
    refetchOnFocus: true,
    refetchOnReconnect: true,
  });
  const { data: messagePage, isLoading } = useGetChatMessagesQuery(chatId, { skip: !chatId });
  const { data: chats = [] } = useGetChatsQuery();
  const [sendMessage] = useSendMessageMutation();
  const [consumeViewOnceMessage] = useConsumeViewOnceMessageMutation();
  const [forwardMessage, { isLoading: forwarding }] = useForwardMessageMutation();
  const [deleteMessage] = useDeleteMessageMutation();
  const [startChatCall, { isLoading: isStartingCall }] = useStartChatCallMutation();
  const [respondChatCall, { isLoading: isRespondingCall }] = useRespondChatCallMutation();
  const [endChatCall, { isLoading: isEndingCall }] = useEndChatCallMutation();

  const mentionQuery = activeMentionQuery(text);
  const mentionSuggestions = useMemo(() => {
    if (!chat || mentionQuery === null) return [];
    const normalized = mentionQuery.trim().toLowerCase();
    return chat.participants_data
      .filter((participant) => participant.user_id !== user?.user_id)
      .filter((participant) => {
        if (!normalized) return true;
        return (
          participant.username.toLowerCase().includes(normalized) ||
          participant.name.toLowerCase().includes(normalized)
        );
      })
      .slice(0, 5);
  }, [chat, mentionQuery, user?.user_id]);

  const mentionedUserIds = useMemo(() => {
    if (!chat) return [];
    const usernames = Array.from(text.matchAll(/@([a-zA-Z0-9._-]+)/g)).map((match) => match[1]?.toLowerCase());
    return chat.participants_data
      .filter((participant) => usernames.includes(participant.username.toLowerCase()))
      .map((participant) => participant.user_id);
  }, [chat, text]);

  const socketHandlers = useMemo(
    () => ({
      onTyping: (userId: string, isTyping: boolean) => {
        if (!user || userId === user.user_id) return;
        setTypingUsers((prev) =>
          isTyping ? Array.from(new Set([...prev, userId])) : prev.filter((existingId) => existingId !== userId)
        );
      },
      onPresence: (userIds: string[]) => setOnlineUserIds(userIds),
    }),
    [user]
  );

  const { sendRead, queueTypingHeartbeat } = useChatSocket(chatId, socketHandlers, user?.user_id);

  useEffect(() => {
    ensurePublishedChatKey(user)
      .then((pair) => setDmKeyPairReady(pair))
      .catch(() => setDmKeyPairReady(null));
  }, [user]);

  useEffect(() => {
    setOlderMessages([]);
    setHasMore(Boolean(messagePage?.has_more));
    setNextBefore(messagePage?.next_before ?? null);
  }, [chatId, messagePage?.next_before, messagePage?.has_more]);

  const rawMessages = useMemo(() => {
    const map = new Map<string, ChatMessage>();
    [...olderMessages, ...(messagePage?.items ?? [])].forEach((message) => {
      map.set(message.message_id, message);
    });
    return [...map.values()].sort(
        (left, right) => new Date(left.created_at).getTime() - new Date(right.created_at).getTime()
    );
  }, [olderMessages, messagePage?.items]);

  const messages = useMemo(
    () => (chat?.type === "dm" ? applyDmDecryption(rawMessages, user?.user_id, dmKeyPairReady) : rawMessages),
    [chat?.type, rawMessages, user?.user_id, dmKeyPairReady]
  );

  const chatRows = useMemo(() => buildChatRows(messages), [messages]);
  const messageRowIndexById = useMemo(() => {
    const indexById = new Map<string, number>();
    chatRows.forEach((row, index) => {
      if (row.type === "message") {
        indexById.set(row.message.message_id, index);
        return;
      }
      row.messages.forEach((message) => indexById.set(message.message_id, index));
    });
    return indexById;
  }, [chatRows]);

  const unreadIds = useMemo(
    () =>
      messages
        .filter((message) => user && message.sender_id !== user.user_id && !message.read_by.includes(user.user_id))
        .map((message) => message.message_id),
    [messages, user]
  );

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  useEffect(() => {
    if (!messages.length) return;
    const timer = setTimeout(() => listRef.current?.scrollToEnd({ animated: false }), 40);
    return () => clearTimeout(timer);
  }, [messagePage?.items.length, messages.length]);

  useEffect(() => {
    return () => {
      if (highlightTimeoutRef.current) {
        clearTimeout(highlightTimeoutRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!unreadIds.length) return;
    sendRead(unreadIds);
  }, [sendRead, unreadIds]);

  useEffect(() => {
    if (!recording) return undefined;
    const interval = setInterval(async () => {
      const status = await recording.getStatusAsync();
      setRecordingMs(status.durationMillis ?? 0);
    }, 250);
    return () => clearInterval(interval);
  }, [recording]);

  const resetRecordingMode = async () => {
    try {
      await Audio.setAudioModeAsync({
        allowsRecordingIOS: false,
        playsInSilentModeIOS: true,
      });
    } catch {}
  };

  const visibleChats = useMemo(() => chats.filter((candidate) => candidate.chat_id !== chatId), [chats, chatId]);

  const loadOlder = async () => {
    if (!chatId || !nextBefore || loadingMore || !hasMore) return;
    setLoadingMore(true);
    try {
      const { data } = await api.get(`/chats/${chatId}/messages`, {
        params: { before: nextBefore, limit: 40 },
      });
      const items = (data?.items ?? []) as ChatMessage[];
      setOlderMessages((prev) => {
        const map = new Map<string, ChatMessage>();
        [...prev, ...items].forEach((message) => map.set(message.message_id, message));
        const merged = [...map.values()].sort(
          (left, right) => new Date(left.created_at).getTime() - new Date(right.created_at).getTime()
        );
        void mergeCachedMessagesPage(chatId, [...merged, ...(messagePage?.items ?? [])], user?.user_id);
        return merged;
      });
      setHasMore(Boolean(data?.has_more));
      setNextBefore(data?.next_before ?? null);
    } catch {
      Alert.alert("Couldn't load older messages");
    } finally {
      setLoadingMore(false);
    }
  };

  const send = async () => {
    if (!text.trim() && attachments.length === 0 && !recording) return;
    const draftText = text;
    const draftAttachments = attachments;
    const draftReply = replyingTo;
    const draftMentionedUserIds = mentionedUserIds;
    const hadRecording = !!recording;
    setText("");
    setAttachments([]);
    setReplyingTo(null);

    try {
      let outgoingAttachments = draftAttachments;
      if (recording) {
        setUploading(true);
        const voiceAttachment = await finalizeVoiceRecording();
        if (voiceAttachment) {
          outgoingAttachments = [...draftAttachments, voiceAttachment];
        }
      }
      const encryptedDmPayload =
        chat?.type === "dm" && draftText.trim()
          ? await buildEncryptedDmPayload({
              user: user!,
              chat,
              text: draftText.trim(),
            })
          : null;
      await sendMessage({
        chatId,
        text: draftText.trim(),
        attachments: outgoingAttachments,
        mentioned_user_ids: draftMentionedUserIds,
        reply_to_message_id: draftReply?.message_id ?? null,
        reply_to_message: draftReply
          ? {
              message_id: draftReply.message_id,
              sender_id: draftReply.sender_id,
              sender_name: draftReply.sender?.name ?? draftReply.reply_to_message?.sender_name ?? "Unknown",
              text: draftReply.is_deleted ? "This message was deleted." : draftReply.text,
              attachments: draftReply.is_deleted ? [] : draftReply.attachments,
              created_at: draftReply.created_at ?? null,
            }
          : null,
        e2ee_enabled: Boolean(encryptedDmPayload),
        e2ee_payload: encryptedDmPayload,
      }).unwrap();
      setTimeout(() => listRef.current?.scrollToEnd({ animated: true }), 50);
    } catch {
      const didActuallySend = messagesRef.current.some((message) => {
        if (!user || message.sender_id !== user.user_id) return false;
        if ((message.reply_to_message_id ?? null) !== (draftReply?.message_id ?? null)) return false;
        if ((message.text ?? "") !== draftText.trim()) return false;
        if ((message.attachments?.length ?? 0) !== (draftAttachments.length + (hadRecording ? 1 : 0))) return false;
        return Date.now() - new Date(message.created_at).getTime() < 15000;
      });
      if (!didActuallySend) {
        setText(draftText);
        setAttachments(draftAttachments);
        setReplyingTo(draftReply);
        Alert.alert("Failed to send message");
      }
    } finally {
      setUploading(false);
    }
  };

  const jumpToMessage = (messageId: string | null | undefined) => {
    if (!messageId) return;
    const targetIndex = messageRowIndexById.get(messageId);
    if (targetIndex === undefined) {
      Alert.alert("Message not loaded", hasMore ? "Load older messages to jump to that reply." : "That message is no longer available here.");
      return;
    }
    listRef.current?.scrollToIndex({ index: targetIndex, animated: true, viewPosition: 0.35 });
    setHighlightedMessageId(messageId);
    if (highlightTimeoutRef.current) {
      clearTimeout(highlightTimeoutRef.current);
    }
    highlightTimeoutRef.current = setTimeout(() => setHighlightedMessageId(null), 1800);
  };

  const addEmoji = (emoji: string) => setText((prev) => `${prev}${emoji}`);

  const pickMention = (participant: User) => {
    setText((prev) => injectMention(prev, participant.username));
  };

  const commitEditedAttachment = async (edited: EditedMediaResult) => {
    const kind = editorAttachmentKind ?? edited.mediaType;
    setEditorOpen(false);
    setEditorAsset(null);
    setEditorAttachmentKind(null);
    setUploading(true);
    try {
      const uploaded = await uploadToCloudinary(
        {
          uri: edited.uri,
          name:
            edited.fileName ??
            `${kind}-${Date.now()}.${kind === "image" ? "jpg" : "mp4"}`,
          type: edited.mimeType ?? (kind === "image" ? "image/jpeg" : "video/mp4"),
        },
        kind,
        "chat-media"
      );
      let remoteThumbnailUrl: string | undefined = kind === "image" ? uploaded.secure_url : undefined;
      if (kind === "video" && edited.previewUri && edited.previewUri !== edited.uri) {
        try {
          const previewUpload = await uploadToCloudinary(
            {
              uri: edited.previewUri,
              name: `thumb-${Date.now()}.jpg`,
              type: "image/jpeg",
            },
            "image",
            "chat-thumbs"
          );
          remoteThumbnailUrl = previewUpload.secure_url;
        } catch {}
      }
      setAttachments((prev) => [
        ...prev,
        {
          kind,
          url: uploaded.secure_url,
          name: edited.fileName ?? uploaded.public_id,
          mime_type: edited.mimeType ?? undefined,
          thumbnail_url: remoteThumbnailUrl,
          public_id: uploaded.public_id,
          resource_type: uploaded.resource_type,
          localUri: edited.uri,
        },
      ]);
    } catch {
      Alert.alert("Upload failed", `Couldn't upload the ${kind}.`);
    } finally {
      setUploading(false);
    }
  };

  const openEditorForMediaAsset = (kind: "image" | "video", asset: ImagePicker.ImagePickerAsset) => {
    setEditorAttachmentKind(kind);
    setEditorAsset({
      uri: asset.uri,
      mediaType: kind,
      fileName: asset.fileName,
      mimeType: asset.mimeType,
      durationMs: asset.duration ? asset.duration * 1000 : undefined,
      aspectRatio: kind === "video" ? 9 / 16 : 4 / 5,
    });
    setEditorOpen(true);
  };

  const uploadMedia = async (kind: "image" | "video") => {
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      Alert.alert("Permission needed", "Allow media library access to send attachments.");
      return;
    }

    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: kind === "video" ? "videos" : "images",
      allowsEditing: true,
      aspect: kind === "image" ? [4, 5] : undefined,
      videoMaxDuration: kind === "video" ? 60 : undefined,
      quality: 0.8,
    });
    if (result.canceled || !result.assets?.length) return;

    openEditorForMediaAsset(kind, result.assets[0]);
  };

  const captureMedia = async (kind: "image" | "video") => {
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) {
      Alert.alert("Permission needed", `Allow camera access to capture a ${kind}.`);
      return;
    }
    const result = await ImagePicker.launchCameraAsync({
      mediaTypes: kind === "video" ? "videos" : "images",
      allowsEditing: kind === "image",
      aspect: kind === "image" ? [4, 5] : undefined,
      videoMaxDuration: kind === "video" ? 60 : undefined,
      quality: 0.8,
    });
    if (result.canceled || !result.assets?.length) return;
    openEditorForMediaAsset(kind, result.assets[0]);
  };

  const uploadFile = async () => {
    const result = await DocumentPicker.getDocumentAsync({
      multiple: false,
      copyToCacheDirectory: true,
    });
    if (result.canceled || !result.assets?.length) return;

    const asset = result.assets[0];
    setUploading(true);
    try {
      const uploaded = await uploadToCloudinary(
        {
          uri: asset.uri,
          name: asset.name,
          type: asset.mimeType ?? "application/octet-stream",
        },
        "raw",
        "chat-files"
      );
      setAttachments((prev) => [
        ...prev,
        {
          kind: "file",
          url: uploaded.secure_url,
          name: asset.name,
          mime_type: asset.mimeType,
          size_bytes: asset.size,
          public_id: uploaded.public_id,
          resource_type: uploaded.resource_type,
          localUri: asset.uri,
        },
      ]);
    } catch {
      Alert.alert("Upload failed", "Couldn't upload the file.");
    } finally {
      setUploading(false);
    }
  };

  const toggleAttachmentViewOnce = (index: number) => {
    setAttachments((prev) =>
      prev.map((attachment, attachmentIndex) => {
        if (attachmentIndex !== index) return attachment;
        if (!["image", "video"].includes(attachment.kind)) return attachment;
        return { ...attachment, view_once: !attachment.view_once };
      })
    );
  };

  const startVoiceRecording = async () => {
    try {
      const permission = await Audio.requestPermissionsAsync();
      if (!permission.granted) {
        Alert.alert("Permission needed", "Microphone access is required for voice notes.");
        return;
      }
      await Audio.setAudioModeAsync({
        allowsRecordingIOS: true,
        playsInSilentModeIOS: true,
      });
      const created = new Audio.Recording();
      await created.prepareToRecordAsync(Audio.RecordingOptionsPresets.HIGH_QUALITY);
      await created.startAsync();
      setRecording(created);
      setRecordingMs(0);
      setRecordingPaused(false);
    } catch {
      Alert.alert("Couldn't start recording");
    }
  };

  const finalizeVoiceRecording = async () => {
    if (!recording) return null;
    const currentRecording = recording;
    try {
      await currentRecording.stopAndUnloadAsync();
      const uri = currentRecording.getURI();
      setRecording(null);
      setRecordingMs(0);
      setRecordingPaused(false);
      await resetRecordingMode();
      if (!uri) throw new Error("Missing audio file");
      const uploaded = await uploadToCloudinary(
        {
          uri,
          name: `voice-note-${Date.now()}.m4a`,
          type: "audio/m4a",
        },
        "raw",
        "chat-audio"
      );
      return {
        kind: "audio" as const,
        url: uploaded.secure_url,
        name: "Voice note",
        mime_type: "audio/m4a",
        public_id: uploaded.public_id,
        resource_type: uploaded.resource_type,
        localUri: uri,
      };
    } catch {
      throw new Error("Couldn't save voice note");
    }
  };

  const toggleVoicePause = async () => {
    if (!recording) return;
    try {
      if (recordingPaused) {
        await recording.startAsync();
        setRecordingPaused(false);
        return;
      }
      await recording.pauseAsync();
      setRecordingPaused(true);
    } catch {
      Alert.alert("Couldn't update recording");
    }
  };

  const handleForward = async (targetChatId: string) => {
    if (!selectedMessage) return;
    try {
      await forwardMessage({
        chatId: targetChatId,
        sourceChatId: chatId,
        messageId: selectedMessage.message_id,
        note: forwardNote.trim(),
      }).unwrap();
      setForwardOpen(false);
      setSelectedMessage(null);
      setForwardNote("");
      Alert.alert("Forwarded");
    } catch {
      Alert.alert("Forward failed");
    }
  };

  const handleDeleteSelected = () => {
    if (!selectedMessage) return;
    const options = [
      { text: "Cancel", style: "cancel" as const },
      {
        text: "Delete for me",
        style: "destructive" as const,
        onPress: async () => {
          try {
            await deleteMessage({ chatId, messageId: selectedMessage.message_id, forEveryone: false }).unwrap();
            setSelectedMessage(null);
          } catch (error: any) {
            Alert.alert(error?.data?.detail ?? "Couldn't delete message");
          }
        },
      },
    ];
    if (selectedMessage.sender_id === user?.user_id) {
      options.push({
        text: "Unsend",
        style: "destructive" as const,
        onPress: async () => {
          try {
            await deleteMessage({ chatId, messageId: selectedMessage.message_id, forEveryone: true }).unwrap();
            setSelectedMessage(null);
          } catch (error: any) {
            Alert.alert(error?.data?.detail ?? "Couldn't unsend the message");
          }
        },
      });
    }
    Alert.alert("Delete message", "Choose how you want to remove this message.", options);
  };

  const openCall = (callId: string, mode: "voice" | "video") => {
    void ensureCall({ callId, chatId, mode, title: chat?.display_name ?? "Crew call" });
    router.push(buildCallRoute(callId, chatId, mode, chat?.display_name ?? "Call") as any);
  };

  const triggerCall = async (mode: "voice" | "video") => {
    if (activeCall?.call_id) {
      openCall(activeCall.call_id, activeCall.mode);
      return;
    }
    try {
      const call = await startChatCall({ chatId, mode }).unwrap();
      await ensureCall({ callId: call.call_id, chatId, mode: call.mode, title: chat?.display_name ?? "Crew call" });
      openCall(call.call_id, call.mode);
    } catch (error: any) {
      Alert.alert("Couldn't start call", error?.data?.detail ?? "Please try again.");
    }
  };

  const acceptCall = async () => {
    if (!activeCall) return;
    try {
      const call = await respondChatCall({ callId: activeCall.call_id, accept: true, chatId }).unwrap();
      await ensureCall({ callId: call.call_id, chatId, mode: call.mode, title: chat?.display_name ?? "Crew call" });
      openCall(call.call_id, call.mode);
    } catch (error: any) {
      Alert.alert("Couldn't join call", error?.data?.detail ?? "Please try again.");
    }
  };

  const declineCall = async () => {
    if (!activeCall) return;
    try {
      await respondChatCall({ callId: activeCall.call_id, accept: false, chatId }).unwrap();
    } catch (error: any) {
      Alert.alert("Couldn't decline call", error?.data?.detail ?? "Please try again.");
    }
  };

  const endCallFromBanner = async () => {
    if (!activeCall) return;
    try {
      await endChatCall({ callId: activeCall.call_id, chatId }).unwrap();
    } catch (error: any) {
      Alert.alert("Couldn't end call", error?.data?.detail ?? "Please try again.");
    }
  };

  const openMediaViewer = (message: ChatMessage, attachment: MessageAttachment, attachmentIndex: number) => {
    if (!attachment.url && !attachment.thumbnail_url) return;
    setMediaViewer({
      messageId: message.message_id,
      attachmentIndex,
      attachment,
      senderId: message.sender_id,
    });
  };

  const closeMediaViewer = async () => {
    const current = mediaViewer;
    setMediaViewer(null);
    if (!current || !user) return;
    if (!current.attachment.view_once || current.senderId === user.user_id) return;
    try {
      await consumeViewOnceMessage({
        chatId,
        messageId: current.messageId,
        attachmentIndex: current.attachmentIndex,
      }).unwrap();
    } catch {}
  };

  const selectedMessageDeliveredTo = useMemo(
    () =>
      selectedMessage
        ? (chat?.participants_data ?? []).filter(
            (participant) =>
              participant.user_id !== selectedMessage.sender_id &&
              (selectedMessage.delivered_by ?? []).includes(participant.user_id)
          )
        : [],
    [chat?.participants_data, selectedMessage]
  );
  const selectedMessageSeenBy = useMemo(
    () =>
      selectedMessage
        ? (chat?.participants_data ?? []).filter(
            (participant) =>
              participant.user_id !== selectedMessage.sender_id && selectedMessage.read_by.includes(participant.user_id)
          )
        : [],
    [chat?.participants_data, selectedMessage]
  );

  if (!chat || !user) {
      return (
        <SafeAreaView style={[styles.container, styles.centered]}>
          <ActivityIndicator color={theme.primary} />
        </SafeAreaView>
      );
    }

  const chatTheme = getChatTheme(chat.settings?.theme_key);
  const isDirectOtherOnline = chat.other_user_id ? onlineUserIds.includes(chat.other_user_id) : false;
  const disappearingHours = chat.settings?.disappearing_hours ?? null;
  const typingNames = typingUsers
    .map((typingUserId) => chat.participants_data.find((participant) => participant.user_id === typingUserId)?.name)
    .filter(Boolean);
  const isIncomingCall = !!activeCall && activeCall.created_by !== user.user_id && !activeCall.answered_by_user_ids.includes(user.user_id);
  const isMyOngoingCall = !!activeCall && activeCall.status !== "declined" && activeCall.status !== "ended" && activeCall.answered_by_user_ids.includes(user.user_id);

  return (
      <SafeAreaView style={[styles.container, { backgroundColor: chatTheme.canvas }]} edges={["top"]} testID="chat-room">
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()} testID="chat-back">
          <Ionicons name="chevron-back" size={26} color={theme.text} />
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.headerInfo}
          onPress={() =>
            chat.type === "group"
              ? router.push(`/chat/group/${chatId}` as any)
              : router.push(`/chat/details/${chatId}` as any)
          }
        >
          <Image source={{ uri: chat.display_avatar }} style={styles.headerAvatar} />
          <View style={{ flex: 1 }}>
            <Text style={styles.headerName}>{chat.display_name}</Text>
            <Text style={styles.headerSub}>
              {typingNames.length
                ? `${typingNames.join(", ")} typing...`
                : chat.type === "group"
                  ? `${onlineUserIds.length} online | ${chat.participants.length} members`
                  : isDirectOtherOnline
                    ? "online"
                    : "offline"}
            </Text>
          </View>
        </TouchableOpacity>
        <View style={styles.headerActions}>
          <TouchableOpacity style={styles.headerBtn} onPress={() => triggerCall("voice")} disabled={isStartingCall}>
            <Ionicons name="call-outline" size={20} color={theme.text} />
          </TouchableOpacity>
          <TouchableOpacity style={styles.headerBtn} onPress={() => triggerCall("video")} disabled={isStartingCall}>
            <Ionicons name="videocam-outline" size={20} color={theme.text} />
          </TouchableOpacity>
          {chat.type === "group" && (
            <TouchableOpacity style={styles.headerBtn} onPress={() => router.push(`/chat/group/${chatId}` as any)}>
              <Ionicons name="settings-outline" size={20} color={theme.text} />
            </TouchableOpacity>
          )}
        </View>
      </View>

      {!!disappearingHours && (
        <TouchableOpacity
          style={styles.disappearingBanner}
          onPress={() =>
            chat.type === "group"
              ? router.push(`/chat/group/${chatId}` as any)
              : router.push(`/chat/details/${chatId}` as any)
          }
          activeOpacity={0.88}
        >
          <View style={styles.disappearingIcon}>
            <Ionicons name="timer-outline" size={16} color={theme.primary} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.disappearingTitle}>Disappearing messages are on</Text>
            <Text style={styles.disappearingText}>
              New messages in this chat will clear after {disappearingHours} hour{disappearingHours === 1 ? "" : "s"}.
            </Text>
          </View>
          <Ionicons name="chevron-forward" size={16} color={theme.textMuted} />
        </TouchableOpacity>
      )}

      {!!activeCall && activeCall.status !== "ended" && activeCall.status !== "declined" && (
        <View style={styles.callBanner}>
          <View style={{ flex: 1 }}>
            <Text style={styles.callBannerTitle}>
              {activeCall.mode === "video" ? "Video call" : "Voice call"} {activeCall.status === "ringing" ? "ringing" : "live"}
            </Text>
            <Text style={styles.callBannerMeta}>
              {activeCall.participant_count ?? chat.participants.length} participants
            </Text>
          </View>
          {isIncomingCall ? (
            <View style={styles.callBannerActions}>
              <TouchableOpacity style={styles.callDeclineBtn} onPress={declineCall} disabled={isRespondingCall}>
                <Ionicons name="close" size={18} color={theme.text} />
              </TouchableOpacity>
              <TouchableOpacity style={styles.callAcceptBtn} onPress={acceptCall} disabled={isRespondingCall}>
                <Ionicons name="call" size={18} color="#fff" />
              </TouchableOpacity>
            </View>
          ) : (
            <View style={styles.callBannerActions}>
              <TouchableOpacity style={styles.callJoinBtn} onPress={() => openCall(activeCall.call_id, activeCall.mode)}>
                <Text style={styles.callJoinText}>{isMyOngoingCall ? "Join" : "View"}</Text>
              </TouchableOpacity>
              {(activeCall.created_by === user.user_id || isMyOngoingCall) && (
                <TouchableOpacity style={styles.callDeclineBtn} onPress={endCallFromBanner} disabled={isEndingCall}>
                  <Ionicons name="call" size={18} color={theme.primary} />
                </TouchableOpacity>
              )}
            </View>
          )}
        </View>
      )}

      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
        keyboardVerticalOffset={Platform.OS === "ios" ? insets.top + 12 : 0}
      >
        {isLoading ? (
          <View style={styles.centered}>
            <ActivityIndicator color={theme.primary} />
          </View>
        ) : (
          <FlatList
            ref={listRef}
            data={chatRows}
            keyExtractor={(row) => row.id}
            keyboardShouldPersistTaps="handled"
            onScrollToIndexFailed={(info) => {
              listRef.current?.scrollToOffset({
                offset: Math.max(0, info.averageItemLength * info.index),
                animated: true,
              });
              setTimeout(() => {
                listRef.current?.scrollToIndex({ index: info.index, animated: true, viewPosition: 0.35 });
              }, 120);
            }}
            ListHeaderComponent={
              hasMore ? (
                <TouchableOpacity style={styles.loadOlderBtn} onPress={loadOlder} disabled={loadingMore}>
                  {loadingMore ? (
                    <ActivityIndicator color={theme.primary} size="small" />
                  ) : (
                    <Text style={styles.loadOlderText}>Load older messages</Text>
                  )}
                </TouchableOpacity>
              ) : messages.length > 24 ? (
                <Text style={styles.historyHint}>You&apos;re viewing the start of the cached history.</Text>
              ) : null
            }
            renderItem={({ item }) =>
              item.type === "message" ? (
                  <MessageBubble
                    chat={chat}
                    currentUserId={user.user_id}
                    message={item.message}
                    accentColor={chatTheme.bubble}
                    isHighlighted={highlightedMessageId === item.message.message_id}
                    onLongPress={(message) => setSelectedMessage(message)}
                    onOpenMedia={openMediaViewer}
                    onJumpToMessage={jumpToMessage}
                />
              ) : (
                  <GroupedAttachmentBubble
                    chat={chat}
                    currentUserId={user.user_id}
                    row={item}
                    accentColor={chatTheme.bubble}
                    isHighlighted={item.messages.some((message) => message.message_id === highlightedMessageId)}
                    onLongPress={(message) => setSelectedMessage(message)}
                    onOpenMedia={openMediaViewer}
                  />
              )
            }
            contentContainerStyle={{ padding: 14, paddingBottom: 20 }}
          />
        )}

        <Modal visible={!!selectedMessage && !forwardOpen && !messageInfoOpen} animationType="fade" transparent onRequestClose={() => setSelectedMessage(null)}>
          <Pressable style={styles.radialBackdrop} onPress={() => setSelectedMessage(null)}>
            {!!selectedMessage && (
              <Pressable style={styles.radialMenuWrap}>
                {!selectedMessage.is_deleted && (
                  <>
                    <RadialActionButton
                      icon="return-up-back"
                      label="Reply"
                      style={styles.radialTop}
                      color={chatTheme.accent}
                      onPress={() => {
                        setReplyingTo(selectedMessage);
                        setSelectedMessage(null);
                      }}
                    />
                    <RadialActionButton
                      icon="arrow-redo"
                      label="Forward"
                      style={styles.radialRight}
                      color={chatTheme.accent}
                      onPress={() => setForwardOpen(true)}
                    />
                  </>
                )}
                <RadialActionButton
                  icon="information-circle-outline"
                  label="Info"
                  style={styles.radialLeft}
                  color={theme.secondary}
                  onPress={() => setMessageInfoOpen(true)}
                />
                <RadialActionButton
                  icon="trash-outline"
                  label="Delete"
                  style={styles.radialBottom}
                  color={theme.primaryStrong}
                  onPress={handleDeleteSelected}
                />
                <View style={styles.radialCenterCard}>
                  <Text style={styles.radialCenterName} numberOfLines={1}>
                    {selectedMessage.sender?.name ?? "Message"}
                  </Text>
                  <Text style={styles.radialCenterText} numberOfLines={2}>
                    {selectedMessage.text || selectedMessage.attachments[0]?.name || "Attachment"}
                  </Text>
                  <TouchableOpacity style={styles.radialDismiss} onPress={() => setSelectedMessage(null)}>
                    <Ionicons name="close" size={16} color={theme.textSecondary} />
                  </TouchableOpacity>
                </View>
              </Pressable>
            )}
          </Pressable>
        </Modal>

        <View style={styles.composerShell}>
          {!!replyingTo && (
            <View style={styles.replyComposer}>
              <View style={{ flex: 1 }}>
                <Text style={styles.replyLabel}>Replying to {replyingTo.sender?.name ?? "message"}</Text>
                <Text style={styles.replyText} numberOfLines={1}>
                  {replyingTo.text || replyingTo.attachments[0]?.name || "Attachment"}
                </Text>
              </View>
              <TouchableOpacity onPress={() => setReplyingTo(null)}>
                <Ionicons name="close-circle" size={20} color={theme.textSecondary} />
              </TouchableOpacity>
            </View>
          )}

          {attachments.length > 0 && (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.attachmentStrip}>
              {attachments.map((attachment, index) => (
                <View key={`${attachment.url}-${index}`} style={styles.attachmentChip}>
                  {attachment.kind === "image" ? (
                    <Image source={{ uri: attachment.localUri ?? attachment.url ?? "" }} style={styles.attachmentThumb} />
                  ) : (
                    <View style={styles.attachmentIcon}>
                      <Ionicons
                        name={
                          attachment.kind === "video"
                            ? "videocam"
                            : attachment.kind === "audio"
                              ? "mic"
                              : "document-attach"
                        }
                        size={18}
                        color={theme.text}
                      />
                    </View>
                  )}
                  <View style={{ flex: 1 }}>
                    <Text style={styles.attachmentName} numberOfLines={1}>
                      {attachment.name}
                    </Text>
                    <Text style={styles.attachmentMeta}>
                      {attachment.kind.toUpperCase()}
                      {attachment.view_once ? " · VIEW ONCE" : ""}
                    </Text>
                  </View>
                  {["image", "video"].includes(attachment.kind) && (
                    <TouchableOpacity
                      style={[styles.viewOnceToggle, attachment.view_once && styles.viewOnceToggleActive]}
                      onPress={() => toggleAttachmentViewOnce(index)}
                    >
                      <Ionicons
                        name={attachment.view_once ? "eye-off" : "eye"}
                        size={14}
                        color={attachment.view_once ? "#fff" : theme.textSecondary}
                      />
                    </TouchableOpacity>
                  )}
                  <TouchableOpacity
                    onPress={() => setAttachments((prev) => prev.filter((_, itemIndex) => itemIndex !== index))}
                  >
                    <Ionicons name="close-circle" size={18} color={theme.textSecondary} />
                  </TouchableOpacity>
                </View>
              ))}
            </ScrollView>
          )}

          {chat.type === "group" && mentionQuery !== null && mentionSuggestions.length > 0 && (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.mentionRow}>
              {mentionSuggestions.map((participant) => (
                <TouchableOpacity
                  key={participant.user_id}
                  style={styles.mentionChip}
                  onPress={() => pickMention(participant)}
                >
                  <Image source={{ uri: participant.avatar }} style={styles.mentionAvatar} />
                  <Text style={styles.mentionName}>@{participant.username}</Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
          )}

          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.emojiBar}>
            {QUICK_EMOJIS.map((emoji) => (
              <TouchableOpacity key={emoji} onPress={() => addEmoji(emoji)} style={styles.emojiBtn}>
                <Text style={styles.emoji}>{emoji}</Text>
              </TouchableOpacity>
            ))}
          </ScrollView>

          {recording && (
            <View style={styles.recordingRow}>
              <View style={styles.recordingPulse} />
              <View style={{ flex: 1 }}>
                <Text style={styles.recordingText}>
                  {recordingPaused ? "Voice note paused" : "Recording voice note"} {formatDuration(recordingMs)}
                </Text>
                <Text style={styles.recordingHint}>Use pause if needed, then send when you&apos;re ready.</Text>
              </View>
            </View>
          )}

          <View style={styles.inputRow}>
            {recording ? (
              <>
                <View style={styles.recordingComposerPill}>
                  <Ionicons
                    name={recordingPaused ? "pause-circle-outline" : "mic-circle-outline"}
                    size={22}
                    color={theme.primary}
                  />
                  <Text style={styles.recordingComposerText}>
                    {recordingPaused ? "Paused" : "Recording"} {formatDuration(recordingMs)}
                  </Text>
                </View>
                <TouchableOpacity
                  onPress={toggleVoicePause}
                  style={[styles.toolBtn, styles.pauseBtn]}
                  disabled={uploading}
                >
                  <Ionicons name={recordingPaused ? "play" : "pause"} size={20} color="#fff" />
                </TouchableOpacity>
              </>
            ) : (
              <>
                <TouchableOpacity
                  style={styles.toolBtn}
                  onPress={() => {
                    setSourceSheetKind("image");
                    setSourceSheetOpen(true);
                  }}
                >
                  <Ionicons name="image" size={20} color={theme.text} />
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.toolBtn}
                  onPress={() => {
                    setSourceSheetKind("video");
                    setSourceSheetOpen(true);
                  }}
                >
                  <Ionicons name="videocam" size={20} color={theme.text} />
                </TouchableOpacity>
                <TouchableOpacity style={styles.toolBtn} onPress={uploadFile}>
                  <Ionicons name="document-attach" size={20} color={theme.text} />
                </TouchableOpacity>
                <TextInput
                  value={text}
                  onChangeText={(value) => {
                    setText(value);
                    queueTypingHeartbeat();
                  }}
                  placeholder={chat.type === "group" ? "Message the group..." : "Message..."}
                  placeholderTextColor={theme.textMuted}
                  style={styles.input}
                  multiline
                  testID="chat-input"
                />
                <TouchableOpacity onPress={startVoiceRecording} style={styles.toolBtn} disabled={uploading}>
                  <Ionicons name="mic" size={20} color={theme.text} />
                </TouchableOpacity>
              </>
            )}
            <TouchableOpacity
                onPress={send}
                style={[styles.sendBtn, { backgroundColor: chatTheme.accent }, uploading && { opacity: 0.7 }]}
              testID="chat-send"
              disabled={uploading}
            >
              {uploading ? <ActivityIndicator color="#fff" size="small" /> : <Ionicons name="send" size={20} color="#fff" />}
            </TouchableOpacity>
          </View>
        </View>
        <View style={{ height: Math.max(insets.bottom, 8), backgroundColor: theme.bgElevated }} />
      </KeyboardAvoidingView>

      <Modal animationType="slide" transparent visible={forwardOpen} onRequestClose={() => setForwardOpen(false)}>
        <Pressable style={styles.modalBackdrop} onPress={() => setForwardOpen(false)}>
          <Pressable style={styles.modalCard}>
            <Text style={styles.modalTitle}>Forward Message</Text>
            <TextInput
              value={forwardNote}
              onChangeText={setForwardNote}
              placeholder="Add a note (optional)"
              placeholderTextColor={theme.textMuted}
              style={styles.forwardInput}
            />
            <FlatList
              data={visibleChats}
              keyExtractor={(item) => item.chat_id}
              renderItem={({ item }) => (
                <TouchableOpacity style={styles.forwardRow} onPress={() => handleForward(item.chat_id)} disabled={forwarding}>
                  <Image source={{ uri: item.display_avatar }} style={styles.forwardAvatar} />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.forwardName}>{item.display_name}</Text>
                    <Text style={styles.forwardMeta}>{item.type === "group" ? "Group" : "Direct"}</Text>
                  </View>
                  <Ionicons name="arrow-forward-circle" size={24} color={theme.primary} />
                </TouchableOpacity>
              )}
            />
          </Pressable>
        </Pressable>
      </Modal>

      <Modal visible={!!mediaViewer} animationType="fade" transparent onRequestClose={closeMediaViewer}>
        <View style={styles.mediaViewerBackdrop}>
          <TouchableOpacity style={styles.mediaViewerClose} onPress={closeMediaViewer}>
            <Ionicons name="close" size={28} color="#fff" />
          </TouchableOpacity>
          {mediaViewer?.attachment.kind === "image" ? (
            <Image
              source={{ uri: mediaViewer.attachment.url ?? mediaViewer.attachment.thumbnail_url ?? "" }}
              style={styles.mediaViewerImage}
              resizeMode="contain"
            />
          ) : mediaViewer?.attachment.kind === "video" ? (
            <Video
              source={{ uri: mediaViewer.attachment.url ?? "" }}
              style={styles.mediaViewerVideo}
              useNativeControls
              resizeMode={ResizeMode.CONTAIN}
              shouldPlay
            />
          ) : null}
          {!!mediaViewer?.attachment.view_once && (
            <View style={styles.viewOnceBadge}>
              <Ionicons name="eye-off" size={14} color="#fff" />
              <Text style={styles.viewOnceBadgeText}>View once</Text>
            </View>
          )}
        </View>
      </Modal>

      <Modal visible={messageInfoOpen && !!selectedMessage} animationType="slide" transparent onRequestClose={() => setMessageInfoOpen(false)}>
        <Pressable style={styles.modalBackdrop} onPress={() => setMessageInfoOpen(false)}>
          <Pressable style={styles.modalCard}>
            <Text style={styles.modalTitle}>Message info</Text>
            {!!selectedMessage && (
              <>
                <View style={styles.infoBlock}>
                  <Text style={styles.infoLabel}>Sent</Text>
                  <Text style={styles.infoValue}>
                    {new Date(selectedMessage.created_at).toLocaleString([], {
                      month: "short",
                      day: "numeric",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </Text>
                </View>
                <View style={styles.infoBlock}>
                  <Text style={styles.infoLabel}>Delivered to</Text>
                  <Text style={styles.infoValue}>
                    {selectedMessageDeliveredTo.length
                      ? selectedMessageDeliveredTo.map((participant) => participant.name).join(", ")
                      : "Not delivered yet"}
                  </Text>
                </View>
                <View style={styles.infoBlock}>
                  <Text style={styles.infoLabel}>Seen by</Text>
                  <Text style={styles.infoValue}>
                    {selectedMessageSeenBy.length
                      ? selectedMessageSeenBy.map((participant) => participant.name).join(", ")
                      : "Not seen yet"}
                  </Text>
                </View>
              </>
            )}
          </Pressable>
        </Pressable>
      </Modal>

      <MediaEditorModal
        visible={editorOpen}
        asset={editorAsset}
        aspectRatio={editorAttachmentKind === "video" ? 9 / 16 : 4 / 5}
        onClose={() => {
          setEditorOpen(false);
          setEditorAsset(null);
          setEditorAttachmentKind(null);
        }}
        onApply={commitEditedAttachment}
      />
      <MediaSourceSheet
        visible={sourceSheetOpen}
        title={sourceSheetKind === "video" ? "Send video" : "Send photo"}
        subtitle="Choose from your device or capture something right now."
        onClose={() => {
          setSourceSheetOpen(false);
          setSourceSheetKind(null);
        }}
        options={[
          {
            key: "device",
            label: sourceSheetKind === "video" ? "Choose video from device" : "Choose photo from device",
            icon: "images-outline",
            onPress: () => sourceSheetKind && uploadMedia(sourceSheetKind),
          },
          {
            key: "camera",
            label: sourceSheetKind === "video" ? "Capture video" : "Capture photo",
            icon: sourceSheetKind === "video" ? "videocam-outline" : "camera-outline",
            onPress: () => sourceSheetKind && captureMedia(sourceSheetKind),
          },
        ]}
      />
    </SafeAreaView>
  );
}

function MessageBubble({
  message,
  currentUserId,
  chat,
  accentColor,
  isHighlighted,
  onLongPress,
  onOpenMedia,
  onJumpToMessage,
}: {
  message: ChatMessage;
  currentUserId: string;
  chat: Chat;
  accentColor: string;
  isHighlighted?: boolean;
  onLongPress: (message: ChatMessage) => void;
  onOpenMedia: (message: ChatMessage, attachment: MessageAttachment, attachmentIndex: number) => void;
  onJumpToMessage: (messageId: string | null | undefined) => void;
}) {
  const router = useRouter();
  const mine = message.sender_id === currentUserId;
  const sender = message.sender ?? chat.participants_data.find((participant) => participant.user_id === message.sender_id);
  const recipientIds = chat.participants.filter((participantId) => participantId !== message.sender_id);
  const deliveredToAll = recipientIds.length > 0 && recipientIds.every((participantId) => (message.delivered_by ?? []).includes(participantId));
  const seenByAll = recipientIds.length > 0 && recipientIds.every((participantId) => message.read_by.includes(participantId));

    return (
      <TouchableOpacity
        activeOpacity={0.85}
        onLongPress={() => onLongPress(message)}
        style={[
          styles.bubble,
          mine ? styles.bubbleMine : styles.bubbleOther,
          mine && { backgroundColor: accentColor },
          isHighlighted && styles.bubbleHighlighted,
        ]}
      >
      {!mine && chat.type === "group" && <Text style={styles.senderName}>{sender?.name}</Text>}
      {!!message.forwarded_from_message_id && <Text style={styles.forwardedLabel}>Forwarded</Text>}
      {!!message.reply_to_message && (
        <TouchableOpacity style={styles.replyPreviewBubble} activeOpacity={0.85} onPress={() => onJumpToMessage(message.reply_to_message?.message_id)}>
          <Text style={styles.replyPreviewName}>{message.reply_to_message.sender_name}</Text>
          <Text style={styles.replyPreviewText} numberOfLines={2}>
            {message.reply_to_message.text || message.reply_to_message.attachments[0]?.name || "Attachment"}
          </Text>
        </TouchableOpacity>
      )}
      {!!message.shared_preview && (
        <TouchableOpacity
          activeOpacity={0.85}
          style={styles.sharedCard}
          onPress={() =>
            message.shared_preview?.kind === "post"
              ? router.push(`/post/${message.shared_preview.id}` as any)
              : router.push(`/profile/${message.shared_preview?.id}` as any)
          }
        >
          {!!message.shared_preview.image_url && <Image source={{ uri: message.shared_preview.image_url }} style={styles.sharedThumb} />}
          <View style={{ flex: 1 }}>
            <Text style={styles.sharedLabel}>{message.shared_preview.kind === "post" ? "Shared click" : "Shared profile"}</Text>
            <Text style={styles.sharedTitle} numberOfLines={1}>
              {message.shared_preview.title}
            </Text>
            {!!message.shared_preview.subtitle && (
              <Text style={styles.sharedSubtitle} numberOfLines={2}>
                {message.shared_preview.subtitle}
              </Text>
            )}
          </View>
        </TouchableOpacity>
      )}
      {!!message.text && (
        <Text style={[styles.bubbleText, mine && { color: "#fff" }, message.is_deleted && styles.deletedText]}>
          {message.text}
        </Text>
      )}
      {message.attachments.map((attachment, index) => (
        <AttachmentView
          key={`${attachment.url ?? attachment.name}-${index}`}
          attachment={attachment}
          mine={mine}
          message={message}
          attachmentIndex={index}
          currentUserId={currentUserId}
          onOpenMedia={onOpenMedia}
          onLongPress={onLongPress}
        />
      ))}
      <View style={styles.messageMeta}>
        <Text style={[styles.bubbleTime, mine && { color: "#ffffff99" }]}>
          {new Date(message.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
        </Text>
        {mine && (
          <Ionicons
            name={seenByAll ? "checkmark-done" : deliveredToAll ? "checkmark-done" : "checkmark"}
            size={14}
            color={seenByAll ? "#7DD3FC" : "#ffffff99"}
          />
        )}
      </View>
    </TouchableOpacity>
  );
}

function GroupedAttachmentBubble({
  row,
  currentUserId,
  chat,
  accentColor,
  isHighlighted,
  onLongPress,
  onOpenMedia,
}: {
  row: Extract<ChatRow, { type: "media-group" | "file-group" }>;
  currentUserId: string;
  chat: Chat;
  accentColor: string;
  isHighlighted?: boolean;
  onLongPress: (message: ChatMessage) => void;
  onOpenMedia: (message: ChatMessage, attachment: MessageAttachment, attachmentIndex: number) => void;
}) {
  const mine = row.senderId === currentUserId;
  const sender = row.messages[0]?.sender ?? chat.participants_data.find((participant) => participant.user_id === row.senderId);
  const recipientIds = chat.participants.filter((participantId) => participantId !== row.senderId);
  const deliveredToAll =
    recipientIds.length > 0 &&
    row.messages.every((message) => recipientIds.every((participantId) => (message.delivered_by ?? []).includes(participantId)));
  const seenByAll =
    recipientIds.length > 0 &&
    row.messages.every((message) => recipientIds.every((participantId) => message.read_by.includes(participantId)));

    return (
      <View
        style={[
          styles.bubble,
          mine ? styles.bubbleMine : styles.bubbleOther,
          mine && { backgroundColor: accentColor },
          isHighlighted && styles.bubbleHighlighted,
        ]}
      >
      {!mine && chat.type === "group" && <Text style={styles.senderName}>{sender?.name}</Text>}
      <Text style={[styles.groupLabel, mine && styles.groupLabelMine]}>
        {row.type === "media-group"
          ? `${row.items.length} ${row.items.length === 1 ? "media item" : "media items"}`
          : `${row.items.length} ${row.items.length === 1 ? "file" : "files"}`}
      </Text>

      {row.type === "media-group" ? (
        <View style={styles.mediaGroupGrid}>
          {row.items.slice(0, 4).map((item, index) => {
            const hiddenCount = row.items.length - 4;
            const showMore = index === 3 && hiddenCount > 0;
            const consumedViewOnce =
              !!item.attachment.view_once &&
              !!item.attachment.view_once_consumed &&
              item.message.sender_id !== currentUserId;
            return (
              <TouchableOpacity
                key={`${item.message.message_id}-${item.attachmentIndex}`}
                style={styles.mediaGroupTile}
                activeOpacity={0.9}
                onPress={() => !consumedViewOnce && onOpenMedia(item.message, item.attachment, item.attachmentIndex)}
                onLongPress={() => onLongPress(item.message)}
              >
                {consumedViewOnce ? (
                  <View style={styles.mediaGroupPlaceholder}>
                    <Ionicons name="eye-off" size={22} color="#fff" />
                  </View>
                ) : (
                  <>
                    <Image
                      source={{ uri: item.attachment.thumbnail_url ?? item.attachment.url ?? "" }}
                      style={styles.mediaGroupImage}
                    />
                    {item.attachment.kind === "video" && (
                      <View style={styles.mediaGroupVideoBadge}>
                        <Ionicons name="play" size={14} color="#fff" />
                      </View>
                    )}
                  </>
                )}
                {showMore && (
                  <View style={styles.mediaGroupMoreOverlay}>
                    <Text style={styles.mediaGroupMoreText}>+{hiddenCount}</Text>
                  </View>
                )}
              </TouchableOpacity>
            );
          })}
        </View>
      ) : (
        <View style={styles.fileGroupStack}>
          {row.items.slice(0, 3).map((item) => (
            <TouchableOpacity
              key={`${item.message.message_id}-${item.attachmentIndex}`}
              style={styles.fileGroupItem}
              activeOpacity={0.9}
              onPress={() => item.attachment.url && Linking.openURL(item.attachment.url)}
              onLongPress={() => onLongPress(item.message)}
            >
              <Ionicons name="document-text" size={20} color={mine ? "#fff" : theme.text} />
              <View style={{ flex: 1 }}>
                <Text style={[styles.fileName, { color: mine ? "#fff" : theme.text }]} numberOfLines={1}>
                  {item.attachment.name}
                </Text>
                <Text style={[styles.fileMeta, { color: mine ? "#ffffffaa" : theme.textSecondary }]}>
                  {formatSize(item.attachment.size_bytes)}
                </Text>
              </View>
            </TouchableOpacity>
          ))}
          {row.items.length > 3 && (
            <View style={[styles.fileGroupMore, mine && styles.fileGroupMoreMine]}>
              <Text style={[styles.fileGroupMoreText, mine && styles.fileGroupMoreTextMine]}>
                +{row.items.length - 3} more files
              </Text>
            </View>
          )}
        </View>
      )}

      <View style={styles.messageMeta}>
        <Text style={[styles.bubbleTime, mine && { color: "#ffffff99" }]}>
          {new Date(row.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
        </Text>
        {mine && (
          <Ionicons
            name={seenByAll ? "checkmark-done" : deliveredToAll ? "checkmark-done" : "checkmark"}
            size={14}
            color={seenByAll ? "#7DD3FC" : "#ffffff99"}
          />
        )}
      </View>
    </View>
  );
}

function AttachmentView({
  attachment,
  mine,
  message,
  attachmentIndex,
  currentUserId,
  onOpenMedia,
  onLongPress,
}: {
  attachment: MessageAttachment;
  mine: boolean;
  message: ChatMessage;
  attachmentIndex: number;
  currentUserId: string;
  onOpenMedia: (message: ChatMessage, attachment: MessageAttachment, attachmentIndex: number) => void;
  onLongPress: (message: ChatMessage) => void;
}) {
  const textColor = mine ? "#fff" : theme.text;
  const secondary = mine ? "#ffffffaa" : theme.textSecondary;
  const progressPlayed = mine ? "rgba(255,255,255,0.92)" : theme.primary;
  const progressTrack = mine ? "rgba(255,255,255,0.2)" : "rgba(255,255,255,0.08)";
  const [sound, setSound] = useState<Audio.Sound | null>(null);
  const [playing, setPlaying] = useState(false);
  const [durationMs, setDurationMs] = useState(0);
  const [positionMs, setPositionMs] = useState(0);
  const [playbackRate, setPlaybackRate] = useState<1 | 2>(1);
  const [progressWidth, setProgressWidth] = useState(0);
  const consumedViewOnce =
    !!attachment.view_once &&
    !!attachment.view_once_consumed &&
    message.sender_id !== currentUserId;

  useEffect(() => {
    return () => {
      void sound?.unloadAsync();
    };
  }, [sound]);

  const syncStatus = (status: AVPlaybackStatus) => {
    if (!status.isLoaded) return;
    setPlaying(status.isPlaying);
    setDurationMs(status.durationMillis ?? 0);
    setPositionMs(status.positionMillis ?? 0);
    if (status.didJustFinish) {
      setPlaying(false);
      setPositionMs(status.durationMillis ?? 0);
    }
  };

  const toggleAudio = async () => {
    try {
      if (!sound) {
        const created = new Audio.Sound();
        await created.loadAsync({ uri: attachment.url ?? "" });
        created.setOnPlaybackStatusUpdate(syncStatus);
        await created.setRateAsync(playbackRate, true);
        setSound(created);
        await created.playAsync();
        return;
      }
      const status = await sound.getStatusAsync();
      if (status.isLoaded && status.isPlaying) {
        await sound.pauseAsync();
      } else {
        await sound.playAsync();
      }
    } catch {
      Alert.alert("Couldn't play voice note");
    }
  };

  const toggleSpeed = async () => {
    const nextRate: 1 | 2 = playbackRate === 1 ? 2 : 1;
    setPlaybackRate(nextRate);
    if (!sound) return;
    try {
      await sound.setRateAsync(nextRate, true);
    } catch {}
  };

  const handleProgressLayout = (event: LayoutChangeEvent) => {
    setProgressWidth(event.nativeEvent.layout.width);
  };

  const seekAudio = async (locationX: number) => {
    if (!durationMs) return;
    try {
      let currentSound = sound;
      if (!currentSound) {
        currentSound = new Audio.Sound();
        await currentSound.loadAsync({ uri: attachment.url ?? "" });
        currentSound.setOnPlaybackStatusUpdate(syncStatus);
        await currentSound.setRateAsync(playbackRate, true);
        setSound(currentSound);
      }
      const fraction = progressWidth > 0 ? Math.max(0, Math.min(1, locationX / progressWidth)) : 0;
      await currentSound.setPositionAsync(Math.round(durationMs * fraction));
    } catch {}
  };

  if (attachment.kind === "image") {
    if (consumedViewOnce) {
      return (
        <View style={styles.viewOncePlaceholder}>
          <Ionicons name="eye-off" size={24} color={textColor} />
          <Text style={[styles.viewOncePlaceholderTitle, { color: textColor }]}>Opened photo</Text>
          <Text style={[styles.viewOncePlaceholderText, { color: secondary }]}>This view-once photo has expired.</Text>
        </View>
      );
    }
    return (
      <TouchableOpacity onPress={() => onOpenMedia(message, attachment, attachmentIndex)} onLongPress={() => onLongPress(message)} style={styles.imageWrap}>
        <Image source={{ uri: attachment.url ?? attachment.thumbnail_url ?? "" }} style={styles.messageImage} />
        {!!attachment.view_once && (
          <View style={styles.inlineViewOnceBadge}>
            <Ionicons name="eye-off" size={12} color="#fff" />
            <Text style={styles.inlineViewOnceText}>ONCE</Text>
          </View>
        )}
      </TouchableOpacity>
    );
  }

  if (attachment.kind === "video") {
    if (consumedViewOnce) {
      return (
        <View style={styles.viewOncePlaceholder}>
          <Ionicons name="eye-off" size={24} color={textColor} />
          <Text style={[styles.viewOncePlaceholderTitle, { color: textColor }]}>Opened video</Text>
          <Text style={[styles.viewOncePlaceholderText, { color: secondary }]}>This view-once video has expired.</Text>
        </View>
      );
    }
    return (
      <TouchableOpacity style={styles.fileCard} onPress={() => onOpenMedia(message, attachment, attachmentIndex)} onLongPress={() => onLongPress(message)}>
        <Ionicons name="play-circle" size={28} color={textColor} />
        <View style={{ flex: 1 }}>
          <Text style={[styles.fileName, { color: textColor }]} numberOfLines={1}>
            {attachment.name}
          </Text>
          <Text style={[styles.fileMeta, { color: secondary }]}>
            {attachment.view_once ? "Video · View once" : "Video"}
          </Text>
        </View>
      </TouchableOpacity>
    );
  }

  if (attachment.kind === "audio") {
    const progress = durationMs > 0 ? Math.min(1, positionMs / durationMs) : 0;
    const waveformBars = buildWaveformBars(`${attachment.url ?? attachment.name ?? "voice"}-${message.message_id}`);
    const activeBarCount = Math.max(0, Math.round(progress * waveformBars.length));
    const durationLabel = formatDuration(playing ? positionMs : durationMs || positionMs);
    return (
      <View style={styles.audioCard}>
        <TouchableOpacity style={styles.audioPlayBtn} onPress={toggleAudio} onLongPress={() => onLongPress(message)}>
          <Ionicons name={playing ? "pause" : "play"} size={18} color={textColor} />
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <TouchableOpacity activeOpacity={0.9} onLayout={handleProgressLayout} onPress={(event) => seekAudio(event.nativeEvent.locationX)}>
            <View style={styles.audioWaveRow}>
              {waveformBars.map((height, index) => (
                <View
                  key={`${message.message_id}-wave-${index}`}
                  style={[
                    styles.audioWaveBar,
                    {
                      height,
                      backgroundColor: index < activeBarCount ? progressPlayed : progressTrack,
                    },
                  ]}
                />
              ))}
              <View style={[styles.audioKnob, { left: `${progress * 100}%`, backgroundColor: progressPlayed }]} />
            </View>
          </TouchableOpacity>
          <View style={styles.audioMetaRow}>
            <TouchableOpacity style={styles.audioRateBtn} onPress={toggleSpeed}>
              <Text style={[styles.audioRateText, { color: textColor }]}>{playbackRate}x</Text>
            </TouchableOpacity>
            <View style={styles.audioDurationRow}>
              <Ionicons name="mic" size={12} color={secondary} />
              <Text style={[styles.fileMeta, styles.audioDurationText, { color: secondary }]}>{durationLabel}</Text>
            </View>
          </View>
        </View>
      </View>
    );
  }

  return (
    <TouchableOpacity style={styles.fileCard} onPress={() => attachment.url && Linking.openURL(attachment.url)} onLongPress={() => onLongPress(message)}>
      <Ionicons name="document-text" size={24} color={textColor} />
      <View style={{ flex: 1 }}>
        <Text style={[styles.fileName, { color: textColor }]} numberOfLines={1}>
          {attachment.name}
        </Text>
        <Text style={[styles.fileMeta, { color: secondary }]}>{formatSize(attachment.size_bytes)}</Text>
      </View>
    </TouchableOpacity>
  );
}

function RadialActionButton({
  icon,
  label,
  color,
  style,
  onPress,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  color: string;
  style?: any;
  onPress: () => void;
}) {
  return (
    <View style={[styles.radialActionWrap, style]}>
      <TouchableOpacity style={[styles.radialActionBtn, { backgroundColor: color }]} onPress={onPress} activeOpacity={0.9}>
        <Ionicons name={icon} size={20} color="#fff" />
      </TouchableOpacity>
      <Text style={styles.radialActionLabel}>{label}</Text>
    </View>
  );
}

function formatSize(bytes?: number | null) {
  if (!bytes) return "File";
  if (bytes > 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes > 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}

function formatDuration(ms: number) {
  const totalSeconds = Math.floor(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

function buildWaveformBars(seed: string, count = 34) {
  let hash = 0;
  for (let index = 0; index < seed.length; index += 1) {
    hash = (hash * 33 + seed.charCodeAt(index)) >>> 0;
  }
  return Array.from({ length: count }, (_, index) => {
    const mixed = (hash ^ ((index + 11) * 1103515245)) >>> 0;
    return 5 + (mixed % 16);
  });
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.bg },
  centered: { alignItems: "center", justifyContent: "center" },
  header: {
    flexDirection: "row",
    alignItems: "center",
    padding: 12,
    gap: 10,
    borderBottomWidth: 1,
    borderBottomColor: theme.borderMuted,
  },
  headerInfo: { flexDirection: "row", alignItems: "center", gap: 10, flex: 1 },
  headerAvatar: { width: 38, height: 38, borderRadius: 19 },
  headerName: { color: theme.text, fontWeight: "800", fontSize: 15 },
  headerSub: { color: theme.success, fontSize: 11 },
  headerActions: { flexDirection: "row", alignItems: "center", gap: 8 },
  headerBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: theme.bgSurface,
    borderWidth: 1,
    borderColor: theme.border,
  },
  disappearingBanner: {
    marginHorizontal: 12,
    marginTop: 10,
    paddingHorizontal: 12,
    paddingVertical: 12,
    borderRadius: 16,
    backgroundColor: theme.bgElevated,
    borderWidth: 1,
    borderColor: `${theme.primary}33`,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  disappearingIcon: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: `${theme.primary}14`,
  },
  disappearingTitle: { color: theme.text, fontWeight: "900", fontSize: 13 },
  disappearingText: { color: theme.textSecondary, fontSize: 11, marginTop: 3, lineHeight: 16 },
  callBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    marginHorizontal: 12,
    marginTop: 10,
    padding: 12,
    backgroundColor: theme.primary + "18",
    borderRadius: 16,
    borderWidth: 1,
    borderColor: theme.primary + "44",
  },
  callBannerTitle: { color: theme.text, fontWeight: "900", fontSize: 14 },
  callBannerMeta: { color: theme.textSecondary, fontSize: 12, marginTop: 2 },
  callBannerActions: { flexDirection: "row", alignItems: "center", gap: 8 },
  callAcceptBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: theme.success,
  },
  callDeclineBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: theme.bgSurface,
    borderWidth: 1,
    borderColor: theme.border,
  },
  callJoinBtn: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 999,
    backgroundColor: theme.primary,
  },
  callJoinText: { color: "#fff", fontWeight: "900", fontSize: 12 },
  loadOlderBtn: {
    alignSelf: "center",
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 999,
    backgroundColor: theme.bgSurface,
    borderWidth: 1,
    borderColor: theme.border,
    marginBottom: 12,
  },
  loadOlderText: { color: theme.primary, fontWeight: "800", fontSize: 12 },
  historyHint: { color: theme.textMuted, textAlign: "center", fontSize: 12, marginBottom: 12 },
  bubble: { maxWidth: "82%", padding: 10, borderRadius: 14, marginBottom: 8 },
  bubbleMine: { alignSelf: "flex-end", backgroundColor: theme.primary },
  bubbleOther: {
    alignSelf: "flex-start",
    backgroundColor: theme.bgSurface,
    borderWidth: 1,
    borderColor: theme.border,
  },
  bubbleHighlighted: {
    borderColor: theme.warning,
    shadowColor: theme.warning,
    shadowOpacity: 0.2,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 0 },
    elevation: 3,
  },
  senderName: { color: theme.warning, fontSize: 11, fontWeight: "800", marginBottom: 2 },
  bubbleText: { color: theme.text, fontSize: 14, lineHeight: 19 },
  deletedText: { fontStyle: "italic", opacity: 0.8 },
  bubbleTime: { color: theme.textMuted, fontSize: 10, marginTop: 4 },
  messageMeta: { flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "flex-end" },
  seenText: { color: "#ffffff99", fontSize: 10, fontWeight: "700" },
  replyPreviewBubble: {
    borderLeftWidth: 3,
    borderLeftColor: theme.warning,
    paddingLeft: 8,
    marginBottom: 8,
  },
  replyPreviewName: { color: theme.warning, fontSize: 11, fontWeight: "800" },
  replyPreviewText: { color: theme.textSecondary, fontSize: 12 },
  forwardedLabel: { color: theme.warning, fontSize: 11, fontWeight: "800", marginBottom: 6 },
  sharedCard: {
    flexDirection: "row",
    gap: 10,
    borderRadius: 12,
    padding: 10,
    backgroundColor: "rgba(255,255,255,0.08)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.14)",
    marginBottom: 8,
  },
  sharedThumb: { width: 52, height: 52, borderRadius: 10, backgroundColor: theme.bgSurface },
  sharedLabel: { color: theme.warning, fontSize: 10, fontWeight: "800", letterSpacing: 1.1, textTransform: "uppercase" },
  sharedTitle: { color: theme.text, fontSize: 13, fontWeight: "800", marginTop: 4 },
  sharedSubtitle: { color: theme.textSecondary, fontSize: 12, marginTop: 3, lineHeight: 16 },
  groupLabel: {
    color: theme.textSecondary,
    fontSize: 10,
    fontWeight: "800",
    letterSpacing: 0.8,
    textTransform: "uppercase",
    marginBottom: 8,
  },
  groupLabelMine: { color: "#ffffffcc" },
  imageWrap: { marginTop: 8 },
  messageImage: { width: 220, height: 220, borderRadius: 12, backgroundColor: theme.bg },
  mediaGroupGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
    width: 220,
  },
  mediaGroupTile: {
    width: 107,
    height: 107,
    borderRadius: 12,
    overflow: "hidden",
    backgroundColor: theme.bg,
  },
  mediaGroupImage: {
    width: "100%",
    height: "100%",
  },
  mediaGroupPlaceholder: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(255,255,255,0.12)",
  },
  mediaGroupVideoBadge: {
    position: "absolute",
    right: 8,
    bottom: 8,
    width: 26,
    height: 26,
    borderRadius: 13,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(0,0,0,0.55)",
  },
  mediaGroupMoreOverlay: {
    ...StyleSheet.absoluteFillObject,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(0,0,0,0.48)",
  },
  mediaGroupMoreText: {
    color: "#fff",
    fontSize: 24,
    fontWeight: "900",
  },
  fileCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    borderRadius: 12,
    padding: 10,
    marginTop: 8,
    backgroundColor: "rgba(255,255,255,0.08)",
  },
  fileGroupStack: {
    gap: 8,
  },
  fileGroupItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    borderRadius: 12,
    padding: 10,
    backgroundColor: "rgba(255,255,255,0.08)",
  },
  fileGroupMore: {
    alignSelf: "flex-start",
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: "rgba(255,255,255,0.08)",
  },
  fileGroupMoreMine: {
    backgroundColor: "rgba(255,255,255,0.16)",
  },
  fileGroupMoreText: {
    color: theme.textSecondary,
    fontSize: 11,
    fontWeight: "800",
  },
  fileGroupMoreTextMine: {
    color: "#ffffffcc",
  },
  fileName: { fontWeight: "700", fontSize: 13 },
  fileMeta: { fontSize: 11, marginTop: 2 },
  audioCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    borderRadius: 18,
    paddingHorizontal: 8,
    paddingVertical: 8,
    marginTop: 8,
    minWidth: 220,
    backgroundColor: "rgba(255,255,255,0.04)",
  },
  audioPlayBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(255,255,255,0.14)",
  },
  audioRateBtn: {
    minWidth: 34,
    height: 22,
    borderRadius: 999,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 6,
    backgroundColor: "rgba(255,255,255,0.14)",
  },
  audioRateText: { fontSize: 11, fontWeight: "900" },
  audioWaveRow: {
    height: 30,
    marginTop: 2,
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
    overflow: "visible",
  },
  audioWaveBar: { width: 3, borderRadius: 999 },
  audioKnob: {
    position: "absolute",
    top: 9,
    marginLeft: -5,
    width: 10,
    height: 10,
    borderRadius: 5,
    borderWidth: 1.5,
    borderColor: "rgba(0,0,0,0.08)",
  },
  audioMetaRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginTop: 6,
  },
  audioDurationRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  audioDurationText: { fontWeight: "700" },
  actionTray: {
    flexDirection: "row",
    gap: 10,
    paddingHorizontal: 12,
    paddingTop: 8,
    flexWrap: "wrap",
    alignItems: "center",
  },
  actionDismissBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: theme.bgSurface,
    borderWidth: 1,
    borderColor: theme.border,
  },
  actionBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: theme.bgSurface,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: theme.border,
  },
  actionBtnText: { color: theme.text, fontWeight: "700" },
  radialBackdrop: {
    flex: 1,
    backgroundColor: "rgba(35,31,32,0.18)",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 24,
  },
  radialMenuWrap: {
    width: 250,
    height: 250,
    alignItems: "center",
    justifyContent: "center",
  },
  radialCenterCard: {
    width: 148,
    minHeight: 98,
    borderRadius: 24,
    backgroundColor: theme.bgElevated,
    borderWidth: 1,
    borderColor: theme.border,
    paddingHorizontal: 16,
    paddingVertical: 16,
    justifyContent: "center",
    shadowColor: theme.cardShadow,
    shadowOpacity: 0.22,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 10 },
    elevation: 8,
  },
  radialCenterName: { color: theme.text, fontSize: 12, fontWeight: "900", marginBottom: 6 },
  radialCenterText: { color: theme.textSecondary, fontSize: 12, lineHeight: 18 },
  radialDismiss: {
    position: "absolute",
    top: 10,
    right: 10,
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: theme.bgSurface,
  },
  radialActionWrap: {
    position: "absolute",
    alignItems: "center",
    gap: 6,
  },
  radialActionBtn: {
    width: 54,
    height: 54,
    borderRadius: 27,
    alignItems: "center",
    justifyContent: "center",
    shadowColor: "rgba(35,31,32,0.2)",
    shadowOpacity: 0.24,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 8 },
    elevation: 6,
  },
  radialActionLabel: {
    color: theme.text,
    fontSize: 11,
    fontWeight: "800",
    backgroundColor: theme.bgElevated,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 999,
    overflow: "hidden",
  },
  radialTop: { top: 0 },
  radialRight: { right: 4, top: 88 },
  radialBottom: { bottom: 0 },
  radialLeft: { left: 4, top: 88 },
  composerShell: {
    backgroundColor: theme.bgElevated,
    borderTopWidth: 1,
    borderTopColor: theme.border,
    paddingTop: 8,
  },
  replyComposer: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    marginHorizontal: 12,
    marginBottom: 8,
    padding: 10,
    borderRadius: 12,
    backgroundColor: theme.bgSurface,
    borderWidth: 1,
    borderColor: theme.border,
  },
  replyLabel: { color: theme.warning, fontSize: 11, fontWeight: "800" },
  replyText: { color: theme.textSecondary, fontSize: 12, marginTop: 2 },
  attachmentStrip: { paddingHorizontal: 12, paddingBottom: 8, gap: 8 },
  attachmentChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: theme.bgSurface,
    borderRadius: 14,
    padding: 8,
    minWidth: 180,
    borderWidth: 1,
    borderColor: theme.border,
  },
  attachmentThumb: { width: 44, height: 44, borderRadius: 10 },
  viewOnceToggle: {
    width: 26,
    height: 26,
    borderRadius: 13,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: theme.bgElevated,
    borderWidth: 1,
    borderColor: theme.border,
  },
  viewOnceToggleActive: {
    backgroundColor: theme.primary,
    borderColor: theme.primary,
  },
  attachmentIcon: {
    width: 44,
    height: 44,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: theme.bgElevated,
  },
  attachmentName: { color: theme.text, fontWeight: "700", fontSize: 12 },
  attachmentMeta: { color: theme.textSecondary, fontSize: 10, marginTop: 2 },
  mentionRow: { paddingHorizontal: 12, paddingBottom: 8, gap: 8 },
  mentionChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: theme.bgSurface,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderWidth: 1,
    borderColor: theme.border,
  },
  mentionAvatar: { width: 22, height: 22, borderRadius: 11 },
  mentionName: { color: theme.text, fontWeight: "700", fontSize: 12 },
  emojiBar: { paddingHorizontal: 12, paddingBottom: 8, gap: 8 },
  emojiBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: theme.bgSurface,
  },
  emoji: { fontSize: 18 },
  mediaViewerBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.94)",
    alignItems: "center",
    justifyContent: "center",
    padding: 16,
  },
  mediaViewerClose: {
    position: "absolute",
    top: 54,
    right: 18,
    zIndex: 2,
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(255,255,255,0.08)",
  },
  mediaViewerImage: { width: "100%", height: "82%" },
  mediaViewerVideo: { width: "100%", height: "82%" },
  viewOnceBadge: {
    position: "absolute",
    left: 20,
    bottom: 30,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: "rgba(0,0,0,0.42)",
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  viewOnceBadgeText: { color: "#fff", fontSize: 12, fontWeight: "900", letterSpacing: 0.8 },
  inlineViewOnceBadge: {
    position: "absolute",
    right: 8,
    bottom: 8,
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: "rgba(0,0,0,0.55)",
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
  inlineViewOnceText: { color: "#fff", fontSize: 10, fontWeight: "900", letterSpacing: 0.8 },
  viewOncePlaceholder: {
    marginTop: 8,
    borderRadius: 12,
    padding: 16,
    backgroundColor: "rgba(255,255,255,0.08)",
    alignItems: "center",
  },
  viewOncePlaceholderTitle: { fontSize: 13, fontWeight: "800", marginTop: 8 },
  viewOncePlaceholderText: { fontSize: 11, marginTop: 4, textAlign: "center" },
  recordingRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    marginHorizontal: 12,
    marginBottom: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 14,
    backgroundColor: theme.bgSurface,
    borderWidth: 1,
    borderColor: theme.border,
  },
  recordingPulse: { width: 10, height: 10, borderRadius: 5, backgroundColor: theme.primary },
  recordingText: { flex: 1, color: theme.text, fontWeight: "700" },
  recordingHint: { color: theme.textSecondary, fontSize: 11, marginTop: 2 },
  inputRow: {
    flexDirection: "row",
    alignItems: "flex-end",
    paddingHorizontal: 10,
    paddingBottom: 10,
    gap: 8,
  },
  toolBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: theme.bgSurface,
    borderWidth: 1,
    borderColor: theme.border,
  },
  recordingBtn: { backgroundColor: theme.primary, borderColor: theme.primary },
  pauseBtn: { backgroundColor: theme.secondary, borderColor: theme.secondary },
  input: {
    flex: 1,
    backgroundColor: theme.bgSurface,
    color: theme.text,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 22,
    maxHeight: 100,
    borderWidth: 1,
    borderColor: theme.border,
  },
  recordingComposerPill: {
    flex: 1,
    minHeight: 44,
    borderRadius: 22,
    backgroundColor: theme.bgSurface,
    borderWidth: 1,
    borderColor: theme.border,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 14,
  },
  recordingComposerText: { color: theme.text, fontWeight: "800", fontSize: 13 },
  sendBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: theme.primary,
    alignItems: "center",
    justifyContent: "center",
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.45)",
    justifyContent: "flex-end",
  },
  modalCard: {
    backgroundColor: theme.bgElevated,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 16,
    maxHeight: "70%",
  },
  modalTitle: { color: theme.text, fontWeight: "900", fontSize: 18, marginBottom: 12 },
  infoBlock: { marginBottom: 14 },
  infoLabel: { color: theme.textSecondary, fontSize: 12, fontWeight: "800", marginBottom: 6, textTransform: "uppercase" },
  infoValue: { color: theme.text, fontSize: 14, lineHeight: 20 },
  forwardInput: {
    backgroundColor: theme.bgSurface,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: theme.border,
    color: theme.text,
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginBottom: 12,
  },
  forwardRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: theme.borderMuted,
  },
  forwardAvatar: { width: 42, height: 42, borderRadius: 21 },
  forwardName: { color: theme.text, fontWeight: "700" },
  forwardMeta: { color: theme.textSecondary, fontSize: 12, marginTop: 2 },
});
