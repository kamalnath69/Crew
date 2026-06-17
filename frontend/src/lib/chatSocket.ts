import { useEffect, useRef } from "react";
import { useAppDispatch } from "../store/hooks";
import { apiSlice } from "../store/apiSlice";
import { ChatMessage, ChatSocketEvent, WS_BASE_URL, tokenStore } from "./api";
import {
  loadCachedMessages,
  mergeCachedMessage,
  markCachedChatRead,
  saveCachedMessages,
  touchCachedChatFromMessage,
} from "./chatCache";

type Handlers = {
  onTyping?: (userId: string, isTyping: boolean) => void;
  onPresence?: (onlineUserIds: string[]) => void;
  onChatUpdated?: () => void;
  onCallUpdated?: () => void;
};

function appendMessage(messages: ChatMessage[], incoming: ChatMessage) {
  if (messages.some((message) => message.message_id === incoming.message_id)) {
    return messages.map((message) => (message.message_id === incoming.message_id ? incoming : message));
  }
  return [...messages, incoming].sort(
    (left, right) => new Date(left.created_at).getTime() - new Date(right.created_at).getTime()
  );
}

function updateMessage(messages: ChatMessage[], incoming: ChatMessage) {
  return messages.map((message) => (message.message_id === incoming.message_id ? incoming : message));
}

