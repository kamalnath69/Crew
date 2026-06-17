import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Modal,
  PanResponder,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  Image,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Video, ResizeMode } from "expo-av";
import ViewShot from "react-native-view-shot";
import Svg, { Path } from "react-native-svg";
import { theme } from "../theme";

export type EditableMediaAsset = {
  uri: string;
  mediaType: "image" | "video";
  fileName?: string | null;
  mimeType?: string | null;
  durationMs?: number | null;
  aspectRatio?: number;
};

export type EditedMediaResult = {
  uri: string;
  mediaType: "image" | "video";
  fileName?: string | null;
  mimeType?: string | null;
  previewUri?: string | null;
  trimStartMs?: number;
  trimEndMs?: number | null;
};

type OverlayLayer = {
  id: string;
  type: "text" | "sticker";
  text: string;
  color: string;
  x: number;
  y: number;
};

type DrawingStroke = {
  id: string;
  color: string;
  path: string;
};

type ToolKey = "filter" | "text" | "sticker" | "draw" | "trim";

const FILTERS = [
  { key: "none", label: "None", color: "transparent", opacity: 0 },
  { key: "warm", label: "Warm", color: "#ff7a1a", opacity: 0.18 },
  { key: "cool", label: "Cool", color: "#2d7dff", opacity: 0.18 },
  { key: "mono", label: "Mono", color: "#111111", opacity: 0.28 },
  { key: "sunset", label: "Sunset", color: "#ff2a6d", opacity: 0.18 },
  { key: "mint", label: "Mint", color: "#00c39a", opacity: 0.16 },
] as const;

const STICKERS = ["🔥", "💪", "⚡", "🏁", "❤️", "👏", "😎", "✨"];
const DRAW_COLORS = ["#ffffff", "#ff3b30", "#ffd60a", "#34c759", "#0a84ff", "#bf5af2"];

