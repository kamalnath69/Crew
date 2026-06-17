import uuid
from typing import Any, Dict, Optional

from fastapi import APIRouter, Depends, HTTPException, Query

from app.db import db
from app.dependencies import get_current_user, optional_user
from app.schemas import (
    CommentReactBody,
    CommentCreateBody,
    CommentReportBody,
    CommentUpdateBody,
    CrewBody,
    FollowRequestRespondBody,
    MetricCreate,
    MomentHighlightCreateBody,
    MomentHighlightUpdateBody,
    PostArchiveBody,
    PostCreate,
    ReactBody,
    WorkoutCreate,
)
from app.services.serializers import (
    build_user_public,
    compute_user_rating_bundle,
    format_compact_number,
    serialize_comment,
    serialize_notification,
    serialize_post,
    serialize_posts,
)
from app.services.recommendations import rank_posts_for_user
from app.utils import REACTION_KEYS, ensure_utc, extract_hashtags, extract_mentions, now_utc


router = APIRouter()

VALID_POST_TYPES = {"post", "reel", "article", "story"}
MOMENT_LIFETIME_SECONDS = 24 * 3600


async def resolve_usernames_to_ids(usernames: list[str]) -> list[str]:
    normalized = [username.strip().lower() for username in usernames if username.strip()]
    if not normalized:
        return []
    user_ids: list[str] = []
    async for found_user in db.users.find({"username": {"$in": normalized}}, {"_id": 0, "user_id": 1}):
        user_ids.append(found_user["user_id"])
    return user_ids


async def filter_allowed_mentions(actor_id: str, target_ids: list[str], *, require_post_tag_permission: bool = False) -> list[str]:
    allowed: list[str] = []
    for target_id in target_ids:
        if target_id == actor_id:
            continue
        target = await db.users.find_one({"user_id": target_id}, {"_id": 0, "settings": 1})
        if not target:
            continue
        if require_post_tag_permission and not target.get("settings", {}).get("allow_post_tags", True):
            continue
        if target.get("settings", {}).get("allow_mentions_from_non_crew", True):
            allowed.append(target_id)
            continue
        follow = await db.crew.find_one({"follower": actor_id, "following": target_id})
        if follow:
            allowed.append(target_id)
    return allowed


def normalize_post_payload(*, media_url: str, caption: str, type_value: str, title: str = "", body: str = "") -> dict[str, Any]:
    normalized_type = (type_value or "post").strip().lower()
    if normalized_type not in VALID_POST_TYPES:
        raise HTTPException(400, "Invalid post type")

    normalized_media_url = (media_url or "").strip()
    normalized_caption = (caption or "").strip()
    normalized_title = (title or "").strip()
    normalized_body = (body or "").strip()
    if len(normalized_caption) > 2200:
        raise HTTPException(400, "Caption is too long")
    if len(normalized_body) > 12000:
        raise HTTPException(400, "Body is too long")

    if normalized_type in {"post", "reel", "story"}:
        if not normalized_media_url.startswith(("http://", "https://")):
            raise HTTPException(400, "Media URL must be an absolute http(s) URL")
    elif normalized_media_url and not normalized_media_url.startswith(("http://", "https://")):
        raise HTTPException(400, "Media URL must be an absolute http(s) URL")

    if normalized_type == "article" and not (normalized_title or normalized_body or normalized_caption):
        raise HTTPException(400, "Article requires a title or body")

    combined_text = " ".join(part for part in [normalized_caption, normalized_title, normalized_body] if part).strip()
    media_kind = "video" if normalized_type == "reel" or normalized_media_url.lower().endswith((".mp4", ".mov", ".webm", ".m4v")) else "image"
    if normalized_type == "article":
        media_kind = "article"

    return {
        "media_url": normalized_media_url,
        "caption": normalized_caption,
        "title": normalized_title,
        "body": normalized_body,
        "type": normalized_type,
        "media_kind": media_kind,
        "hashtags": extract_hashtags(combined_text),
        "mentioned_usernames": extract_mentions(combined_text),
    }


async def create_notification(
    *,
    user_id: str,
    type: str,
    actor_id: Optional[str] = None,
    post_id: Optional[str] = None,
    request_id: Optional[str] = None,
    comment_text: str = "",
    comment_id: Optional[str] = None,
) -> None:
    if actor_id and actor_id == user_id:
        return
    notification = {
        "notification_id": f"notif_{uuid.uuid4().hex[:12]}",
        "user_id": user_id,
        "type": type,
        "actor_id": actor_id,
        "post_id": post_id,
        "request_id": request_id,
        "comment_text": comment_text,
        "comment_id": comment_id,
        "is_read": False,
        "created_at": now_utc(),
    }
    await db.notifications.insert_one(notification)


async def can_view_private_content(target_user_id: str, viewer: Optional[dict]) -> bool:
    target = await db.users.find_one({"user_id": target_user_id}, {"_id": 0, "settings": 1})
    if not target:
        return False
    is_private = bool(target.get("settings", {}).get("private_account", False))
    if not is_private:
        return True
    if viewer and viewer["user_id"] == target_user_id:
        return True
    if not viewer:
        return False
    follow = await db.crew.find_one({"follower": viewer["user_id"], "following": target_user_id})
    return bool(follow)


async def get_following_ids(user_id: str) -> set[str]:
    return {row["following"] async for row in db.crew.find({"follower": user_id}, {"_id": 0, "following": 1})}


async def get_follower_ids(user_id: str) -> set[str]:
    return {row["follower"] async for row in db.crew.find({"following": user_id}, {"_id": 0, "follower": 1})}


async def get_connected_ids(user_id: str) -> set[str]:
    return (await get_following_ids(user_id)) | (await get_follower_ids(user_id))


def paginate_ids(ids: list[str], offset: int, limit: int) -> tuple[list[str], bool]:
    page = ids[offset: offset + limit]
    has_more = offset + limit < len(ids)
    return page, has_more


def build_paginated_response(*, items: list[Any], offset: int, limit: int, total: int) -> dict[str, Any]:
    next_offset = offset + len(items)
    return {
        "items": items,
        "offset": offset,
        "next_offset": next_offset,
        "has_more": next_offset < total,
        "total": total,
    }


async def collect_comment_descendant_ids(post_id: str, root_comment_id: str) -> list[str]:
    comment_ids: list[str] = [root_comment_id]
    frontier = [root_comment_id]
    while frontier:
        current_frontier = frontier
        frontier = []
        async for reply in db.comments.find(
            {"post_id": post_id, "parent_comment_id": {"$in": current_frontier}},
            {"_id": 0, "comment_id": 1},
        ):
            child_id = reply["comment_id"]
            comment_ids.append(child_id)
            frontier.append(child_id)
    return comment_ids


