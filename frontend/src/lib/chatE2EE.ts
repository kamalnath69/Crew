import * as SecureStore from "expo-secure-store";
import nacl from "tweetnacl";
import { Buffer } from "buffer";
import { api, Chat, ChatMessage, User } from "./api";

type ChatKeyPair = {
  publicKey: string;
  secretKey: string;
};

type EncryptedDmPayload = {
  scheme: "nacl_box_v1";
  sender_public_key: string;
  recipient_user_id: string;
  recipient_nonce: string;
  recipient_ciphertext: string;
  sender_nonce: string;
  sender_ciphertext: string;
};

let cachedKeyPair: ChatKeyPair | null = null;
let cachedKeyUserId: string | null = null;

function keyNames(userId: string) {
  return {
    publicKey: `chat_e2ee_public_${userId}`,
    secretKey: `chat_e2ee_secret_${userId}`,
  };
}

function encodeBase64(value: Uint8Array) {
  return Buffer.from(value).toString("base64");
}

function decodeBase64(value: string) {
  return new Uint8Array(Buffer.from(value, "base64"));
}

function encodeUtf8(value: string) {
  return new Uint8Array(Buffer.from(value, "utf8"));
}

function decodeUtf8(value: Uint8Array) {
  return Buffer.from(value).toString("utf8");
}

export async function ensureChatKeyPair(userId: string): Promise<ChatKeyPair> {
  if (cachedKeyPair && cachedKeyUserId === userId) {
    return cachedKeyPair;
  }

  const names = keyNames(userId);
  const [publicKey, secretKey] = await Promise.all([
    SecureStore.getItemAsync(names.publicKey),
    SecureStore.getItemAsync(names.secretKey),
  ]);

  if (publicKey && secretKey) {
    cachedKeyPair = { publicKey, secretKey };
    cachedKeyUserId = userId;
    return cachedKeyPair;
  }

  const generated = nacl.box.keyPair();
  const nextKeyPair = {
    publicKey: encodeBase64(generated.publicKey),
    secretKey: encodeBase64(generated.secretKey),
  };
  await Promise.all([
    SecureStore.setItemAsync(names.publicKey, nextKeyPair.publicKey),
    SecureStore.setItemAsync(names.secretKey, nextKeyPair.secretKey),
  ]);
  cachedKeyPair = nextKeyPair;
  cachedKeyUserId = userId;
  return nextKeyPair;
}

export async function ensurePublishedChatKey(user: User | null | undefined): Promise<ChatKeyPair | null> {
  if (!user?.user_id) return null;
  const names = keyNames(user.user_id);
  const [publicKey, secretKey] = await Promise.all([
    SecureStore.getItemAsync(names.publicKey),
    SecureStore.getItemAsync(names.secretKey),
  ]);

  if (publicKey && secretKey) {
    const localKeyPair = { publicKey, secretKey };
    cachedKeyPair = localKeyPair;
    cachedKeyUserId = user.user_id;
    if (!user.chat_public_key) {
      await api.post("/chat-security/public-key", { public_key: localKeyPair.publicKey });
      return localKeyPair;
    }
    if (user.chat_public_key === localKeyPair.publicKey) {
      return localKeyPair;
    }
    throw new Error("This device does not hold the active encrypted chat key for your account.");
  }

  if (user.chat_public_key) {
    throw new Error("Encrypted chat is already linked to another device. Recovery is not available yet.");
  }

  const generated = await ensureChatKeyPair(user.user_id);
  await api.post("/chat-security/public-key", { public_key: generated.publicKey });
  return generated;
}

export async function buildEncryptedDmPayload(args: {
  user: User;
  chat: Chat;
  text: string;
}): Promise<EncryptedDmPayload | null> {
  const trimmed = args.text.trim();
  if (!trimmed || args.chat.type !== "dm") return null;
  const recipient = args.chat.participants_data.find((participant) => participant.user_id !== args.user.user_id);
  if (!recipient?.chat_public_key) {
    throw new Error("Recipient has not enabled encrypted chat yet.");
  }

  const keyPair = await ensurePublishedChatKey(args.user);
  if (!keyPair) {
    throw new Error("Encrypted chat key is not available on this device.");
  }
  const senderPublicKey = decodeBase64(keyPair.publicKey);
  const senderSecretKey = decodeBase64(keyPair.secretKey);
  const recipientPublicKey = decodeBase64(recipient.chat_public_key);
  const messageBytes = encodeUtf8(trimmed);

  const recipientNonce = nacl.randomBytes(nacl.box.nonceLength);
  const recipientCiphertext = nacl.box(messageBytes, recipientNonce, recipientPublicKey, senderSecretKey);

  const senderNonce = nacl.randomBytes(nacl.box.nonceLength);
  const senderCiphertext = nacl.box(messageBytes, senderNonce, senderPublicKey, senderSecretKey);

  return {
    scheme: "nacl_box_v1",
    sender_public_key: keyPair.publicKey,
    recipient_user_id: recipient.user_id,
    recipient_nonce: encodeBase64(recipientNonce),
    recipient_ciphertext: encodeBase64(recipientCiphertext),
    sender_nonce: encodeBase64(senderNonce),
    sender_ciphertext: encodeBase64(senderCiphertext),
  };
}

export function decryptDmMessageText(
  message: ChatMessage,
  currentUserId: string,
  keyPair: ChatKeyPair | null
): string {
  if (!message.e2ee_enabled) {
    return message.text;
  }
  if (!keyPair || !message.e2ee_payload) {
    return "Encrypted message";
  }

  try {
    const payload = message.e2ee_payload as EncryptedDmPayload;
    const secretKey = decodeBase64(keyPair.secretKey);
    const peerPublicKey = decodeBase64(payload.sender_public_key);
    const isSender = message.sender_id === currentUserId;
    const opened = nacl.box.open(
      decodeBase64(isSender ? payload.sender_ciphertext : payload.recipient_ciphertext),
      decodeBase64(isSender ? payload.sender_nonce : payload.recipient_nonce),
      peerPublicKey,
      secretKey
    );
    if (!opened) {
      return "Encrypted message";
    }
    return decodeUtf8(opened);
  } catch {
    return "Encrypted message";
  }
}

export function applyDmDecryption(
  messages: ChatMessage[],
  currentUserId: string | undefined,
  keyPair: ChatKeyPair | null
) {
  if (!currentUserId) return messages;
  return messages.map((message) => ({
    ...message,
    text: decryptDmMessageText(message, currentUserId, keyPair),
  }));
}