export function MediaEditorModal({
  visible,
  asset,
  aspectRatio = 1,
  onClose,
  onApply,
}: {
  visible: boolean;
  asset: EditableMediaAsset | null;
  aspectRatio?: number;
  onClose: () => void;
  onApply: (result: EditedMediaResult) => void | Promise<void>;
}) {
  const viewShotRef = useRef<ViewShot | null>(null);
  const previewBoundsRef = useRef({ width: 1, height: 1 });
  const [activeTool, setActiveTool] = useState<ToolKey>("filter");
  const [filterKey, setFilterKey] = useState<(typeof FILTERS)[number]["key"]>("none");
  const [layers, setLayers] = useState<OverlayLayer[]>([]);
  const [strokes, setStrokes] = useState<DrawingStroke[]>([]);
  const [pendingText, setPendingText] = useState("");
  const [textColor, setTextColor] = useState("#ffffff");
  const [drawColor, setDrawColor] = useState("#ffffff");
  const [trimStartMs, setTrimStartMs] = useState(0);
  const [trimEndMs, setTrimEndMs] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const currentStrokeRef = useRef<string>("");

  useEffect(() => {
    if (!visible || !asset) return;
    setActiveTool(asset.mediaType === "video" ? "trim" : "filter");
    setFilterKey("none");
    setLayers([]);
    setStrokes([]);
    setPendingText("");
    setTextColor("#ffffff");
    setDrawColor("#ffffff");
    setTrimStartMs(0);
    setTrimEndMs(asset.durationMs ?? null);
  }, [asset, visible]);

  const filter = useMemo(() => FILTERS.find((item) => item.key === filterKey) ?? FILTERS[0], [filterKey]);
  const previewAspectRatio = useMemo(() => {
    if (asset?.mediaType === "video") return aspectRatio > 0 ? aspectRatio : 9 / 16;
    return aspectRatio > 0 ? aspectRatio : 1;
  }, [aspectRatio, asset?.mediaType]);

  const addTextLayer = (value: string) => {
    const trimmed = value.trim();
    if (!trimmed) return;
    setLayers((prev) => [
      ...prev,
      {
        id: `layer-${Date.now()}-${prev.length}`,
        type: "text",
        text: trimmed,
        color: textColor,
        x: 28,
        y: 40 + prev.length * 18,
      },
    ]);
    setPendingText("");
  };

  const addStickerLayer = (sticker: string) => {
    setLayers((prev) => [
      ...prev,
      {
        id: `sticker-${Date.now()}-${prev.length}`,
        type: "sticker",
        text: sticker,
        color: "#ffffff",
        x: 42,
        y: 58 + prev.length * 14,
      },
    ]);
  };

  const updateLayerPosition = (layerId: string, x: number, y: number) => {
    const bounds = previewBoundsRef.current;
    setLayers((prev) =>
      prev.map((layer) =>
        layer.id === layerId
          ? {
              ...layer,
              x: Math.max(0, Math.min(x, Math.max(0, bounds.width - 80))),
              y: Math.max(0, Math.min(y, Math.max(0, bounds.height - 40))),
            }
          : layer
      )
    );
  };

  const drawingResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => activeTool === "draw",
        onMoveShouldSetPanResponder: () => activeTool === "draw",
        onPanResponderGrant: (event) => {
          if (activeTool !== "draw") return;
          const { locationX, locationY } = event.nativeEvent;
          currentStrokeRef.current = `M ${locationX} ${locationY}`;
          setStrokes((prev) => [
            ...prev,
            {
              id: `stroke-${Date.now()}-${prev.length}`,
              color: drawColor,
              path: `M ${locationX} ${locationY}`,
            },
          ]);
        },
        onPanResponderMove: (event) => {
          if (activeTool !== "draw") return;
          const { locationX, locationY } = event.nativeEvent;
          currentStrokeRef.current += ` L ${locationX} ${locationY}`;
          setStrokes((prev) => {
            if (!prev.length) return prev;
            const next = [...prev];
            next[next.length - 1] = { ...next[next.length - 1], path: currentStrokeRef.current };
            return next;
          });
        },
        onPanResponderRelease: () => {
          currentStrokeRef.current = "";
        },
      }),
    [activeTool, drawColor]
  );

  const applyChanges = async () => {
    if (!asset) return;
    setSaving(true);
    try {
      if (asset.mediaType === "image") {
        const captured = await viewShotRef.current?.capture?.();
        onApply({
          uri: captured || asset.uri,
          previewUri: captured || asset.uri,
          mediaType: "image",
          fileName: asset.fileName,
          mimeType: "image/jpeg",
        });
      } else {
        const poster = await viewShotRef.current?.capture?.();
        onApply({
          uri: asset.uri,
          previewUri: poster || asset.uri,
          mediaType: "video",
          fileName: asset.fileName,
          mimeType: asset.mimeType ?? "video/mp4",
          trimStartMs,
          trimEndMs,
        });
      }
    } finally {
      setSaving(false);
    }
  };

  if (!visible || !asset) return null;

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <View style={styles.container}>
        <View style={styles.header}>
          <TouchableOpacity onPress={onClose}>
            <Text style={styles.headerAction}>Cancel</Text>
          </TouchableOpacity>
          <Text style={styles.title}>{asset.mediaType === "video" ? "CLIP EDITOR" : "MEDIA EDITOR"}</Text>
          <TouchableOpacity onPress={applyChanges} disabled={saving}>
            <Text style={styles.headerAction}>{saving ? "Saving..." : "Apply"}</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.previewWrap}>
          <ViewShot
            ref={(ref) => {
              viewShotRef.current = ref;
            }}
            style={[styles.previewShot, { aspectRatio: previewAspectRatio }]}
            options={{ format: "jpg", quality: 0.92, result: "tmpfile" }}
          >
            <View
              style={styles.previewCanvas}
              onLayout={(event) => {
                previewBoundsRef.current = event.nativeEvent.layout;
              }}
              {...drawingResponder.panHandlers}
            >
              {asset.mediaType === "image" ? (
                <Image source={{ uri: asset.uri }} style={styles.previewMedia} resizeMode="cover" />
              ) : (
                <Video
                  source={{ uri: asset.uri }}
                  style={styles.previewMedia}
                  resizeMode={ResizeMode.COVER}
                  useNativeControls
                  isLooping
                  shouldPlay
                  isMuted
                />
              )}

              {filter.opacity > 0 && (
                <View
                  pointerEvents="none"
                  style={[
                    StyleSheet.absoluteFillObject,
                    { backgroundColor: filter.color, opacity: filter.opacity },
                  ]}
                />
              )}

              <Svg pointerEvents="none" style={StyleSheet.absoluteFillObject}>
                {strokes.map((stroke) => (
                  <Path
                    key={stroke.id}
                    d={stroke.path}
                    stroke={stroke.color}
                    strokeWidth={4}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    fill="none"
                  />
                ))}
              </Svg>

              {layers.map((layer) => (
                <DraggableOverlay
                  key={layer.id}
                  layer={layer}
                  onMove={updateLayerPosition}
                  onRemove={(id) => setLayers((prev) => prev.filter((entry) => entry.id !== id))}
                />
              ))}
            </View>
          </ViewShot>
        </View>

        <View style={styles.toolTabs}>
          {([
            { key: "filter", label: "Filters", icon: "color-filter-outline" },
            { key: "text", label: "Text", icon: "text-outline" },
            { key: "sticker", label: "Sticker", icon: "happy-outline" },
            { key: "draw", label: "Draw", icon: "brush-outline" },
            ...(asset.mediaType === "video" ? [{ key: "trim", label: "Trim", icon: "cut-outline" } as const] : []),
          ] as const).map((tool) => (
            <TouchableOpacity
              key={tool.key}
              style={[styles.toolTab, activeTool === tool.key && styles.toolTabActive]}
              onPress={() => setActiveTool(tool.key)}
            >
              <Ionicons
                name={tool.icon as any}
                size={16}
                color={activeTool === tool.key ? "#fff" : theme.textSecondary}
              />
              <Text style={[styles.toolTabText, activeTool === tool.key && styles.toolTabTextActive]}>{tool.label}</Text>
            </TouchableOpacity>
          ))}
        </View>

        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.bottomPanel}>
          {activeTool === "filter" &&
            FILTERS.map((entry) => (
              <TouchableOpacity
                key={entry.key}
                style={[styles.filterChip, filterKey === entry.key && styles.filterChipActive]}
                onPress={() => setFilterKey(entry.key)}
              >
                <View style={[styles.filterSwatch, { backgroundColor: entry.color || "#222", opacity: entry.opacity || 1 }]} />
                <Text style={styles.filterLabel}>{entry.label}</Text>
              </TouchableOpacity>
            ))}

          {activeTool === "text" && (
            <View style={styles.toolPanelWide}>
              <TextInput
                value={pendingText}
                onChangeText={setPendingText}
                placeholder="Add text overlay"
                placeholderTextColor={theme.textMuted}
                style={styles.textInput}
                onSubmitEditing={() => addTextLayer(pendingText)}
              />
              <View style={styles.colorRow}>
                {DRAW_COLORS.map((color) => (
                  <TouchableOpacity
                    key={color}
                    onPress={() => setTextColor(color)}
                    style={[
                      styles.colorDot,
                      { backgroundColor: color },
                      textColor === color && styles.colorDotActive,
                    ]}
                  />
                ))}
              </View>
              <TouchableOpacity style={styles.addButton} onPress={() => addTextLayer(pendingText)}>
                <Text style={styles.addButtonText}>ADD TEXT</Text>
              </TouchableOpacity>
            </View>
          )}

          {activeTool === "sticker" &&
            STICKERS.map((sticker) => (
              <TouchableOpacity key={sticker} style={styles.stickerChip} onPress={() => addStickerLayer(sticker)}>
                <Text style={styles.stickerText}>{sticker}</Text>
              </TouchableOpacity>
            ))}

          {activeTool === "draw" && (
            <View style={styles.toolPanelWide}>
              <View style={styles.colorRow}>
                {DRAW_COLORS.map((color) => (
                  <TouchableOpacity
                    key={color}
                    onPress={() => setDrawColor(color)}
                    style={[
                      styles.colorDot,
                      { backgroundColor: color },
                      drawColor === color && styles.colorDotActive,
                    ]}
                  />
                ))}
              </View>
              <TouchableOpacity style={styles.resetButton} onPress={() => setStrokes([])}>
                <Text style={styles.resetButtonText}>CLEAR DRAWING</Text>
              </TouchableOpacity>
            </View>
          )}

          {activeTool === "trim" && (
            <View style={styles.toolPanelWide}>
              <Text style={styles.trimText}>
                Start {Math.max(0, Math.floor(trimStartMs / 1000))}s | End{" "}
                {Math.max(0, Math.floor((trimEndMs ?? asset.durationMs ?? 0) / 1000))}s
              </Text>
              <View style={styles.trimRow}>
                <TouchableOpacity
                  style={styles.trimBtn}
                  onPress={() => setTrimStartMs((prev) => Math.max(0, prev - 1000))}
                >
                  <Text style={styles.trimBtnText}>-1s start</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.trimBtn}
                  onPress={() =>
                    setTrimStartMs((prev) => Math.min(prev + 1000, Math.max(0, (trimEndMs ?? 0) - 1000)))
                  }
                >
                  <Text style={styles.trimBtnText}>+1s start</Text>
                </TouchableOpacity>
              </View>
              <View style={styles.trimRow}>
                <TouchableOpacity
                  style={styles.trimBtn}
                  onPress={() =>
                    setTrimEndMs((prev) => Math.max(trimStartMs + 1000, (prev ?? asset.durationMs ?? 0) - 1000))
                  }
                >
                  <Text style={styles.trimBtnText}>-1s end</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.trimBtn}
                  onPress={() =>
                    setTrimEndMs((prev) => Math.min((asset.durationMs ?? prev ?? 0), (prev ?? 0) + 1000))
                  }
                >
                  <Text style={styles.trimBtnText}>+1s end</Text>
                </TouchableOpacity>
              </View>
              <Text style={styles.trimHint}>
                Clip previews use this trim window today. Advanced video baking can be layered in later without changing the editor flow.
              </Text>
            </View>
          )}
        </ScrollView>
      </View>
    </Modal>
  );
}