async def ensure_post_is_visible(post: dict, viewer: Optional[dict]) -> None:
    if post.get("is_archived") and (not viewer or viewer["user_id"] != post["user_id"]):
        raise HTTPException(404, "Post not found")
    if not await can_view_private_content(post["user_id"], viewer):
        raise HTTPException(403, "Private account")


async def serialize_moment_highlight(highlight: dict, viewer: Optional[dict] = None) -> dict:
    highlight = dict(highlight)
    highlight.pop("_id", None)
    moment_ids = list(highlight.get("moment_ids", []))
    moments: list[dict] = []
    if moment_ids:
        posts_by_id: dict[str, dict] = {}
        async for post in db.posts.find({"post_id": {"$in": moment_ids}, "type": "story"}):
            posts_by_id[post["post_id"]] = post
        ordered_posts = [posts_by_id[moment_id] for moment_id in moment_ids if moment_id in posts_by_id]
        moments = await serialize_posts(ordered_posts, viewer)
    highlight["moments"] = moments
    highlight["cover_moment"] = moments[0] if moments else None
    created_at = ensure_utc(highlight.get("created_at"))
    updated_at = ensure_utc(highlight.get("updated_at"))
    highlight["created_at"] = created_at.isoformat() if created_at else None
    highlight["updated_at"] = updated_at.isoformat() if updated_at else None
    return highlight


@router.get("/users/search")
async def search_users(q: str = "", user=Depends(get_current_user)):
    q = (q or "").strip()
    query = {}
    if q:
        query = {
            "$or": [
                {"username": {"$regex": q, "$options": "i"}},
                {"name": {"$regex": q, "$options": "i"}},
            ]
        }

    users = [
        found_user
        async for found_user in db.users.find(query, {"_id": 0, "password_hash": 0}).limit(30)
    ]
    user_ids = [found_user["user_id"] for found_user in users if found_user["user_id"] != user["user_id"]]

    following_ids: set[str] = set()
    pending_request_ids: set[str] = set()
    if user_ids:
        following_ids = {
            row["following"]
            async for row in db.crew.find(
                {"follower": user["user_id"], "following": {"$in": user_ids}},
                {"_id": 0, "following": 1},
            )
        }
        pending_request_ids = {
            row["target_id"]
            async for row in db.follow_requests.find(
                {
                    "requester_id": user["user_id"],
                    "target_id": {"$in": user_ids},
                    "status": "pending",
                },
                {"_id": 0, "target_id": 1},
            )
        }

    results = []
    for found_user in users:
        public_user = await build_user_public(found_user)
        if found_user["user_id"] != user["user_id"]:
            public_user["is_following"] = found_user["user_id"] in following_ids
            public_user["has_requested_follow"] = found_user["user_id"] in pending_request_ids
        results.append(public_user)
    return results


@router.get("/users/{user_id}")
async def get_user(user_id: str, me_user=Depends(optional_user)):
    user = await db.users.find_one({"user_id": user_id}, {"_id": 0, "password_hash": 0})
    if not user:
        raise HTTPException(404, "User not found")
    public_user = await build_user_public(user, me_user)
    if me_user and me_user["user_id"] != user_id:
        follow = await db.crew.find_one({"follower": me_user["user_id"], "following": user_id})
        request = await db.follow_requests.find_one(
            {
                "requester_id": me_user["user_id"],
                "target_id": user_id,
                "status": "pending",
            }
        )
        public_user["is_following"] = bool(follow)
        public_user["has_requested_follow"] = bool(request)
    return public_user


@router.post("/users/{user_id}/react")
async def react_to_profile(user_id: str, body: ReactBody, user=Depends(get_current_user)):
    if body.reaction not in REACTION_KEYS:
        raise HTTPException(400, "Invalid reaction")
    if user_id == user["user_id"]:
        raise HTTPException(400, "You cannot react to your own profile")

    target = await db.users.find_one({"user_id": user_id}, {"_id": 0, "password_hash": 0})
    if not target:
        raise HTTPException(404, "User not found")

    reactions = target.get("profile_reactions", {}) or {key: [] for key in REACTION_KEYS}
    previous = None
    for reaction_key in REACTION_KEYS:
        values = list(reactions.get(reaction_key, []) or [])
        if user["user_id"] in values:
            previous = reaction_key
            values.remove(user["user_id"])
        reactions[reaction_key] = values

    if previous != body.reaction:
        reactions[body.reaction].append(user["user_id"])
        await create_notification(
            user_id=user_id,
            type="profile_reaction",
            actor_id=user["user_id"],
        )

    await db.users.update_one({"user_id": user_id}, {"$set": {"profile_reactions": reactions}})
    fresh = await db.users.find_one({"user_id": user_id}, {"_id": 0, "password_hash": 0})
    public_user = await build_user_public(fresh, user)
    follow = await db.crew.find_one({"follower": user["user_id"], "following": user_id})
    request = await db.follow_requests.find_one(
        {
            "requester_id": user["user_id"],
            "target_id": user_id,
            "status": "pending",
        }
    )
    public_user["is_following"] = bool(follow)
    public_user["has_requested_follow"] = bool(request)
    return public_user


@router.get("/users/{user_id}/mutual-crew")
async def get_mutual_crew(
    user_id: str,
    offset: int = Query(0, ge=0),
    limit: int = Query(12, ge=1, le=50),
    me_user=Depends(get_current_user),
):
    target = await db.users.find_one({"user_id": user_id}, {"_id": 0, "user_id": 1})
    if not target:
        raise HTTPException(404, "User not found")

    viewer_connected = await get_connected_ids(me_user["user_id"])
    target_connected = await get_connected_ids(user_id)
    mutual_ids = sorted((viewer_connected & target_connected) - {me_user["user_id"], user_id})
    page_ids, has_more = paginate_ids(mutual_ids, offset, limit)

    users_by_id: dict[str, dict] = {}
    if page_ids:
        async for found_user in db.users.find(
            {"user_id": {"$in": page_ids}},
            {"_id": 0, "password_hash": 0},
        ):
            users_by_id[found_user["user_id"]] = await build_user_public(found_user)

    items = [users_by_id[item_id] for item_id in page_ids if item_id in users_by_id]
    return {
        "items": items,
        "offset": offset,
        "next_offset": offset + len(items),
        "has_more": has_more,
        "total": len(mutual_ids),
    }


