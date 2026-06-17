import math
import re
from collections import Counter, defaultdict
from typing import Any, Iterable

from app.db import db
from app.utils import ensure_utc, now_utc


TOKEN_PATTERN = re.compile(r"[a-z0-9]{3,}")
STOPWORDS = {
    "and",
    "are",
    "but",
    "for",
    "from",
    "into",
    "just",
    "not",
    "out",
    "that",
    "the",
    "this",
    "with",
    "your",
}
REACTION_WEIGHTS = {
    "thumbs_up": 2.0,
    "heart": 3.0,
    "fire": 4.0,
    "beast_mode": 5.0,
}


def tokenize_text(*parts: str | None) -> list[str]:
    tokens: list[str] = []
    for part in parts:
        if not part:
            continue
        for token in TOKEN_PATTERN.findall(part.lower()):
            if token in STOPWORDS:
                continue
            tokens.append(token)
    return tokens


def add_features(target: Counter[str], features: Iterable[str], weight: float) -> None:
    if weight <= 0:
        return
    for feature in features:
        target[feature] += weight


def build_post_feature_vector(post: dict, author: dict | None = None) -> Counter[str]:
    vector: Counter[str] = Counter()
    add_features(vector, [f"type:{post.get('type', 'post')}"], 1.6)
    add_features(vector, [f"media:{post.get('media_kind', 'image')}"], 0.7)
    add_features(vector, [f"author:{post['user_id']}"], 3.0)
    add_features(vector, [f"hashtag:{tag.lower()}" for tag in post.get("hashtags", [])], 2.2)
    add_features(vector, [f"token:{token}" for token in tokenize_text(post.get("caption"), post.get("title"), post.get("body"))], 1.0)
    if author:
        add_features(vector, [f"tier:{author.get('tier', 'unknown')}"], 0.7)
        add_features(vector, [f"goal:{goal.lower()}" for goal in author.get("goals", [])], 1.2)
        if author.get("is_trainer"):
            add_features(vector, ["author:trainer"], 0.8)
    return vector


def build_live_feature_vector(live: dict, host: dict | None = None) -> Counter[str]:
    vector: Counter[str] = Counter()
    add_features(vector, [f"host:{live['host_id']}"], 3.0)
    add_features(vector, [f"live-status:{live.get('status', 'live')}"], 0.5)
    add_features(vector, [f"token:{token}" for token in tokenize_text(live.get("title"), live.get("topic"))], 1.5)
    if host:
        add_features(vector, [f"tier:{host.get('tier', 'unknown')}"], 0.8)
        add_features(vector, [f"goal:{goal.lower()}" for goal in host.get("goals", [])], 1.2)
        if host.get("is_trainer"):
            add_features(vector, ["host:trainer"], 1.0)
    return vector


def cosine_similarity(a: Counter[str], b: Counter[str]) -> float:
    if not a or not b:
        return 0.0
    dot = sum(value * b.get(key, 0.0) for key, value in a.items())
    if dot <= 0:
        return 0.0
    norm_a = math.sqrt(sum(value * value for value in a.values()))
    norm_b = math.sqrt(sum(value * value for value in b.values()))
    if norm_a <= 0 or norm_b <= 0:
        return 0.0
    return dot / (norm_a * norm_b)


async def build_user_recommendation_profile(user: dict) -> dict[str, Any]:
    user_id = user["user_id"]
    feature_vector: Counter[str] = Counter()
    author_affinity: Counter[str] = Counter()
    followed_ids = {
        row["following"]
        async for row in db.crew.find({"follower": user_id}, {"_id": 0, "following": 1})
    }

    add_features(feature_vector, [f"goal:{goal.lower()}" for goal in user.get("goals", [])], 2.8)
    add_features(feature_vector, [f"tier:{user.get('tier', 'unknown')}"], 1.5)
    if user.get("is_trainer"):
        add_features(feature_vector, ["author:trainer", "host:trainer"], 0.8)

    interaction_weights: dict[str, float] = defaultdict(float)

    async for post in db.posts.find(
        {"user_id": user_id},
        {"_id": 0, "post_id": 1},
    ).sort("created_at", -1).limit(30):
        interaction_weights[post["post_id"]] += 2.5

    async for save in db.saved_posts.find(
        {"user_id": user_id},
        {"_id": 0, "post_id": 1},
    ).sort("created_at", -1).limit(60):
        interaction_weights[save["post_id"]] += 4.0

    async for share in db.post_shares.find(
        {"user_id": user_id},
        {"_id": 0, "post_id": 1},
    ).sort("created_at", -1).limit(40):
        interaction_weights[share["post_id"]] += 4.5

    async for comment in db.comments.find(
        {"user_id": user_id},
        {"_id": 0, "post_id": 1},
    ).sort("created_at", -1).limit(80):
        interaction_weights[comment["post_id"]] += 3.0

    reaction_query = {"$or": [{f"reactions.{reaction}": user_id} for reaction in REACTION_WEIGHTS]}
    async for post in db.posts.find(
        reaction_query,
        {"_id": 0, "post_id": 1, "reactions": 1},
    ).sort("created_at", -1).limit(120):
        reaction_boost = 0.0
        for reaction, weight in REACTION_WEIGHTS.items():
            if user_id in (post.get("reactions", {}) or {}).get(reaction, []):
                reaction_boost = max(reaction_boost, weight)
        interaction_weights[post["post_id"]] += reaction_boost

    interacted_post_ids = list(interaction_weights.keys())
    author_ids: set[str] = set()
    interacted_posts: list[dict] = []
    if interacted_post_ids:
        async for post in db.posts.find(
            {"post_id": {"$in": interacted_post_ids}},
            {"_id": 0},
        ):
            interacted_posts.append(post)
            author_ids.add(post["user_id"])

    authors_by_id: dict[str, dict] = {}
    if author_ids:
        async for author in db.users.find(
            {"user_id": {"$in": list(author_ids)}},
            {"_id": 0, "password_hash": 0},
        ):
            authors_by_id[author["user_id"]] = author

    current_time = now_utc()
    for post in interacted_posts:
        interaction_weight = interaction_weights.get(post["post_id"], 0.0)
        created_at = ensure_utc(post.get("created_at"))
        recency_multiplier = 1.0
        if created_at:
            age_days = max((current_time - created_at).total_seconds() / 86400, 0.0)
            recency_multiplier = 1 / (1 + age_days / 14)
        total_weight = interaction_weight * recency_multiplier
        author_affinity[post["user_id"]] += total_weight
        feature_vector += Counter({
            key: value * total_weight
            for key, value in build_post_feature_vector(post, authors_by_id.get(post["user_id"])).items()
        })

    for followed_id in followed_ids:
        author_affinity[followed_id] += 1.8
        feature_vector[f"author:{followed_id}"] += 1.5
        feature_vector[f"host:{followed_id}"] += 1.5

    return {
        "vector": feature_vector,
        "author_affinity": author_affinity,
        "followed_ids": followed_ids,
    }