function DraggableOverlay({
  layer,
  onMove,
  onRemove,
}: {
  layer: OverlayLayer;
  onMove: (id: string, x: number, y: number) => void;
  onRemove: (id: string) => void;
}) {
  const startPosition = useRef({ x: layer.x, y: layer.y });
  const responder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: () => {
          startPosition.current = { x: layer.x, y: layer.y };
        },
        onPanResponderMove: (_, gestureState) => {
          onMove(layer.id, startPosition.current.x + gestureState.dx, startPosition.current.y + gestureState.dy);
        },
      }),
    [layer.id, layer.x, layer.y, onMove]
  );

  return (
    <View
      {...responder.panHandlers}
      style={[
        styles.overlayBubble,
        {
          left: layer.x,
          top: layer.y,
        },
      ]}
    >
      <Text
        style={[
          layer.type === "sticker" ? styles.stickerOverlayText : styles.textOverlayText,
          { color: layer.color },
        ]}
      >
        {layer.text}
      </Text>
      <TouchableOpacity style={styles.overlayRemove} onPress={() => onRemove(layer.id)}>
        <Ionicons name="close" size={12} color="#fff" />
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.bg },
  header: {
    paddingHorizontal: 16,
    paddingTop: 18,
    paddingBottom: 12,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderBottomWidth: 1,
    borderBottomColor: theme.borderMuted,
  },
  headerAction: { color: theme.primary, fontWeight: "800", fontSize: 14 },
  title: { color: theme.text, fontWeight: "900", fontSize: 13, letterSpacing: 1.6 },
  previewWrap: { padding: 16 },
  previewShot: {
    width: "100%",
    borderRadius: 24,
    overflow: "hidden",
    backgroundColor: "#111",
    alignSelf: "center",
  },
  previewCanvas: { flex: 1, backgroundColor: "#111" },
  previewMedia: { width: "100%", height: "100%" },
  toolTabs: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    paddingHorizontal: 16,
    paddingBottom: 12,
  },
  toolTab: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 999,
    backgroundColor: theme.bgSurface,
    borderWidth: 1,
    borderColor: theme.border,
  },
  toolTabActive: { backgroundColor: theme.primary, borderColor: theme.primary },
  toolTabText: { color: theme.textSecondary, fontWeight: "700", fontSize: 12 },
  toolTabTextActive: { color: "#fff" },
  bottomPanel: { paddingHorizontal: 16, gap: 10, paddingBottom: 22 },
  filterChip: {
    width: 80,
    padding: 10,
    borderRadius: 18,
    backgroundColor: theme.bgSurface,
    borderWidth: 1,
    borderColor: theme.border,
    alignItems: "center",
    gap: 8,
  },
  filterChipActive: { borderColor: theme.primary },
  filterSwatch: { width: 40, height: 40, borderRadius: 12 },
  filterLabel: { color: theme.text, fontSize: 11, fontWeight: "700" },
  toolPanelWide: {
    minWidth: 280,
    padding: 14,
    borderRadius: 18,
    backgroundColor: theme.bgSurface,
    borderWidth: 1,
    borderColor: theme.border,
    gap: 12,
  },
  textInput: {
    borderRadius: 14,
    borderWidth: 1,
    borderColor: theme.border,
    backgroundColor: theme.bg,
    color: theme.text,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  colorRow: { flexDirection: "row", gap: 10, alignItems: "center", flexWrap: "wrap" },
  colorDot: { width: 24, height: 24, borderRadius: 12, borderWidth: 2, borderColor: "transparent" },
  colorDotActive: { borderColor: "#fff" },
  addButton: {
    alignSelf: "flex-start",
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 999,
    backgroundColor: theme.primary,
  },
  addButtonText: { color: "#fff", fontWeight: "900", fontSize: 12, letterSpacing: 1 },
  stickerChip: {
    width: 58,
    height: 58,
    borderRadius: 18,
    backgroundColor: theme.bgSurface,
    borderWidth: 1,
    borderColor: theme.border,
    alignItems: "center",
    justifyContent: "center",
  },
  stickerText: { fontSize: 26 },
  resetButton: {
    alignSelf: "flex-start",
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 999,
    backgroundColor: theme.bg,
    borderWidth: 1,
    borderColor: theme.border,
  },
  resetButtonText: { color: theme.text, fontWeight: "800", fontSize: 12 },
  trimText: { color: theme.text, fontWeight: "800" },
  trimRow: { flexDirection: "row", gap: 8, flexWrap: "wrap" },
  trimBtn: {
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 999,
    backgroundColor: theme.bg,
    borderWidth: 1,
    borderColor: theme.border,
  },
  trimBtnText: { color: theme.text, fontWeight: "700", fontSize: 12 },
  trimHint: { color: theme.textSecondary, fontSize: 12, lineHeight: 18 },
  overlayBubble: { position: "absolute" },
  textOverlayText: {
    fontSize: 28,
    fontWeight: "900",
    textShadowColor: "rgba(0,0,0,0.65)",
    textShadowOffset: { width: 0, height: 2 },
    textShadowRadius: 6,
  },
  stickerOverlayText: { fontSize: 38 },
  overlayRemove: {
    position: "absolute",
    right: -10,
    top: -10,
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: "rgba(0,0,0,0.8)",
    alignItems: "center",
    justifyContent: "center",
  },
});