@router.get("/users/suggested")
async def get_profile_suggestions(
    offset: int = Query(0, ge=0),
    limit: int = Query(10, ge=1, le=40),
    user=Depends(get_current_user),
):
    following_ids = await get_following_ids(user["user_id"])
    connected_ids = await get_connected_ids(user["user_id"])
    pending_request_ids = {
        row["target_id"]
        async for row in db.follow_requests.find(
            {"requester_id": user["user_id"], "status": "pending"},
            {"_id": 0, "target_id": 1},
        )
    }

    raw_candidates = [
        candidate
        async for candidate in db.users.find(
        {"user_id": {"$nin": [user["user_id"], *list(following_ids), *list(pending_request_ids)]}},
        {"_id": 0, "password_hash": 0},
    ).limit(150)
    ]
    candidate_ids = [candidate["user_id"] for candidate in raw_candidates]
    mutual_sets: dict[str, set[str]] = {candidate_id: set() for candidate_id in candidate_ids}
    if candidate_ids and connected_ids:
        async for row in db.crew.find(
            {"follower": {"$in": candidate_ids}, "following": {"$in": list(connected_ids)}},
            {"_id": 0, "follower": 1, "following": 1},
        ):
            mutual_sets.setdefault(row["follower"], set()).add(row["following"])
        async for row in db.crew.find(
            {"following": {"$in": candidate_ids}, "follower": {"$in": list(connected_ids)}},
            {"_id": 0, "following": 1, "follower": 1},
        ):
            mutual_sets.setdefault(row["following"], set()).add(row["follower"])

    candidates: list[tuple[int, int, str]] = []
    for candidate in raw_candidates:
        mutual_count = len(mutual_sets.get(candidate["user_id"], set()) - {user["user_id"], candidate["user_id"]})
        rating_bundle = await compute_user_rating_bundle(candidate)
        score = mutual_count * 100 + int(candidate.get("verified_profile", False)) * 25 + int(rating_bundle.get("rating_value", 0) or 0)
        candidates.append((score, mutual_count, candidate["user_id"]))

    candidates.sort(key=lambda item: (-item[0], item[2]))
    selected = candidates[offset: offset + limit]
    candidate_ids = [item[2] for item in selected]
    has_more = offset + limit < len(candidates)

    users_by_id: dict[str, dict] = {}
    if candidate_ids:
        async for found_user in db.users.find(
            {"user_id": {"$in": candidate_ids}},
            {"_id": 0, "password_hash": 0},
        ):
            public_user = await build_user_public(found_user)
            public_user["is_following"] = False
            public_user["has_requested_follow"] = False
            users_by_id[found_user["user_id"]] = public_user

    items = []
    for _score, mutual_count, candidate_id in selected:
        if candidate_id in users_by_id:
            items.append({**users_by_id[candidate_id], "mutual_count": mutual_count})

    return build_paginated_response(items=items, offset=offset, limit=limit, total=len(candidates))


@router.post("/crew/follow")
async def follow_user(body: CrewBody, user=Depends(get_current_user)):
    if body.user_id == user["user_id"]:
        raise HTTPException(400, "Cannot crew yourself")

    target = await db.users.find_one({"user_id": body.user_id})
    if not target:
        raise HTTPException(404, "User not found")

    existing = await db.crew.find_one({"follower": user["user_id"], "following": body.user_id})
    if existing:
        return {"ok": True, "status": "following"}

    is_private = bool(target.get("settings", {}).get("private_account", False))
    if is_private:
        existing_request = await db.follow_requests.find_one(
            {
                "requester_id": user["user_id"],
                "target_id": body.user_id,
                "status": "pending",
            }
        )
        if existing_request:
            return {"ok": True, "status": "requested", "request_id": existing_request["request_id"]}

        request_doc = {
            "request_id": f"req_{uuid.uuid4().hex[:12]}",
            "requester_id": user["user_id"],
            "target_id": body.user_id,
            "status": "pending",
            "created_at": now_utc(),
        }
        await db.follow_requests.insert_one(request_doc)
        await create_notification(
            user_id=body.user_id,
            type="follow_request",
            actor_id=user["user_id"],
            request_id=request_doc["request_id"],
        )
        return {"ok": True, "status": "requested", "request_id": request_doc["request_id"]}

    await db.crew.insert_one(
        {
            "follower": user["user_id"],
            "following": body.user_id,
            "created_at": now_utc(),
        }
    )
    await db.users.update_one({"user_id": body.user_id}, {"$inc": {"crew_count": 1}})
    await db.users.update_one({"user_id": user["user_id"]}, {"$inc": {"following_count": 1}})
    await create_notification(user_id=body.user_id, type="follow_started", actor_id=user["user_id"])
    return {"ok": True, "status": "following"}


@router.post("/crew/unfollow")
async def unfollow_user(body: CrewBody, user=Depends(get_current_user)):
    result = await db.crew.delete_one({"follower": user["user_id"], "following": body.user_id})
    if result.deleted_count:
        await db.users.update_one({"user_id": body.user_id}, {"$inc": {"crew_count": -1}})
        await db.users.update_one({"user_id": user["user_id"]}, {"$inc": {"following_count": -1}})
        return {"ok": True, "status": "unfollowed"}

    pending = await db.follow_requests.delete_one(
        {
            "requester_id": user["user_id"],
            "target_id": body.user_id,
            "status": "pending",
        }
    )
    if pending.deleted_count:
        return {"ok": True, "status": "request_canceled"}
    return {"ok": True, "status": "noop"}


@router.get("/crew")
async def list_crew(user=Depends(get_current_user)):
    following_ids = [item["following"] async for item in db.crew.find({"follower": user["user_id"]})]
    users = []
    if following_ids:
        async for followed_user in db.users.find(
            {"user_id": {"$in": following_ids}},
            {"_id": 0, "password_hash": 0},
        ):
            users.append(await build_user_public(followed_user))
    return users


@router.get("/crew/requests")
async def list_follow_requests(user=Depends(get_current_user)):
    requests = []
    async for request in db.follow_requests.find(
        {"target_id": user["user_id"], "status": "pending"},
        {"_id": 0},
    ).sort("created_at", -1):
        requester = await db.users.find_one(
            {"user_id": request["requester_id"]},
            {"_id": 0, "password_hash": 0},
        )
        request["requester"] = await build_user_public(requester) if requester else None
        requests.append(request)
    return requests


@router.post("/crew/requests/{request_id}/respond")
async def respond_follow_request(
    request_id: str,
    body: FollowRequestRespondBody,
    user=Depends(get_current_user),
):
    request = await db.follow_requests.find_one({"request_id": request_id, "target_id": user["user_id"]})
    if not request or request.get("status") != "pending":
        raise HTTPException(404, "Follow request not found")

    if body.accept:
        existing = await db.crew.find_one(
            {"follower": request["requester_id"], "following": request["target_id"]}
        )
        if not existing:
            await db.crew.insert_one(
                {
                    "follower": request["requester_id"],
                    "following": request["target_id"],
                    "created_at": now_utc(),
                }
            )
            await db.users.update_one({"user_id": request["target_id"]}, {"$inc": {"crew_count": 1}})
            await db.users.update_one({"user_id": request["requester_id"]}, {"$inc": {"following_count": 1}})
        await create_notification(
            user_id=request["requester_id"],
            type="follow_accepted",
            actor_id=user["user_id"],
            request_id=request_id,
        )

    await db.follow_requests.update_one(
        {"request_id": request_id},
        {"$set": {"status": "accepted" if body.accept else "declined"}},
    )
    await db.follow_requests.delete_one({"request_id": request_id})
    return {"ok": True, "status": "accepted" if body.accept else "declined"}


