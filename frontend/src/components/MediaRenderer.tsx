import React from "react";
import { Image, StyleProp, StyleSheet, Text, View, ViewStyle } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useVideoPlayer, VideoView } from "expo-video";
import { Post } from "../lib/api";
import { theme } from "../theme";

export function MediaRenderer({
  post,
  style,
  compact = false,
}: {
  post: Post;
  style?: StyleProp<ViewStyle>;
  compact?: boolean;
}) {
  const shouldRenderVideo =
    post.media_kind === "video" ||
    post.type === "reel" ||
    /\.(mp4|mov|m4v|webm)$/i.test(post.media_url || "");

  const player = useVideoPlayer(
    shouldRenderVideo && post.media_url ? { uri: post.media_url } : null,
    (instance) => {
      if (instance) {
        instance.loop = true;
        instance.muted = compact;
      }
    }
  );

  if (post.type === "article" || post.media_kind === "article") {
    return (
      <View style={[styles.articleCard, style]}>
        <View style={styles.articleBadge}>
          <Ionicons name="document-text-outline" size={16} color={theme.primary} />
          <Text style={styles.articleBadgeText}>ARTICLE</Text>
        </View>
        <Text style={styles.articleTitle}>{post.title || "Article"}</Text>
        <Text style={styles.articleBody} numberOfLines={compact ? 4 : 10}>
          {post.body || post.caption || "Long-form content"}
        </Text>
      </View>
    );
  }

  if (shouldRenderVideo && player) {
    return (
      <View style={[styles.videoWrap, style]}>
        <VideoView style={StyleSheet.absoluteFillObject} player={player} nativeControls={!compact} contentFit="cover" />
        <View style={styles.playBadge}>
          <Ionicons name="play" size={16} color="#fff" />
        </View>
      </View>
    );
  }

  return <Image source={{ uri: post.media_url }} style={style as any} />;
}

const styles = StyleSheet.create({
  articleCard: {
    backgroundColor: theme.bgSurface,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: 18,
    padding: 16,
    justifyContent: "center",
  },
  articleBadge: {
    alignSelf: "flex-start",
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: theme.primary + "15",
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  articleBadgeText: { color: theme.primary, fontSize: 11, fontWeight: "900", letterSpacing: 1.4 },
  articleTitle: { color: theme.text, fontSize: 22, fontWeight: "900", marginTop: 12 },
  articleBody: { color: theme.textSecondary, lineHeight: 21, marginTop: 10, fontSize: 14 },
  videoWrap: {
    overflow: "hidden",
    backgroundColor: theme.bgSurface,
  },
  playBadge: {
    position: "absolute",
    right: 12,
    bottom: 12,
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: "rgba(0,0,0,0.45)",
    alignItems: "center",
    justifyContent: "center",
  },
});
