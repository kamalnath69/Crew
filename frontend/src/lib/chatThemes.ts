import { theme } from "../theme";

export type ChatThemeDefinition = {
  key: string;
  label: string;
  accent: string;
  bubble: string;
  canvas: string;
};

export const CHAT_THEMES: ChatThemeDefinition[] = [
  { key: "default", label: "Crew", accent: theme.primary, bubble: theme.primary, canvas: theme.bg },
  { key: "sky", label: "Sky", accent: theme.secondary, bubble: "#5bb6e6", canvas: "#fbfeff" },
  { key: "mint", label: "Mint", accent: theme.success, bubble: "#67c8b1", canvas: "#f7fffc" },
  { key: "gold", label: "Gold", accent: theme.warning, bubble: "#f4c95d", canvas: "#fffdf7" },
  { key: "rose", label: "Rose", accent: "#d56a7d", bubble: "#d56a7d", canvas: "#fff9fb" },
  { key: "dusk", label: "Dusk", accent: "#7a6cf0", bubble: "#7a6cf0", canvas: "#fbfaff" },
];

export function getChatTheme(themeKey?: string | null): ChatThemeDefinition {
  return CHAT_THEMES.find((entry) => entry.key === themeKey) ?? CHAT_THEMES[0];
}