@router.post("/posts")
async def create_post(body: PostCreate, user=Depends(get_current_user)):
    payload = normalize_post_payload(
        media_url=body.media_url,
        caption=body.caption,
        type_value=body.type,
        title=body.title,
        body=body.body,
    )
    explicit_tags = await resolve_usernames_to_ids(body.tagged_usernames)
    mention_ids = await resolve_usernames_to_ids(payload.get("mentioned_usernames", []))
    target_ids = list({*explicit_tags, *mention_ids})
    allowed_target_ids = await filter_allowed_mentions(user["user_id"], target_ids, require_post_tag_permission=True)
    post = {
        "post_id": f"post_{uuid.uuid4().hex[:12]}",
        "user_id": user["user_id"],
        **payload,
        "tagged_user_ids": allowed_target_ids,
        "mentioned_user_ids": [user_id for user_id in allowed_target_ids if user_id in mention_ids],
        "reactions": {key: [] for key in REACTION_KEYS},
        "share_count": 0,
        "comments_enabled": bool(body.comments_enabled),
        "hide_reaction_counts": bool(body.hide_reaction_counts),
        "hide_share_count": bool(body.hide_share_count),
        "is_archived": False,
        "archived_at": None,
        "created_at": now_utc(),
    }
    await db.posts.insert_one(post)
    for target_user_id in allowed_target_ids:
        await create_notification(
            user_id=target_user_id,
            type="post_tag",
            actor_id=user["user_id"],
            post_id=post["post_id"],
        )
    return await serialize_post(post, user)


@router.get("/posts/feed")
async def feed(
    type: Optional[str] = None,
    scope: str = Query("all"),
    offset: int = Query(0, ge=0),
    limit: int = Query(12, ge=1, le=40),
    user=Depends(get_current_user),
):
    if scope not in {"all", "following", "recommended"}:
        raise HTTPException(400, "Invalid feed scope")

    query: Dict[str, Any] = {}
    if type:
        if type == "post":
            query["type"] = {"$in": ["post", "article"]}
        elif type == "click":
            query["type"] = "post"
        elif type == "reel":
            query["type"] = "reel"
        elif type == "clip":
            query["type"] = "reel"
        elif type == "explore":
            query["type"] = {"$in": ["post", "reel"]}
        elif type not in VALID_POST_TYPES:
            raise HTTPException(400, "Invalid feed type")
        else:
            query["type"] = type
    else:
        query["type"] = {"$ne": "story"}
    query["is_archived"] = {"$ne": True}

    following_ids = {item["following"] async for item in db.crew.find({"follower": user["user_id"]})}
    window_size = max(offset + limit * 4, 120)
    raw_posts = [post async for post in db.posts.find(query).sort("created_at", -1).limit(window_size)]
    author_ids = list({post["user_id"] for post in raw_posts})
    author_settings: dict[str, dict] = {}
    if author_ids:
        async for author in db.users.find({"user_id": {"$in": author_ids}}, {"_id": 0, "user_id": 1, "settings": 1}):
            author_settings[author["user_id"]] = author.get("settings", {})

    posts = []
    for post in raw_posts:
        settings = author_settings.get(post["user_id"], {})
        is_private = bool(settings.get("private_account", False))
        if is_private and post["user_id"] not in following_ids and post["user_id"] != user["user_id"]:
            continue
        posts.append(post)

    if scope == "following":
        ranked_posts = sorted(
            [post for post in posts if post["user_id"] in following_ids],
            key=lambda post: ensure_utc(post.get("created_at")) or now_utc(),
            reverse=True,
        )
    else:
        candidate_posts = posts
        if scope == "recommended":
            candidate_posts = [
                post
                for post in posts
                if post["user_id"] not in following_ids and post["user_id"] != user["user_id"]
            ]
        ranked_posts = await rank_posts_for_user(
            candidate_posts,
            user,
            feed_type="reel" if type in {"reel", "clip"} else "post",
            following_ids=following_ids,
        )
    total = len(ranked_posts)
    page_posts = ranked_posts[offset: offset + limit]
    serialized = await serialize_posts(page_posts, user)
    if len(raw_posts) == window_size:
        total = max(total, offset + len(serialized) + 1)
    return build_paginated_response(items=serialized, offset=offset, limit=limit, total=total)


@router.get("/posts/moments")
async def active_moments(user=Depends(get_current_user)):
    following_ids = {item["following"] async for item in db.crew.find({"follower": user["user_id"]})}
    allowed_user_ids = {user["user_id"], *following_ids}
    cutoff = now_utc().timestamp() - MOMENT_LIFETIME_SECONDS
    stories = []
    async for post in db.posts.find({"type": "story", "user_id": {"$in": list(allowed_user_ids)}}).sort("created_at", -1):
        created_at = ensure_utc(post.get("created_at"))
        if not created_at or created_at.timestamp() < cutoff:
            continue
        author = await db.users.find_one({"user_id": post["user_id"]}, {"_id": 0, "settings": 1})
        is_private = bool(author and author.get("settings", {}).get("private_account", False))
        if is_private and post["user_id"] not in following_ids and post["user_id"] != user["user_id"]:
            continue
        stories.append(post)
    return await serialize_posts(stories, user)


@router.get("/moments/archive")
async def get_my_moment_archive(user=Depends(get_current_user)):
    if not user.get("settings", {}).get("moment_archive_enabled", True):
        return []
    cutoff = now_utc().timestamp() - MOMENT_LIFETIME_SECONDS
    archived: list[dict] = []
    async for post in db.posts.find({"type": "story", "user_id": user["user_id"]}).sort("created_at", -1):
        created_at = ensure_utc(post.get("created_at"))
        if not created_at or created_at.timestamp() >= cutoff:
            continue
        archived.append(post)
    return await serialize_posts(archived, user)


@router.get("/users/{user_id}/moment-highlights")
async def get_user_moment_highlights(user_id: str, viewer=Depends(optional_user)):
    if not await can_view_private_content(user_id, viewer):
        return []
    highlights = [
        highlight
        async for highlight in db.moment_highlights.find({"user_id": user_id}, {"_id": 0}).sort("updated_at", -1)
    ]
    return [await serialize_moment_highlight(highlight, viewer) for highlight in highlights]


