import random
import uuid

from fastapi import APIRouter, Depends, HTTPException

from app.db import db
from app.dependencies import get_current_user, optional_user
from app.schemas import CommunityCreateBody, CommunityPostBody
from app.services.serializers import serialize_community, serialize_post, serialize_posts
from app.services.startup import DEMO_MEDIA
from app.utils import REACTION_KEYS, extract_hashtags, now_utc


router = APIRouter()


@router.post("/communities")
async def create_community(body: CommunityCreateBody, user=Depends(get_current_user)):
    community_id = f"com_{uuid.uuid4().hex[:12]}"
    cover = body.cover or random.choice(DEMO_MEDIA)
    community = {
        "community_id": community_id,
        "name": body.name,
        "description": body.description,
        "cover": cover,
        "is_public": body.is_public,
        "members": [user["user_id"]],
        "created_by": user["user_id"],
        "created_at": now_utc(),
    }
    await db.communities.insert_one(community)
    return await serialize_community(community, user)


@router.get("/communities")
async def list_communities(q: str = "", user=Depends(optional_user)):
    query = {}
    if q:
        query = {"name": {"$regex": q, "$options": "i"}}

    communities = []
    async for community in db.communities.find(query).limit(60):
        communities.append(await serialize_community(community, user))
    return communities


@router.get("/communities/mine")
async def my_communities(user=Depends(get_current_user)):
    communities = []
    async for community in db.communities.find({"members": user["user_id"]}):
        communities.append(await serialize_community(community, user))
    return communities


@router.get("/communities/{community_id}")
async def get_community(community_id: str, user=Depends(optional_user)):
    community = await db.communities.find_one({"community_id": community_id})
    if not community:
        raise HTTPException(404, "Not found")
    return await serialize_community(community, user)


@router.post("/communities/{community_id}/join")
async def join_community(community_id: str, user=Depends(get_current_user)):
    community = await db.communities.find_one({"community_id": community_id})
    if not community:
        raise HTTPException(404, "Not found")
    await db.communities.update_one(
        {"community_id": community_id},
        {"$addToSet": {"members": user["user_id"]}},
    )
    fresh = await db.communities.find_one({"community_id": community_id})
    return await serialize_community(fresh, user)


@router.post("/communities/{community_id}/leave")
async def leave_community(community_id: str, user=Depends(get_current_user)):
    await db.communities.update_one(
        {"community_id": community_id},
        {"$pull": {"members": user["user_id"]}},
    )
    fresh = await db.communities.find_one({"community_id": community_id})
    return await serialize_community(fresh, user)


@router.get("/communities/{community_id}/posts")
async def community_posts(community_id: str, viewer=Depends(optional_user)):
    posts = []
    async for post in db.posts.find({"community_id": community_id}).sort("created_at", -1).limit(60):
        posts.append(post)
    return await serialize_posts(posts, viewer)


@router.post("/communities/{community_id}/posts")
async def post_to_community(community_id: str, body: CommunityPostBody, user=Depends(get_current_user)):
    community = await db.communities.find_one({"community_id": community_id})
    if not community or user["user_id"] not in community.get("members", []):
        raise HTTPException(403, "Join the community first")
    media_url = (body.media_url or "").strip()
    if not media_url.startswith(("http://", "https://")):
        raise HTTPException(400, "Media URL must be an absolute http(s) URL")
    normalized_type = (body.type or "post").strip().lower()
    if normalized_type not in {"post", "reel"}:
        raise HTTPException(400, "Invalid post type")
    caption = (body.caption or "").strip()

    post = {
        "post_id": f"post_{uuid.uuid4().hex[:12]}",
        "user_id": user["user_id"],
        "community_id": community_id,
        "media_url": media_url,
        "caption": caption,
        "type": normalized_type,
        "hashtags": extract_hashtags(caption),
        "reactions": {key: [] for key in REACTION_KEYS},
        "share_count": 0,
        "created_at": now_utc(),
    }
    await db.posts.insert_one(post)
    return await serialize_post(post, user)
