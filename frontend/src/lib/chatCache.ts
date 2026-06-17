import AsyncStorage from "@react-native-async-storage/async-storage";
import type { Chat, ChatMessage } from "./api";
import { formatCompactCount, parseCompactCount } from "./counts";

const CHAT_LIST_KEY_PREFIX = "crew_cache_chats";
const CHAT_MESSAGES_KEY_PREFIX = "crew_cache_chat_messages";
const MAX_CACHED_CHATS = 200;
const MAX_CACHED_MESSAGES = 2000;

type CachedMessageMap = Record<string, ChatMessage[]>;

function scopedKey(prefix: string, userId?: string) {
  return `${prefix}:${userId ?? "global"}`;
}

function sortChats(chats: Chat[]) {
  return [...chats].sort(
    (left, right) =>
      new Date(right.last_message_at ?? 0).getTime() - new Date(left.last_message_at ?? 0).getTime()
  );
}

function dedupeChats(chats: Chat[]) {
  const map = new Map<string, Chat>();
  chats.forEach((chat) => {
    map.set(chat.chat_id, chat);
  });
  return sortChats([...map.values()]).slice(0, MAX_CACHED_CHATS);
}

function trimMessages(messages: ChatMessage[]) {
  return [...messages]
    .sort((left, right) => new Date(left.created_at).getTime() - new Date(right.created_at).getTime())
    .slice(-MAX_CACHED_MESSAGES);
}

function mergeMessageLists(current: ChatMessage[], incoming: ChatMessage[]) {
  const map = new Map<string, ChatMessage>();
  [...current, ...incoming].forEach((message) => {
    map.set(message.message_id, message);
  });
  return trimMessages([...map.values()]);
}

function summarizeMessage(message: ChatMessage) {
  if (message.deleted_for_everyone || message.is_deleted) return "Message deleted";
  if (message.shared_preview) {
    return message.shared_preview.kind === "post" ? "Shared a click" : "Shared a profile";
  }
  if (message.text?.trim()) return message.text.trim().slice(0, 120);
  const primary = message.attachments?.[0];
  if (primary) {
    if (primary.kind === "image") return "Sent a photo";
    if (primary.kind === "video") return "Sent a video";
    if (primary.kind === "audio") return "Sent a voice note";
    return `Sent ${primary.name || "a file"}`;
  }
  if (message.media_url) return "Sent media";
  return "New message";
}

export async function loadCachedChats(userId?: string): Promise<Chat[]> {
  try {
    const raw = await AsyncStorage.getItem(scopedKey(CHAT_LIST_KEY_PREFIX, userId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? dedupeChats(parsed) : [];
  } catch {
    return [];
  }
}

export async function saveCachedChats(chats: Chat[], userId?: string): Promise<void> {
  try {
    await AsyncStorage.setItem(
      scopedKey(CHAT_LIST_KEY_PREFIX, userId),
      JSON.stringify(dedupeChats(chats))
    );
  } catch {}
}

export async function upsertCachedChat(chat: Chat, userId?: string): Promise<void> {
  const current = await loadCachedChats(userId);
  await saveCachedChats(
    current.some((item) => item.chat_id === chat.chat_id)
      ? current.map((item) => (item.chat_id === chat.chat_id ? chat : item))
      : [chat, ...current],
    userId
  );
}

export async function touchCachedChatFromMessage(
  chatId: string,
  incoming: ChatMessage,
  viewerUserId?: string
): Promise<void> {
  const current = await loadCachedChats(viewerUserId);
  if (!current.length) return;
  const next = current.map((chat) => {
    if (chat.chat_id !== chatId) return chat;
    const mine = viewerUserId && incoming.sender_id === viewerUserId;
    const isReadByViewer = viewerUserId ? incoming.read_by.includes(viewerUserId) : false;
    return {
      ...chat,
      last_message: summarizeMessage(incoming),
      last_message_at: incoming.created_at,
      unread_count: mine || isReadByViewer ? chat.unread_count : formatCompactCount(parseCompactCount(chat.unread_count) + 1),
    };
  });
  await saveCachedChats(next, viewerUserId);
}

export async function markCachedChatRead(chatId: string, userId?: string): Promise<void> {
  const current = await loadCachedChats(userId);
  if (!current.length) return;
  await saveCachedChats(
    current.map((chat) => (chat.chat_id === chatId ? { ...chat, unread_count: "0" } : chat)),
    userId
  );
}

export async function loadCachedMessages(chatId: string, userId?: string): Promise<ChatMessage[]> {
  try {
    const raw = await AsyncStorage.getItem(scopedKey(CHAT_MESSAGES_KEY_PREFIX, userId));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as CachedMessageMap;
    return Array.isArray(parsed?.[chatId]) ? trimMessages(parsed[chatId]) : [];
  } catch {
    return [];
  }
}

export async function saveCachedMessages(chatId: string, messages: ChatMessage[], userId?: string): Promise<void> {
  try {
    const raw = await AsyncStorage.getItem(scopedKey(CHAT_MESSAGES_KEY_PREFIX, userId));
    const parsed = raw ? (JSON.parse(raw) as CachedMessageMap) : {};
    parsed[chatId] = trimMessages(messages);
    const limitedEntries = Object.entries(parsed).slice(-MAX_CACHED_CHATS);
    await AsyncStorage.setItem(
      scopedKey(CHAT_MESSAGES_KEY_PREFIX, userId),
      JSON.stringify(Object.fromEntries(limitedEntries))
    );
  } catch {}
}

export async function mergeCachedMessagesPage(
  chatId: string,
  incoming: ChatMessage[],
  userId?: string
): Promise<void> {
  const current = await loadCachedMessages(chatId, userId);
  await saveCachedMessages(chatId, mergeMessageLists(current, incoming), userId);
}

export async function mergeCachedMessage(
  chatId: string,
  incoming: ChatMessage,
  userId?: string
): Promise<void> {
  await mergeCachedMessagesPage(chatId, [incoming], userId);
  await touchCachedChatFromMessage(chatId, incoming, userId);
}

export async function clearCachedChatHistory(chatId: string, userId?: string): Promise<void> {
  await saveCachedMessages(chatId, [], userId);
  const current = await loadCachedChats(userId);
  if (!current.length) return;
  await saveCachedChats(
    current.map((chat) =>
      chat.chat_id === chatId
        ? {
            ...chat,
            last_message: null,
            unread_count: "0",
          }
        : chat
    ),
    userId
  );
}