@router.post("/moments/highlights")
async def create_moment_highlight(body: MomentHighlightCreateBody, user=Depends(get_current_user)):
    moment_ids = list(dict.fromkeys(body.moment_ids))
    if not moment_ids:
        raise HTTPException(400, "Select at least one archived moment.")
    cutoff = now_utc().timestamp() - MOMENT_LIFETIME_SECONDS
    valid_moments: list[str] = []
    async for post in db.posts.find({"post_id": {"$in": moment_ids}, "user_id": user["user_id"], "type": "story"}, {"_id": 0, "post_id": 1, "created_at": 1}):
        created_at = ensure_utc(post.get("created_at"))
        if created_at and created_at.timestamp() < cutoff:
            valid_moments.append(post["post_id"])
    if not valid_moments:
        raise HTTPException(400, "Only expired moments from your archive can be highlighted.")
    highlight = {
        "highlight_id": f"hl_{uuid.uuid4().hex[:12]}",
        "user_id": user["user_id"],
        "title": body.title.strip(),
        "moment_ids": valid_moments,
        "created_at": now_utc(),
        "updated_at": now_utc(),
    }
    await db.moment_highlights.insert_one(highlight)
    return await serialize_moment_highlight(highlight, user)


@router.patch("/moments/highlights/{highlight_id}")
async def update_moment_highlight(highlight_id: str, body: MomentHighlightUpdateBody, user=Depends(get_current_user)):
    highlight = await db.moment_highlights.find_one({"highlight_id": highlight_id, "user_id": user["user_id"]}, {"_id": 0})
    if not highlight:
        raise HTTPException(404, "Highlight not found")
    moment_ids = list(highlight.get("moment_ids", []))
    if body.add_moment_ids:
        cutoff = now_utc().timestamp() - MOMENT_LIFETIME_SECONDS
        async for post in db.posts.find({"post_id": {"$in": body.add_moment_ids}, "user_id": user["user_id"], "type": "story"}, {"_id": 0, "post_id": 1, "created_at": 1}):
            created_at = ensure_utc(post.get("created_at"))
            if created_at and created_at.timestamp() < cutoff and post["post_id"] not in moment_ids:
                moment_ids.append(post["post_id"])
    if body.remove_moment_ids:
        moment_ids = [moment_id for moment_id in moment_ids if moment_id not in set(body.remove_moment_ids)]
    updates: dict[str, Any] = {"moment_ids": moment_ids, "updated_at": now_utc()}
    if body.title is not None:
        updates["title"] = body.title.strip()
    await db.moment_highlights.update_one({"highlight_id": highlight_id}, {"$set": updates})
    fresh = await db.moment_highlights.find_one({"highlight_id": highlight_id}, {"_id": 0})
    return await serialize_moment_highlight(fresh, user)


@router.delete("/moments/highlights/{highlight_id}")
async def delete_moment_highlight(highlight_id: str, user=Depends(get_current_user)):
    result = await db.moment_highlights.delete_one({"highlight_id": highlight_id, "user_id": user["user_id"]})
    if not result.deleted_count:
        raise HTTPException(404, "Highlight not found")
    return {"ok": True}


@router.get("/posts/saved")
async def saved_posts(
    offset: int = Query(0, ge=0),
    limit: int = Query(12, ge=1, le=40),
    user=Depends(get_current_user),
):
    total = await db.saved_posts.count_documents({"user_id": user["user_id"]})
    saved_rows = [
        item
        async for item in db.saved_posts.find(
            {"user_id": user["user_id"]},
            {"_id": 0, "post_id": 1},
        ).sort("created_at", -1).skip(offset).limit(limit)
    ]
    post_ids = [item["post_id"] for item in saved_rows]
    posts_by_id: dict[str, dict] = {}
    if post_ids:
        async for post in db.posts.find({"post_id": {"$in": post_ids}}):
            if post.get("is_archived") and post.get("user_id") != user["user_id"]:
                continue
            posts_by_id[post["post_id"]] = post
    ordered_posts = [posts_by_id[post_id] for post_id in post_ids if post_id in posts_by_id]
    serialized = await serialize_posts(ordered_posts, user)
    return build_paginated_response(items=serialized, offset=offset, limit=limit, total=total)


@router.post("/posts/{post_id}/save")
async def save_post(post_id: str, user=Depends(get_current_user)):
    post = await db.posts.find_one({"post_id": post_id})
    if not post:
        raise HTTPException(404, "Post not found")
    await ensure_post_is_visible(post, user)
    existing = await db.saved_posts.find_one({"post_id": post_id, "user_id": user["user_id"]})
    if not existing:
        await db.saved_posts.insert_one(
            {
                "save_id": f"save_{uuid.uuid4().hex[:12]}",
                "post_id": post_id,
                "user_id": user["user_id"],
                "created_at": now_utc(),
            }
        )
    return {"ok": True}


@router.delete("/posts/{post_id}/save")
async def unsave_post(post_id: str, user=Depends(get_current_user)):
    await db.saved_posts.delete_one({"post_id": post_id, "user_id": user["user_id"]})
    return {"ok": True}


@router.post("/posts/{post_id}/share")
async def share_post(post_id: str, user=Depends(get_current_user)):
    post = await db.posts.find_one({"post_id": post_id})
    if not post:
        raise HTTPException(404, "Post not found")
    await ensure_post_is_visible(post, user)

    await db.post_shares.insert_one(
        {
            "share_id": f"share_{uuid.uuid4().hex[:12]}",
            "post_id": post_id,
            "user_id": user["user_id"],
            "created_at": now_utc(),
        }
    )
    await db.posts.update_one({"post_id": post_id}, {"$inc": {"share_count": 1}})
    updated = await db.posts.find_one({"post_id": post_id})
    return {
        "ok": True,
        "share_count": int(updated.get("share_count", 0) or 0) if updated else 0,
        "share_url": f"/post/{post_id}",
    }


@router.get("/posts/user/{user_id}")
async def user_posts(
    user_id: str,
    offset: int = Query(0, ge=0),
    limit: int = Query(12, ge=1, le=40),
    include_archived: bool = Query(False),
    viewer=Depends(optional_user),
):
    if not await can_view_private_content(user_id, viewer):
        return build_paginated_response(items=[], offset=offset, limit=limit, total=0)

    query = {"user_id": user_id}
    if not include_archived or not viewer or viewer["user_id"] != user_id:
        query["is_archived"] = {"$ne": True}
    total = await db.posts.count_documents(query)
    posts = [
        post
        async for post in db.posts.find(query).sort("created_at", -1).skip(offset).limit(limit)
    ]
    serialized = await serialize_posts(posts, viewer)
    return build_paginated_response(items=serialized, offset=offset, limit=limit, total=total)


@router.get("/posts/{post_id}")
async def get_post(post_id: str, viewer=Depends(optional_user)):
    post = await db.posts.find_one({"post_id": post_id})
    if not post:
        raise HTTPException(404, "Post not found")
    await ensure_post_is_visible(post, viewer)
    return await serialize_post(post, viewer)