async def rank_posts_for_user(posts: list[dict], user: dict, *, feed_type: str, following_ids: set[str]) -> list[dict]:
    if not posts:
        return []

    profile = await build_user_recommendation_profile(user)
    author_ids = list({post["user_id"] for post in posts})
    authors_by_id: dict[str, dict] = {}
    async for author in db.users.find({"user_id": {"$in": author_ids}}, {"_id": 0, "password_hash": 0}):
        authors_by_id[author["user_id"]] = author

    now = now_utc()

    def score(post: dict) -> float:
        author = authors_by_id.get(post["user_id"])
        candidate_vector = build_post_feature_vector(post, author)
        similarity = cosine_similarity(profile["vector"], candidate_vector)
        total_reactions = sum(len(value) for value in (post.get("reactions", {}) or {}).values())
        share_count = int(post.get("share_count", 0) or 0)
        hashtag_bonus = min(len(post.get("hashtags", [])), 4) * 0.2
        created_at = ensure_utc(post.get("created_at"))
        age_hours = max((now - created_at).total_seconds() / 3600, 0.1) if created_at else 6
        freshness = 4.2 / (1 + age_hours / 18)
        engagement = math.log1p(total_reactions * 1.7 + share_count * 3.5)
        follow_bonus = 2.4 if post["user_id"] in following_ids else 0.0
        affinity_bonus = min(profile["author_affinity"].get(post["user_id"], 0.0), 8.0) * 0.35
        novelty_penalty = 0.8 if post["user_id"] == user["user_id"] else 0.0
        type_bonus = 0.4 if feed_type == post.get("type") else 0.0
        trainer_bonus = 0.3 if author and author.get("is_trainer") else 0.0
        return similarity * 14 + engagement + freshness + follow_bonus + affinity_bonus + hashtag_bonus + type_bonus + trainer_bonus - novelty_penalty

    return sorted(posts, key=score, reverse=True)


async def rank_live_sessions_for_user(lives: list[dict], user: dict) -> list[dict]:
    if not lives:
        return []

    profile = await build_user_recommendation_profile(user)
    host_ids = list({live["host_id"] for live in lives})
    hosts_by_id: dict[str, dict] = {}
    async for host in db.users.find({"user_id": {"$in": host_ids}}, {"_id": 0, "password_hash": 0}):
        hosts_by_id[host["user_id"]] = host

    now = now_utc()

    def score(live: dict) -> float:
        host = hosts_by_id.get(live["host_id"])
        candidate_vector = build_live_feature_vector(live, host)
        similarity = cosine_similarity(profile["vector"], candidate_vector)
        viewer_count = int(live.get("viewer_count", 0) or 0)
        like_count = int(live.get("like_count", 0) or 0)
        comment_count = int(live.get("comment_count", 0) or 0)
        started_at = ensure_utc(live.get("started_at"))
        age_hours = max((now - started_at).total_seconds() / 3600, 0.05) if started_at else 1.0
        freshness = 3.5 / (1 + age_hours / 6)
        momentum = math.log1p(viewer_count * 3 + like_count + comment_count * 2.5)
        affinity_bonus = min(profile["author_affinity"].get(live["host_id"], 0.0), 8.0) * 0.4
        follow_bonus = 2.8 if live["host_id"] in profile["followed_ids"] else 0.0
        trainer_bonus = 0.7 if host and host.get("is_trainer") else 0.0
        return similarity * 12 + momentum + freshness + affinity_bonus + follow_bonus + trainer_bonus

    return sorted(lives, key=score, reverse=True)