export function useChatSocket(chatId: string, handlers: Handlers = {}, currentUserId?: string) {
  const dispatch = useAppDispatch();
  const socketRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const typingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reconnectAttemptsRef = useRef(0);
  const openedOnceRef = useRef(false);
  const handlersRef = useRef(handlers);

  useEffect(() => {
    handlersRef.current = handlers;
  }, [handlers]);

  useEffect(() => {
    if (!chatId || !WS_BASE_URL) {
      return;
    }

    let cancelled = false;

    const connect = async () => {
      const token = await tokenStore.get();
      if (!token || cancelled) {
        return;
      }

      const socket = new WebSocket(`${WS_BASE_URL}/api/ws/chats/${chatId}?token=${encodeURIComponent(token)}`);
      socketRef.current = socket;

      socket.onopen = () => {
        openedOnceRef.current = true;
        reconnectAttemptsRef.current = 0;
      };

      socket.onmessage = (event) => {
        const payload = JSON.parse(event.data) as ChatSocketEvent;
        if (payload.type === "message.created") {
          dispatch(
            apiSlice.util.updateQueryData("getChatMessages", chatId, (draft) => {
              draft.items = appendMessage([...draft.items], payload.message);
            })
          );
          void mergeCachedMessage(chatId, payload.message, currentUserId);
          dispatch(apiSlice.util.invalidateTags([{ type: "Chat", id: "LIST" }, { type: "Chat", id: chatId }]));
        } else if (payload.type === "message.updated") {
          dispatch(
            apiSlice.util.updateQueryData("getChatMessages", chatId, (draft) => {
              draft.items = updateMessage([...draft.items], payload.message);
            })
          );
          void (async () => {
            const current = await loadCachedMessages(chatId, currentUserId);
            await saveCachedMessages(chatId, updateMessage(current, payload.message), currentUserId);
            await touchCachedChatFromMessage(chatId, payload.message, currentUserId);
          })();
          dispatch(apiSlice.util.invalidateTags([{ type: "Chat", id: "LIST" }, { type: "Chat", id: chatId }]));
        } else if (payload.type === "message.read") {
          dispatch(
            apiSlice.util.updateQueryData("getChatMessages", chatId, (draft) => {
              draft.items.forEach((message) => {
                const shouldMark =
                  payload.message_ids.length === 0 || payload.message_ids.includes(message.message_id);
                if (shouldMark && !message.read_by.includes(payload.user_id)) {
                  message.read_by.push(payload.user_id);
                }
              });
            })
          );
          void (async () => {
            const current = await loadCachedMessages(chatId, currentUserId);
            const updated = current.map((message) => {
              const shouldMark =
                payload.message_ids.length === 0 || payload.message_ids.includes(message.message_id);
              if (!shouldMark || message.read_by.includes(payload.user_id)) {
                return message;
              }
              return {
                ...message,
                read_by: [...message.read_by, payload.user_id],
              };
            });
            await saveCachedMessages(chatId, updated, currentUserId);
            if (payload.user_id === currentUserId) {
              await markCachedChatRead(chatId, currentUserId);
            }
          })();
        } else if (payload.type === "message.delivered") {
          dispatch(
            apiSlice.util.updateQueryData("getChatMessages", chatId, (draft) => {
              draft.items.forEach((message) => {
                const shouldMark =
                  payload.message_ids.length === 0 || payload.message_ids.includes(message.message_id);
                if (shouldMark && !(message.delivered_by ?? []).includes(payload.user_id)) {
                  message.delivered_by = [...(message.delivered_by ?? []), payload.user_id];
                }
              });
            })
          );
          void (async () => {
            const current = await loadCachedMessages(chatId, currentUserId);
            const updated = current.map((message) => {
              const shouldMark =
                payload.message_ids.length === 0 || payload.message_ids.includes(message.message_id);
              if (!shouldMark || (message.delivered_by ?? []).includes(payload.user_id)) {
                return message;
              }
              return {
                ...message,
                delivered_by: [...(message.delivered_by ?? []), payload.user_id],
              };
            });
            await saveCachedMessages(chatId, updated, currentUserId);
          })();
        } else if (payload.type === "typing") {
          handlersRef.current.onTyping?.(payload.user_id, payload.is_typing);
        } else if (payload.type === "chat.updated") {
          dispatch(apiSlice.util.invalidateTags([{ type: "Chat", id: "LIST" }, { type: "Chat", id: chatId }]));
          handlersRef.current.onChatUpdated?.();
        } else if (payload.type === "call.created" || payload.type === "call.updated") {
          dispatch(apiSlice.util.invalidateTags([{ type: "Chat", id: `${chatId}:call` }]));
          handlersRef.current.onCallUpdated?.();
        } else if (
          payload.type === "presence.state" ||
          payload.type === "presence.joined" ||
          payload.type === "presence.left"
        ) {
          handlersRef.current.onPresence?.(payload.online_user_ids);
        }
      };

      socket.onclose = () => {
        if (cancelled) {
          return;
        }
        reconnectAttemptsRef.current += 1;
        const delay = Math.min(15000, 1500 * 2 ** Math.min(reconnectAttemptsRef.current - 1, 3));
        if (!openedOnceRef.current && reconnectAttemptsRef.current >= 5) {
          return;
        }
        reconnectTimerRef.current = setTimeout(connect, delay);
      };
    };

    connect();

    return () => {
      cancelled = true;
      reconnectAttemptsRef.current = 0;
      openedOnceRef.current = false;
      if (reconnectTimerRef.current) {
        clearTimeout(reconnectTimerRef.current);
      }
      if (typingTimeoutRef.current) {
        clearTimeout(typingTimeoutRef.current);
      }
      socketRef.current?.close();
      socketRef.current = null;
    };
  }, [chatId, currentUserId, dispatch]);

  const sendTyping = (isTyping: boolean) => {
    const socket = socketRef.current;
    if (!socket || socket.readyState !== WebSocket.OPEN) {
      return;
    }
    socket.send(JSON.stringify({ type: "typing", is_typing: isTyping }));
  };

  const queueTypingHeartbeat = () => {
    sendTyping(true);
    if (typingTimeoutRef.current) {
      clearTimeout(typingTimeoutRef.current);
    }
    typingTimeoutRef.current = setTimeout(() => sendTyping(false), 1200);
  };

  const sendRead = (messageIds: string[]) => {
    const socket = socketRef.current;
    if (!socket || socket.readyState !== WebSocket.OPEN) {
      return;
    }
    socket.send(JSON.stringify({ type: "read", message_ids: messageIds }));
  };

  return {
    sendRead,
    sendTyping,
    queueTypingHeartbeat,
  };
}