@router.patch("/posts/{post_id}/archive")
async def archive_post(post_id: str, body: PostArchiveBody, user=Depends(get_current_user)):
    post = await db.posts.find_one({"post_id": post_id}, {"_id": 0})
    if not post:
        raise HTTPException(404, "Post not found")
    if post["user_id"] != user["user_id"]:
        raise HTTPException(403, "Only the author can archive this post.")
    if post.get("type") not in {"post", "reel"}:
        raise HTTPException(400, "Only clicks and clips can be archived.")

    updates = {
        "is_archived": bool(body.archived),
        "archived_at": now_utc() if body.archived else None,
    }
    await db.posts.update_one({"post_id": post_id}, {"$set": updates})
    fresh = await db.posts.find_one({"post_id": post_id}, {"_id": 0})
    return await serialize_post(fresh, user)


@router.delete("/posts/{post_id}")
async def delete_post(post_id: str, user=Depends(get_current_user)):
    post = await db.posts.find_one({"post_id": post_id}, {"_id": 0})
    if not post:
        raise HTTPException(404, "Post not found")
    if post["user_id"] != user["user_id"]:
        raise HTTPException(403, "Only the author can delete this post.")
    if post.get("type") not in {"post", "reel"}:
        raise HTTPException(400, "Only clicks and clips can be deleted here.")

    comment_ids = [
        comment["comment_id"]
        async for comment in db.comments.find({"post_id": post_id}, {"_id": 0, "comment_id": 1})
    ]
    await db.posts.delete_one({"post_id": post_id})
    await db.comments.delete_many({"post_id": post_id})
    await db.saved_posts.delete_many({"post_id": post_id})
    await db.post_shares.delete_many({"post_id": post_id})
    await db.notifications.delete_many({"post_id": post_id})
    if comment_ids:
        await db.notifications.delete_many({"comment_id": {"$in": comment_ids}})
    return {"ok": True}


@router.get("/posts/{post_id}/comments")
async def list_comments(
    post_id: str,
    offset: int = Query(0, ge=0),
    limit: int = Query(20, ge=1, le=50),
    viewer=Depends(optional_user),
):
    post = await db.posts.find_one({"post_id": post_id})
    if not post:
        raise HTTPException(404, "Post not found")
    await ensure_post_is_visible(post, viewer)

    root_filter = {
        "post_id": post_id,
        "$or": [{"parent_comment_id": None}, {"parent_comment_id": {"$exists": False}}],
    }
    total = await db.comments.count_documents(root_filter)
    root_docs = [
        comment
        async for comment in db.comments.find(root_filter).sort("created_at", 1).skip(offset).limit(limit)
    ]
    root_ids = [comment["comment_id"] for comment in root_docs]

    descendants: list[dict] = []
    frontier = list(root_ids)
    while frontier:
        current_frontier = frontier
        frontier = []
        async for reply in db.comments.find(
            {"post_id": post_id, "parent_comment_id": {"$in": current_frontier}}
        ).sort("created_at", 1):
            descendants.append(reply)
            frontier.append(reply["comment_id"])

    all_comments = root_docs + descendants
    serialized_by_id: Dict[str, dict] = {}
    ordered: list[dict] = []
    for comment in all_comments:
        serialized = await serialize_comment(comment, viewer)
        serialized["replies"] = []
        serialized_by_id[serialized["comment_id"]] = serialized
        ordered.append(serialized)

    root_comments: list[dict] = []
    for comment in ordered:
        parent_id = comment.get("parent_comment_id")
        if parent_id and parent_id in serialized_by_id:
            serialized_by_id[parent_id]["replies"].append(comment)
        else:
            root_comments.append(comment)
    return build_paginated_response(items=root_comments, offset=offset, limit=limit, total=total)


@router.post("/posts/{post_id}/comments")
async def add_comment(post_id: str, body: CommentCreateBody, user=Depends(get_current_user)):
    post = await db.posts.find_one({"post_id": post_id})
    if not post:
        raise HTTPException(404, "Post not found")
    await ensure_post_is_visible(post, user)
    if not post.get("comments_enabled", True):
        raise HTTPException(403, "Comments are turned off for this entry")
    text = body.text.strip()
    if not text:
        raise HTTPException(400, "Comment text is required")
    if len(text) > 500:
        raise HTTPException(400, "Comment is too long")

    post_owner = await db.users.find_one({"user_id": post["user_id"]}, {"_id": 0, "settings": 1})
    parent_comment = None
    if body.parent_comment_id:
        if not post_owner or not post_owner.get("settings", {}).get("allow_comment_replies", True):
            raise HTTPException(403, "Replies are turned off for this post")
        parent_comment = await db.comments.find_one(
            {"comment_id": body.parent_comment_id, "post_id": post_id},
            {"_id": 0},
        )
        if not parent_comment:
            raise HTTPException(404, "Parent comment not found")

    mentioned_ids = await filter_allowed_mentions(
        user["user_id"],
        await resolve_usernames_to_ids(extract_mentions(text)),
    )
    comment = {
        "comment_id": f"comment_{uuid.uuid4().hex[:12]}",
        "post_id": post_id,
        "user_id": user["user_id"],
        "text": text,
        "parent_comment_id": body.parent_comment_id,
        "mentioned_user_ids": mentioned_ids,
        "reactions": {key: [] for key in REACTION_KEYS},
        "created_at": now_utc(),
    }
    await db.comments.insert_one(comment)
    if post["user_id"] != user["user_id"]:
        await create_notification(
            user_id=post["user_id"],
            type="post_comment",
            actor_id=user["user_id"],
            post_id=post_id,
            comment_text=text[:120],
            comment_id=comment["comment_id"],
        )
        await db.users.update_one({"user_id": post["user_id"]}, {"$inc": {"points": 2}})
    if parent_comment and parent_comment["user_id"] not in {user["user_id"], post["user_id"]}:
        await create_notification(
            user_id=parent_comment["user_id"],
            type="comment_reply",
            actor_id=user["user_id"],
            post_id=post_id,
            comment_text=text[:120],
            comment_id=comment["comment_id"],
        )
    for mentioned_user_id in mentioned_ids:
        await create_notification(
            user_id=mentioned_user_id,
            type="comment_mention",
            actor_id=user["user_id"],
            post_id=post_id,
            comment_text=text[:120],
            comment_id=comment["comment_id"],
        )
    return await serialize_comment(comment, user)


