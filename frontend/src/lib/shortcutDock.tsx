import AsyncStorage from "@react-native-async-storage/async-storage";
import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { Ionicons } from "@expo/vector-icons";
import type { User } from "./api";

export type ShortcutPresetId =
  | "create-click"
  | "create-clip"
  | "create-article"
  | "create-moment"
  | "stage-invite"
  | "new-message"
  | "chat-inbox"
  | "my-profile"
  | "feed"
  | "clips"
  | "stage"
  | "discover"
  | "metrics"
  | "workouts"
  | "saved"
  | "activity"
  | "settings"
  | "edit-profile"
  | "lives"
  | "new-community";

export type ShortcutSlot =
  | { type: "preset"; presetId: ShortcutPresetId }
  | { type: "custom"; label: string; icon: string; path: string };

export type ResolvedShortcut = {
  label: string;
  icon: string;
  description: string;
  path: string;
};

export const SHORTCUT_ICON_CHOICES = [
  "add",
  "flash",
  "play",
  "trophy",
  "chatbubble-ellipses",
  "person",
  "compass",
  "settings",
  "radio",
  "images",
  "barbell",
  "bookmark",
] as const;

type ShortcutPreset = {
  id: ShortcutPresetId;
  label: string;
  icon: string;
  description: string;
  path: string;
};

export const SHORTCUT_PRESETS: ShortcutPreset[] = [
  { id: "create-click", label: "Create Click", icon: "add", description: "Publish a new click.", path: "/post/create?type=post" },
  { id: "create-clip", label: "Create Clip", icon: "play", description: "Publish a short-form clip.", path: "/post/create?type=reel" },
  { id: "create-article", label: "Write Article", icon: "document-text", description: "Draft a long-form article.", path: "/post/create?type=article" },
  { id: "create-moment", label: "Create Moment", icon: "sparkles", description: "Share a moment-style update.", path: "/post/create?type=story" },
  { id: "stage-invite", label: "Stage Invite", icon: "trophy", description: "Invite someone to a stage battle.", path: "/stage/invite" },
  { id: "new-message", label: "New Message", icon: "chatbubble-ellipses", description: "Start a new conversation.", path: "/chat/new" },
  { id: "chat-inbox", label: "Chat Inbox", icon: "mail", description: "Jump to your inbox.", path: "/(tabs)/chat" },
  { id: "my-profile", label: "My Profile", icon: "person", description: "Open your profile page.", path: "/(tabs)/profile" },
  { id: "feed", label: "Feed", icon: "flash", description: "Return to the main feed.", path: "/(tabs)/home" },
  { id: "clips", label: "Clips", icon: "play-circle", description: "Open the clips tab.", path: "/(tabs)/reels" },
  { id: "stage", label: "Stage", icon: "podium", description: "Open the stage dashboard.", path: "/(tabs)/stage" },
  { id: "discover", label: "Discover", icon: "compass", description: "Explore people and challenges.", path: "/discover" },
  { id: "metrics", label: "Metrics", icon: "analytics", description: "Review body and performance metrics.", path: "/metrics" },
  { id: "workouts", label: "Workouts", icon: "barbell", description: "Open training logs and plans.", path: "/workouts" },
  { id: "saved", label: "Saved", icon: "bookmark", description: "Open your saved collection.", path: "/saved" },
  { id: "activity", label: "Activity", icon: "notifications", description: "Review account activity.", path: "/activity" },
  { id: "settings", label: "Control Hub", icon: "settings", description: "Open settings and controls.", path: "/settings" },
  { id: "edit-profile", label: "Edit Profile", icon: "create", description: "Update your profile details.", path: "/edit-profile" },
  { id: "lives", label: "Lives", icon: "radio", description: "Browse active live sessions.", path: "/live" },
  { id: "new-community", label: "New Community", icon: "people", description: "Start a new community space.", path: "/communities/new" },
];

export const DEFAULT_SHORTCUT_SLOTS: ShortcutSlot[] = [
  { type: "preset", presetId: "create-click" },
  { type: "preset", presetId: "create-clip" },
  { type: "preset", presetId: "stage-invite" },
  { type: "preset", presetId: "new-message" },
];

function normalizeShortcutIcon(icon?: string) {
  if (!icon) return "flash";
  return icon in Ionicons.glyphMap ? icon : "flash";
}

type ShortcutDockContextValue = {
  slots: ShortcutSlot[];
  ready: boolean;
  updateSlot: (index: number, slot: ShortcutSlot) => Promise<void>;
  resetToDefaults: () => Promise<void>;
};

const ShortcutDockContext = createContext<ShortcutDockContextValue | null>(null);

function storageKeyForUser(userId?: string) {
  return `shortcut_dock:v1:${userId ?? "guest"}`;
}

export function resolveShortcutSlot(slot: ShortcutSlot, _user?: User | null): ResolvedShortcut {
  if (slot.type === "custom") {
    return {
      label: slot.label.trim() || "Custom",
      icon: normalizeShortcutIcon(slot.icon.trim()),
      description: slot.path.trim() || "Custom route",
      path: slot.path.trim(),
    };
  }

  const preset = SHORTCUT_PRESETS.find((item) => item.id === slot.presetId) ?? SHORTCUT_PRESETS[0];
  return {
    label: preset.label,
    icon: normalizeShortcutIcon(preset.icon),
    description: preset.description,
    path: preset.path,
  };
}

export function ShortcutDockProvider({
  children,
  userId,
}: {
  children: React.ReactNode;
  userId?: string;
}) {
  const [slots, setSlots] = useState<ShortcutSlot[]>(DEFAULT_SHORTCUT_SLOTS);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setReady(false);
    (async () => {
      try {
        const raw = await AsyncStorage.getItem(storageKeyForUser(userId));
        if (cancelled) return;
        if (!raw) {
          setSlots(DEFAULT_SHORTCUT_SLOTS);
          return;
        }
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length === 4) {
          setSlots(parsed);
        } else {
          setSlots(DEFAULT_SHORTCUT_SLOTS);
        }
      } catch {
        if (!cancelled) {
          setSlots(DEFAULT_SHORTCUT_SLOTS);
        }
      } finally {
        if (!cancelled) {
          setReady(true);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [userId]);

  const persist = useCallback(
    async (next: ShortcutSlot[]) => {
      setSlots(next);
      await AsyncStorage.setItem(storageKeyForUser(userId), JSON.stringify(next));
    },
    [userId]
  );

  const updateSlot = useCallback(
    async (index: number, slot: ShortcutSlot) => {
      const next = slots.map((item, itemIndex) => (itemIndex === index ? slot : item));
      await persist(next);
    },
    [persist, slots]
  );

  const resetToDefaults = useCallback(async () => {
    await persist(DEFAULT_SHORTCUT_SLOTS);
  }, [persist]);

  const value = useMemo(
    () => ({
      slots,
      ready,
      updateSlot,
      resetToDefaults,
    }),
    [slots, ready, updateSlot, resetToDefaults]
  );

  return <ShortcutDockContext.Provider value={value}>{children}</ShortcutDockContext.Provider>;
}

export function useShortcutDock() {
  const ctx = useContext(ShortcutDockContext);
  if (!ctx) {
    throw new Error("useShortcutDock must be used within ShortcutDockProvider");
  }
  return ctx;
}
