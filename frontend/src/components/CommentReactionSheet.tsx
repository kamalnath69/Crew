import React, { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Image,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ReactionViewer } from "../lib/api";
import { reactionMeta, theme } from "../theme";
import { useGetCommentReactionUsersQuery } from "../store/apiSlice";

const PAGE_SIZE = 20;

type Props = {
  visible: boolean;
  commentId: string;
  initialReaction?: string;
  onClose: () => void;
};

export function CommentReactionSheet({ visible, commentId, initialReaction = "all", onClose }: Props) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [selectedReaction, setSelectedReaction] = useState<string>("all");
  const [offset, setOffset] = useState(0);
  const [rows, setRows] = useState<ReactionViewer[]>([]);
  const { data, isFetching } = useGetCommentReactionUsersQuery(
    { commentId, reaction: selectedReaction, offset, limit: PAGE_SIZE },
    { skip: !visible || !commentId }
  );

  const tabs = useMemo(
    () => [
      {
        key: "all",
        label: "All",
        icon: "people-outline",
        count: String(data?.total ?? 0),
      },
      ...reactionMeta.map((item) => ({
        key: item.key,
        label: item.label,
        icon: item.icon,
        count: data?.reaction_counts?.[item.key] ?? "0",
      })),
    ],
    [data?.reaction_counts, data?.total]
  );

  useEffect(() => {
    if (!visible) {
      setSelectedReaction(initialReaction);
      setOffset(0);
      setRows([]);
    }
  }, [initialReaction, visible]);

  useEffect(() => {
    if (!visible) return;
    setSelectedReaction(initialReaction);
    setOffset(0);
  }, [initialReaction, visible]);

  useEffect(() => {
    if (!data) return;
    setRows((prev) =>
      offset === 0
        ? data.items
        : [...prev, ...data.items.filter((item) => !prev.some((prevItem) => prevItem.user.user_id === item.user.user_id))]
    );
  }, [data, offset]);

  const switchTab = (next: string) => {
    setSelectedReaction(next);
    setOffset(0);
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 16) }]}>
          <View style={styles.header}>
            <Text style={styles.title}>Comment Reactions</Text>
            <TouchableOpacity onPress={onClose}>
              <Ionicons name="close" size={22} color={theme.text} />
            </TouchableOpacity>
          </View>

          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tabRow}>
            {tabs.map((tab) => {
              const active = tab.key === selectedReaction;
              return (
                <TouchableOpacity
                  key={tab.key}
                  style={[styles.tabBtn, active && styles.tabBtnActive]}
                  onPress={() => switchTab(tab.key)}
                >
                  <Ionicons name={tab.icon as any} size={14} color={active ? "#fff" : theme.textSecondary} />
                  <Text style={[styles.tabText, active && styles.tabTextActive]}>{tab.label}</Text>
                  <Text style={[styles.tabCount, active && styles.tabTextActive]}>{tab.count}</Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>

          <ScrollView style={styles.list} contentContainerStyle={styles.listContent}>
            {rows.map((row) => (
              <TouchableOpacity
                key={`${row.user.user_id}-${row.reaction}`}
                style={styles.userRow}
                onPress={() => {
                  onClose();
                  router.push(`/profile/${row.user.user_id}` as any);
                }}
              >
                <Image source={{ uri: row.user.avatar }} style={styles.avatar} />
                <View style={{ flex: 1 }}>
                  <View style={styles.userPrimaryRow}>
                    <Text style={styles.userName}>{row.user.name}</Text>
                    {row.is_crew_mate && (
                      <View style={styles.crewBadge}>
                        <Text style={styles.crewBadgeText}>CREW</Text>
                      </View>
                    )}
                  </View>
                  <Text style={styles.userHandle}>@{row.user.username}</Text>
                </View>
                <Ionicons
                  name={(reactionMeta.find((item) => item.key === row.reaction)?.icon ?? "heart") as any}
                  size={18}
                  color={theme.reactions[row.reaction as keyof typeof theme.reactions] ?? theme.primary}
                />
              </TouchableOpacity>
            ))}

            {!rows.length && !isFetching && (
              <Text style={styles.emptyText}>No reactions in this bucket yet.</Text>
            )}

            {isFetching && <ActivityIndicator color={theme.primary} style={{ marginVertical: 14 }} />}

            {data?.has_more && !isFetching && (
              <TouchableOpacity style={styles.loadMoreBtn} onPress={() => setOffset(data.next_offset)}>
                <Text style={styles.loadMoreText}>Load more</Text>
              </TouchableOpacity>
            )}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.55)",
    justifyContent: "flex-end",
  },
  sheet: {
    maxHeight: "78%",
    backgroundColor: theme.bg,
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    borderTopWidth: 1,
    borderColor: theme.border,
    paddingTop: 16,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingBottom: 10,
  },
  title: { color: theme.text, fontSize: 18, fontWeight: "900" },
  tabRow: { gap: 8, paddingHorizontal: 16, paddingBottom: 14 },
  tabBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderRadius: 999,
    backgroundColor: theme.bgSurface,
    borderWidth: 1,
    borderColor: theme.border,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  tabBtnActive: { backgroundColor: theme.primary, borderColor: theme.primary },
  tabText: { color: theme.textSecondary, fontWeight: "800", fontSize: 12 },
  tabTextActive: { color: "#fff" },
  tabCount: { color: theme.textMuted, fontWeight: "800", fontSize: 11 },
  list: { borderTopWidth: 1, borderTopColor: theme.borderMuted },
  listContent: { padding: 16, gap: 10 },
  userRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    backgroundColor: theme.bgElevated,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: 18,
    padding: 12,
  },
  avatar: { width: 42, height: 42, borderRadius: 21, backgroundColor: theme.bgSurface },
  userPrimaryRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  userName: { color: theme.text, fontWeight: "800", fontSize: 14 },
  userHandle: { color: theme.textSecondary, fontSize: 12, marginTop: 4 },
  crewBadge: {
    backgroundColor: theme.primary + "18",
    borderRadius: 999,
    borderWidth: 1,
    borderColor: theme.primary + "44",
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  crewBadgeText: { color: theme.primary, fontWeight: "900", fontSize: 10, letterSpacing: 1 },
  emptyText: { color: theme.textSecondary, textAlign: "center", paddingVertical: 28 },
  loadMoreBtn: {
    alignSelf: "center",
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 999,
    backgroundColor: theme.bgSurface,
    borderWidth: 1,
    borderColor: theme.border,
  },
  loadMoreText: { color: theme.text, fontWeight: "800" },
});