@router.patch("/comments/{comment_id}")
async def update_comment(comment_id: str, body: CommentUpdateBody, user=Depends(get_current_user)):
    comment = await db.comments.find_one({"comment_id": comment_id}, {"_id": 0})
    if not comment:
        raise HTTPException(404, "Comment not found")
    if comment["user_id"] != user["user_id"]:
        raise HTTPException(403, "Only the author can edit this comment")

    post = await db.posts.find_one({"post_id": comment["post_id"]})
    if not post:
        raise HTTPException(404, "Post not found")
    await ensure_post_is_visible(post, user)

    text = body.text.strip()
    if not text:
        raise HTTPException(400, "Comment text is required")
    if len(text) > 500:
        raise HTTPException(400, "Comment is too long")

    mentioned_ids = await filter_allowed_mentions(
        user["user_id"],
        await resolve_usernames_to_ids(extract_mentions(text)),
    )
    previous_mentioned_ids = set(comment.get("mentioned_user_ids", []))
    await db.comments.update_one(
        {"comment_id": comment_id},
        {
            "$set": {
                "text": text,
                "mentioned_user_ids": mentioned_ids,
                "edited_at": now_utc(),
            }
        },
    )
    updated = await db.comments.find_one({"comment_id": comment_id}, {"_id": 0})
    for mentioned_user_id in mentioned_ids:
        if mentioned_user_id in previous_mentioned_ids:
            continue
        await create_notification(
            user_id=mentioned_user_id,
            type="comment_mention",
            actor_id=user["user_id"],
            post_id=comment["post_id"],
            comment_text=text[:120],
            comment_id=comment_id,
        )
    return await serialize_comment(updated, user)


@router.delete("/comments/{comment_id}")
async def delete_comment(comment_id: str, user=Depends(get_current_user)):
    comment = await db.comments.find_one({"comment_id": comment_id}, {"_id": 0})
    if not comment:
        raise HTTPException(404, "Comment not found")

    post = await db.posts.find_one({"post_id": comment["post_id"]}, {"_id": 0, "user_id": 1})
    if not post:
        raise HTTPException(404, "Post not found")
    if user["user_id"] not in {comment["user_id"], post["user_id"]}:
        raise HTTPException(403, "You cannot delete this comment")

    comment_ids = await collect_comment_descendant_ids(comment["post_id"], comment_id)
    await db.comments.delete_many({"comment_id": {"$in": comment_ids}})
    await db.notifications.delete_many({"comment_id": {"$in": comment_ids}})
    return {"ok": True, "deleted_count": len(comment_ids)}


@router.post("/comments/{comment_id}/report")
async def report_comment(comment_id: str, body: CommentReportBody, user=Depends(get_current_user)):
    comment = await db.comments.find_one({"comment_id": comment_id}, {"_id": 0, "post_id": 1, "user_id": 1})
    if not comment:
        raise HTTPException(404, "Comment not found")
    if comment["user_id"] == user["user_id"]:
        raise HTTPException(400, "You cannot report your own comment")

    report = {
        "report_id": f"comment_report_{uuid.uuid4().hex[:12]}",
        "comment_id": comment_id,
        "post_id": comment["post_id"],
        "reporter_id": user["user_id"],
        "reason": (body.reason or "").strip(),
        "created_at": now_utc(),
    }
    await db.reported_comments.insert_one(report)
    return {"ok": True}


@router.post("/comments/{comment_id}/react")
async def react_to_comment(comment_id: str, body: CommentReactBody, user=Depends(get_current_user)):
    if body.reaction not in ("thumbs_up", "heart", "fire", "beast_mode"):
        raise HTTPException(400, "Invalid reaction")

    comment = await db.comments.find_one({"comment_id": comment_id})
    if not comment:
        raise HTTPException(404, "Comment not found")

    post = await db.posts.find_one({"post_id": comment["post_id"]})
    if not post:
        raise HTTPException(404, "Post not found")
    await ensure_post_is_visible(post, user)

    reactions = comment.get("reactions", {key: [] for key in REACTION_KEYS})
    previous = None
    for reaction, values in reactions.items():
        if user["user_id"] in values:
            previous = reaction
            values.remove(user["user_id"])

    if previous != body.reaction:
        reactions[body.reaction].append(user["user_id"])
        if comment["user_id"] != user["user_id"]:
            await create_notification(
                user_id=comment["user_id"],
                type="comment_reaction",
                actor_id=user["user_id"],
                post_id=comment["post_id"],
                comment_text=comment.get("text", "")[:120],
                comment_id=comment_id,
            )

    await db.comments.update_one({"comment_id": comment_id}, {"$set": {"reactions": reactions}})
    updated = await db.comments.find_one({"comment_id": comment_id}, {"_id": 0})
    return await serialize_comment(updated, user)


@router.get("/comments/{comment_id}/reactions")
async def list_comment_reactions(
    comment_id: str,
    reaction: str = Query("all"),
    offset: int = Query(0, ge=0),
    limit: int = Query(20, ge=1, le=50),
    viewer=Depends(get_current_user),
):
    comment = await db.comments.find_one({"comment_id": comment_id}, {"_id": 0})
    if not comment:
        raise HTTPException(404, "Comment not found")

    post = await db.posts.find_one({"post_id": comment["post_id"]})
    if not post:
        raise HTTPException(404, "Post not found")
    await ensure_post_is_visible(post, viewer)

    reactions = comment.get("reactions", {}) or {}
    normalized_reactions = {key: list(reactions.get(key, [])) for key in REACTION_KEYS}
    if reaction != "all" and reaction not in REACTION_KEYS:
        raise HTTPException(400, "Invalid reaction filter")

    reaction_map: dict[str, str] = {}
    if reaction == "all":
        for reaction_key in REACTION_KEYS:
            for user_id in normalized_reactions.get(reaction_key, []):
                reaction_map[user_id] = reaction_key
    else:
        for user_id in normalized_reactions.get(reaction, []):
            reaction_map[user_id] = reaction

    viewer_connected_ids = await get_connected_ids(viewer["user_id"])
    viewer_following_ids = await get_following_ids(viewer["user_id"])
    ordered_user_ids = sorted(
        reaction_map.keys(),
        key=lambda user_id: (
            0 if user_id in viewer_connected_ids else 1,
            0 if user_id in viewer_following_ids else 1,
            user_id,
        ),
    )
    page_ids, has_more = paginate_ids(ordered_user_ids, offset, limit)

    users_by_id: dict[str, dict] = {}
    if page_ids:
        async for found_user in db.users.find(
            {"user_id": {"$in": page_ids}},
            {"_id": 0, "password_hash": 0},
        ):
            public_user = await build_user_public(found_user)
            public_user["is_crew_mate"] = found_user["user_id"] in viewer_connected_ids
            users_by_id[found_user["user_id"]] = public_user

    items = [
        {
            "user": users_by_id[user_id],
            "reaction": reaction_map[user_id],
            "is_crew_mate": bool(users_by_id[user_id].get("is_crew_mate")),
        }
        for user_id in page_ids
        if user_id in users_by_id
    ]

    return {
        "items": items,
        "offset": offset,
        "next_offset": offset + len(items),
        "has_more": has_more,
        "total": len(ordered_user_ids),
        "reaction_counts": {key: format_compact_number(len(value)) for key, value in normalized_reactions.items()},
    }


