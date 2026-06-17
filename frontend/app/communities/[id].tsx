import React, { useCallback, useEffect, useState } from "react";
import {
  View, Text, StyleSheet, ScrollView, Image, TouchableOpacity, Dimensions, Alert,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import { api, Community, Post } from "../../src/lib/api";
import { theme, reactionMeta } from "../../src/theme";

const { width } = Dimensions.get("window");
const DEMO = [
  "https://images.pexels.com/photos/17840/pexels-photo.jpg?auto=compress&w=900",
  "https://images.pexels.com/photos/4720796/pexels-photo-4720796.jpeg?auto=compress&w=900",
  "https://images.pexels.com/photos/841130/pexels-photo-841130.jpeg?auto=compress&w=900",
];

export default function CommunityDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const [community, setCommunity] = useState<Community | null>(null);
  const [posts, setPosts] = useState<Post[]>([]);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const [c, p] = await Promise.all([
        api.get(`/communities/${id}`),
        api.get(`/communities/${id}/posts`),
      ]);
      setCommunity(c.data);
      setPosts(p.data);
    } catch {}
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  const toggleMember = async () => {
    if (!community) return;
    setBusy(true);
    try {
      const path = community.is_member ? "leave" : "join";
      const { data } = await api.post(`/communities/${community.community_id}/${path}`, {});
      setCommunity(data);
    } catch {} finally { setBusy(false); }
  };

  const post = async () => {
    if (!community?.is_member) { Alert.alert("Join first"); return; }
    try {
      const { data } = await api.post(`/communities/${community.community_id}/posts`, {
        media_url: DEMO[Math.floor(Math.random() * DEMO.length)],
        caption: "Posted from " + community.name,
        type: "post",
      });
      setPosts((p) => [data, ...p]);
    } catch {}
  };

  const react = async (postId: string, reaction: string) => {
    try {
      const { data } = await api.post(`/posts/${postId}/react`, { reaction });
      setPosts((prev) => prev.map((x) => (x.post_id === data.post_id ? data : x)));
    } catch {}
  };

  if (!community) return null;

  return (
    <SafeAreaView style={styles.container} edges={["top"]} testID={`community-${community.community_id}`}>
      <ScrollView>
        <View>
          <Image source={{ uri: community.cover }} style={styles.cover} />
          <TouchableOpacity onPress={() => router.back()} style={styles.backBtn}>
            <Ionicons name="chevron-back" size={26} color="#fff" />
          </TouchableOpacity>
        </View>

        <View style={styles.content}>
          <Text style={styles.name}>{community.name}</Text>
          <Text style={styles.meta}>{community.member_count} members</Text>
          {!!community.description && <Text style={styles.desc}>{community.description}</Text>}

          <View style={{ flexDirection: "row", gap: 8, marginTop: 14 }}>
            <TouchableOpacity
              style={[styles.joinBtn, community.is_member ? { backgroundColor: theme.bgSurface, borderWidth: 1, borderColor: theme.border } : { backgroundColor: theme.primary }]}
              onPress={toggleMember}
              disabled={busy}
              testID="community-join-btn"
            >
              <Text style={[styles.joinText, { color: community.is_member ? theme.text : "#fff" }]}>
                {community.is_member ? "JOINED" : "JOIN"}
              </Text>
            </TouchableOpacity>
            {community.is_member && (
              <TouchableOpacity style={styles.postBtn} onPress={post} testID="community-post-btn">
                <Ionicons name="add-circle" size={18} color="#fff" />
                <Text style={styles.joinText}>POST</Text>
              </TouchableOpacity>
            )}
          </View>
        </View>

        <Text style={styles.sectionLabel}>FEED</Text>
        {posts.length === 0 ? (
          <Text style={{ color: theme.textSecondary, padding: 20, textAlign: "center" }}>No posts yet. Be the first!</Text>
        ) : (
          posts.map((p) => (
            <View key={p.post_id} style={styles.postCard}>
              <View style={styles.postHeader}>
                <Image source={{ uri: p.author?.avatar }} style={styles.postAvatar} />
                <Text style={styles.postName}>{p.author?.name}</Text>
              </View>
              <Image source={{ uri: p.media_url }} style={styles.postMedia} />
              {!!p.caption && <Text style={styles.postCaption}>{p.caption}</Text>}
              <View style={styles.reactionsRow}>
                {reactionMeta.map((r) => {
                  const active = p.user_reaction === r.key;
                  return (
                    <TouchableOpacity
                      key={r.key}
                      onPress={() => react(p.post_id, r.key)}
                      style={[styles.reactBtn, active && { backgroundColor: r.color + "33", borderColor: r.color }]}
                    >
                      <Ionicons name={r.icon as any} size={16} color={active ? r.color : theme.textSecondary} />
                      <Text style={{ color: active ? r.color : theme.textSecondary, fontSize: 12, fontWeight: "700" }}>
                        {p.reaction_counts?.[r.key] ?? 0}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>
          ))
        )}
        <View style={{ height: 40 }} />
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.bg },
  cover: { width, height: 180, backgroundColor: theme.bgSurface },
  backBtn: { position: "absolute", top: 12, left: 12, width: 38, height: 38, borderRadius: 19, backgroundColor: "rgba(0,0,0,0.5)", alignItems: "center", justifyContent: "center" },
  content: { padding: 16 },
  name: { color: theme.text, fontSize: 24, fontWeight: "900", letterSpacing: 1 },
  meta: { color: theme.textSecondary, fontSize: 13, marginTop: 4 },
  desc: { color: theme.text, fontSize: 14, lineHeight: 20, marginTop: 10 },
  joinBtn: { paddingHorizontal: 20, paddingVertical: 10, borderRadius: 999 },
  joinText: { fontWeight: "900", letterSpacing: 1.5, fontSize: 12 },
  postBtn: { flexDirection: "row", gap: 6, alignItems: "center", paddingHorizontal: 16, paddingVertical: 10, borderRadius: 999, backgroundColor: theme.bgElevated, borderWidth: 1, borderColor: theme.border },
  sectionLabel: { color: theme.textMuted, fontSize: 11, fontWeight: "800", letterSpacing: 2, padding: 16, paddingBottom: 8 },
  postCard: { backgroundColor: theme.bgElevated, marginHorizontal: 12, marginBottom: 12, borderRadius: 14, overflow: "hidden", borderWidth: 1, borderColor: theme.border },
  postHeader: { flexDirection: "row", alignItems: "center", gap: 10, padding: 12 },
  postAvatar: { width: 36, height: 36, borderRadius: 18 },
  postName: { color: theme.text, fontWeight: "700" },
  postMedia: { width: "100%", aspectRatio: 1, backgroundColor: theme.bgSurface },
  postCaption: { color: theme.text, padding: 12, fontSize: 13 },
  reactionsRow: { flexDirection: "row", gap: 8, padding: 12, paddingTop: 0 },
  reactBtn: {
    flexDirection: "row", alignItems: "center", gap: 4,
    paddingHorizontal: 10, paddingVertical: 6, borderRadius: 999,
    backgroundColor: theme.bgSurface, borderWidth: 1, borderColor: theme.border,
  },
});
