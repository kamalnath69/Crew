import { brandPalette } from "./brand";

export const theme = {
  bg: brandPalette.cream,
  bgElevated: brandPalette.paper,
  bgSurface: brandPalette.blush,
  border: brandPalette.line,
  borderMuted: "#f6e4e0",
  text: brandPalette.ink,
  textSecondary: brandPalette.inkSoft,
  textMuted: "#b09590",
  primary: brandPalette.coral,
  primaryStrong: brandPalette.coralStrong,
  secondary: brandPalette.sky,
  success: brandPalette.mint,
  warning: brandPalette.gold,
  cardShadow: "rgba(124, 70, 71, 0.12)",
  overlay: "rgba(35,31,32,0.16)",
  tierColors: {
    Beginner: brandPalette.sky,
    Intermediate: brandPalette.mint,
    Advanced: brandPalette.coral,
    Elite: brandPalette.gold,
  } as const,
  reactions: {
    thumbs_up: brandPalette.sky,
    heart: brandPalette.coral,
    fire: "#ff8b3d",
    beast_mode: brandPalette.coralStrong,
  } as const,
};

export const reactionMeta = [
  { key: "thumbs_up", icon: "thumbs-up", label: "Up", color: brandPalette.sky },
  { key: "heart", icon: "heart", label: "Heart", color: brandPalette.coral },
  { key: "fire", icon: "flame", label: "Fire", color: "#ff8b3d" },
  { key: "beast_mode", icon: "barbell", label: "Beast", color: brandPalette.coralStrong },
] as const;