@router.post("/posts/{post_id}/react")
async def react(post_id: str, body: ReactBody, user=Depends(get_current_user)):
    if body.reaction not in ("thumbs_up", "heart", "fire", "beast_mode"):
        raise HTTPException(400, "Invalid reaction")

    post = await db.posts.find_one({"post_id": post_id})
    if not post:
        raise HTTPException(404, "Post not found")
    await ensure_post_is_visible(post, user)

    reactions = post.get("reactions", {key: [] for key in REACTION_KEYS})
    previous = None
    for reaction, values in reactions.items():
        if user["user_id"] in values:
            previous = reaction
            values.remove(user["user_id"])

    if previous != body.reaction:
        reactions[body.reaction].append(user["user_id"])
        points_delta = {"thumbs_up": 2, "heart": 3, "fire": 5, "beast_mode": 10}[body.reaction]
        if post["user_id"] != user["user_id"]:
            await create_notification(
                user_id=post["user_id"],
                type="post_reaction",
                actor_id=user["user_id"],
                post_id=post_id,
            )
    else:
        points_delta = -{"thumbs_up": 2, "heart": 3, "fire": 5, "beast_mode": 10}[previous]

    await db.posts.update_one({"post_id": post_id}, {"$set": {"reactions": reactions}})
    if points_delta and post["user_id"] != user["user_id"]:
        await db.users.update_one({"user_id": post["user_id"]}, {"$inc": {"points": points_delta}})

    updated = await db.posts.find_one({"post_id": post_id})
    return await serialize_post(updated, user)


@router.get("/posts/{post_id}/reactions")
async def list_post_reactions(
    post_id: str,
    reaction: str = Query("all"),
    offset: int = Query(0, ge=0),
    limit: int = Query(20, ge=1, le=50),
    viewer=Depends(get_current_user),
):
    post = await db.posts.find_one({"post_id": post_id})
    if not post:
        raise HTTPException(404, "Post not found")
    await ensure_post_is_visible(post, viewer)
    if post.get("hide_reaction_counts") and viewer["user_id"] != post["user_id"]:
        raise HTTPException(403, "Reaction totals are hidden for this entry")

    reactions = post.get("reactions", {}) or {}
    normalized_reactions = {key: list(reactions.get(key, [])) for key in REACTION_KEYS}
    if reaction != "all" and reaction not in REACTION_KEYS:
        raise HTTPException(400, "Invalid reaction filter")

    reaction_map: dict[str, str] = {}
    if reaction == "all":
        for reaction_key in REACTION_KEYS:
            for user_id in normalized_reactions.get(reaction_key, []):
                reaction_map[user_id] = reaction_key
    else:
        for user_id in normalized_reactions.get(reaction, []):
            reaction_map[user_id] = reaction

    viewer_connected_ids = await get_connected_ids(viewer["user_id"])
    viewer_following_ids = await get_following_ids(viewer["user_id"])
    ordered_user_ids = sorted(
        reaction_map.keys(),
        key=lambda user_id: (
            0 if user_id in viewer_connected_ids else 1,
            0 if user_id in viewer_following_ids else 1,
            user_id,
        ),
    )
    page_ids, has_more = paginate_ids(ordered_user_ids, offset, limit)

    users_by_id: dict[str, dict] = {}
    if page_ids:
        async for found_user in db.users.find(
            {"user_id": {"$in": page_ids}},
            {"_id": 0, "password_hash": 0},
        ):
            public_user = await build_user_public(found_user)
            public_user["is_crew_mate"] = found_user["user_id"] in viewer_connected_ids
            users_by_id[found_user["user_id"]] = public_user

    items = [
        {
            "user": users_by_id[user_id],
            "reaction": reaction_map[user_id],
            "is_crew_mate": bool(users_by_id[user_id].get("is_crew_mate")),
        }
        for user_id in page_ids
        if user_id in users_by_id
    ]

    return {
        "items": items,
        "offset": offset,
        "next_offset": offset + len(items),
        "has_more": has_more,
        "total": len(ordered_user_ids),
        "reaction_counts": {key: format_compact_number(len(value)) for key, value in normalized_reactions.items()},
    }


@router.get("/activity")
async def get_activity(
    offset: int = Query(0, ge=0),
    limit: int = Query(20, ge=1, le=50),
    user=Depends(get_current_user),
):
    total = await db.notifications.count_documents({"user_id": user["user_id"]})
    notifications = []
    async for notification in db.notifications.find({"user_id": user["user_id"]}).sort("created_at", -1).skip(offset).limit(limit):
        notifications.append(await serialize_notification(notification))
    return build_paginated_response(items=notifications, offset=offset, limit=limit, total=total)


@router.post("/activity/{notification_id}/read")
async def mark_activity_read(notification_id: str, user=Depends(get_current_user)):
    await db.notifications.update_one(
        {"notification_id": notification_id, "user_id": user["user_id"]},
        {"$set": {"is_read": True}},
    )
    return {"ok": True}


@router.post("/activity/read-all")
async def mark_all_activity_read(user=Depends(get_current_user)):
    await db.notifications.update_many({"user_id": user["user_id"]}, {"$set": {"is_read": True}})
    return {"ok": True}


@router.post("/metrics")
async def add_metric(body: MetricCreate, user=Depends(get_current_user)):
    metric = {
        "metric_id": f"m_{uuid.uuid4().hex[:12]}",
        "user_id": user["user_id"],
        **body.model_dump(),
        "created_at": now_utc(),
    }
    await db.metrics.insert_one(metric)
    metric.pop("_id", None)
    return metric


@router.get("/metrics")
async def get_metrics(
    offset: int = Query(0, ge=0),
    limit: int = Query(20, ge=1, le=50),
    user=Depends(get_current_user),
):
    total = await db.metrics.count_documents({"user_id": user["user_id"]})
    metrics = []
    async for metric in db.metrics.find({"user_id": user["user_id"]}, {"_id": 0}).sort("created_at", -1).skip(offset).limit(limit):
        metrics.append(metric)
    return build_paginated_response(items=metrics, offset=offset, limit=limit, total=total)


@router.post("/workouts")
async def add_workout(body: WorkoutCreate, user=Depends(get_current_user)):
    workout = {
        "workout_id": f"w_{uuid.uuid4().hex[:12]}",
        "user_id": user["user_id"],
        **body.model_dump(),
        "created_at": now_utc(),
    }
    await db.workouts.insert_one(workout)
    workout.pop("_id", None)
    await db.users.update_one({"user_id": user["user_id"]}, {"$inc": {"points": 15}})
    return workout


@router.get("/workouts")
async def get_workouts(
    offset: int = Query(0, ge=0),
    limit: int = Query(20, ge=1, le=50),
    user=Depends(get_current_user),
):
    total = await db.workouts.count_documents({"user_id": user["user_id"]})
    workouts = []
    async for workout in db.workouts.find({"user_id": user["user_id"]}, {"_id": 0}).sort("created_at", -1).skip(offset).limit(limit):
        workouts.append(workout)
    return build_paginated_response(items=workouts, offset=offset, limit=limit, total=total)
