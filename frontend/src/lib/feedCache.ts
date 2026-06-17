import AsyncStorage from "@react-native-async-storage/async-storage";
import type { Post } from "./api";

const FEED_CACHE_PREFIX = "sm_cache_feed_";
const MAX_CACHED_POSTS = 120;

function cacheKey(type: string) {
  return `${FEED_CACHE_PREFIX}${type}`;
}

function trimPosts(posts: Post[]) {
  return [...posts].slice(0, MAX_CACHED_POSTS);
}

export async function loadCachedFeed(type: string): Promise<Post[]> {
  try {
    const raw = await AsyncStorage.getItem(cacheKey(type));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export async function saveCachedFeed(type: string, posts: Post[]): Promise<void> {
  try {
    await AsyncStorage.setItem(cacheKey(type), JSON.stringify(trimPosts(posts)));
  } catch {}
}

export async function findCachedPost(postId: string): Promise<Post | null> {
  const [posts, reels] = await Promise.all([loadCachedFeed("post"), loadCachedFeed("reel")]);
  return [...posts, ...reels].find((post) => post.post_id === postId) ?? null;
}
