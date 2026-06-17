import json
import os
import uuid
from collections import defaultdict
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, WebSocket, WebSocketDisconnect
from starlette.websockets import WebSocketState

from app.db import db
from app.dependencies import get_current_user, optional_user
from app.schemas import LiveGuestRespondBody, LiveStartBody
from app.security import decode_token
from app.services.ai_features import build_live_room_ai_analytics
from app.services.crypto import encrypt_text
from app.services.integrations import agora_expiry_timestamp, env_set, send_push
from app.services.recommendations import rank_live_sessions_for_user
from app.services.serializers import build_user_public, serialize_live_comment, serialize_live_session, serialize_stage
from app.utils import now_utc


router = APIRouter()


class LiveRoomConnectionManager:
    def __init__(self) -> None:
        self.connections: dict[str, dict[str, set[WebSocket]]] = defaultdict(lambda: defaultdict(set))

    async def connect(self, room_key: str, user_id: str, websocket: WebSocket) -> None:
        await websocket.accept()
        self.connections[room_key][user_id].add(websocket)

    def disconnect(self, room_key: str, user_id: str, websocket: WebSocket) -> None:
        room = self.connections.get(room_key)
        if not room:
            return
        user_sockets = room.get(user_id)
        if not user_sockets:
            return
        user_sockets.discard(websocket)
        if not user_sockets:
            room.pop(user_id, None)
        if not room:
            self.connections.pop(room_key, None)

    async def send_personal(self, websocket: WebSocket, event: dict[str, Any]) -> None:
        if websocket.application_state == WebSocketState.CONNECTED:
            await websocket.send_text(json.dumps(event))

    async def broadcast(self, room_key: str, event: dict[str, Any], exclude_user_id: str | None = None) -> None:
        for user_id, sockets in list(self.connections.get(room_key, {}).items()):
            if exclude_user_id and user_id == exclude_user_id:
                continue
            for socket in list(sockets):
                if socket.application_state != WebSocketState.CONNECTED:
                    self.disconnect(room_key, user_id, socket)
                    continue
                await socket.send_text(json.dumps(event))

    def viewer_count(self, room_key: str) -> int:
        return len(self.connections.get(room_key, {}))


manager = LiveRoomConnectionManager()


def room_key(room_type: str, room_id: str) -> str:
    return f"{room_type}:{room_id}"


async def public_users_for_ids(user_ids: list[str]) -> list[dict]:
    users: list[dict] = []
    if not user_ids:
        return users
    async for user in db.users.find({"user_id": {"$in": user_ids}}, {"_id": 0, "password_hash": 0}):
        users.append(await build_user_public(user))
    return users


def build_agora_token(channel: str, user_id: str, role: str) -> dict:
    from agora_token_builder import RtcTokenBuilder

    expire_ts = agora_expiry_timestamp()
    role_int = 1 if role == "host" else 2
    uid = abs(hash(f"{channel}:{user_id}")) % (10**9)
    token = RtcTokenBuilder.buildTokenWithUid(
        os.environ["AGORA_APP_ID"],
        os.environ["AGORA_APP_CERTIFICATE"],
        channel,
        uid,
        role_int,
        expire_ts,
    )
    return {
        "enabled": True,
        "app_id": os.environ["AGORA_APP_ID"],
        "channel": channel,
        "uid": uid,
        "token": token,
        "role": role,
        "expires_at": expire_ts,
    }


async def can_view_user_live(target_user_id: str, viewer: dict | None) -> bool:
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


async def get_active_live_session(live_id: str) -> dict:
    live = await db.live_sessions.find_one({"live_id": live_id}, {"_id": 0})
    if not live:
        raise HTTPException(404, "Live session not found")
    if live.get("status") != "live":
        raise HTTPException(400, "Live session is not active")
    return live


async def ensure_room_available(room_type: str, room_id: str) -> dict:
    if room_type == "live":
        live = await get_active_live_session(room_id)
        return {"room_type": "live", "room_id": room_id, "host_id": live["host_id"], "entity": live}
    if room_type == "stage":
        stage = await db.stage_sessions.find_one({"stage_id": room_id}, {"_id": 0})
        if not stage:
            raise HTTPException(404, "Stage not found")
        serialized = await serialize_stage(stage)
        if serialized["status"] != "live":
            raise HTTPException(400, "Stage is not live")
        return {"room_type": "stage", "room_id": room_id, "host_id": stage["host_id"], "entity": stage}
    raise HTTPException(400, "Unsupported room type")


async def sync_live_viewer_count(live_id: str) -> None:
    await db.live_sessions.update_one(
        {"live_id": live_id},
        {"$set": {"viewer_count": manager.viewer_count(room_key("live", live_id))}},
    )


async def recent_room_comments(room_type: str, room_id: str, *, limit: int = 80) -> list[dict]:
    comments: list[dict] = []
    async for comment in db.live_comments.find(
        {"room_type": room_type, "room_id": room_id},
        {"_id": 0},
    ).sort("created_at", -1).limit(limit):
        comments.append(comment)
    comments.reverse()
    return comments


@router.post("/live/start")
async def start_live(body: LiveStartBody, user=Depends(get_current_user)):
    existing = await db.live_sessions.find_one({"host_id": user["user_id"], "status": "live"}, {"_id": 0})
    if existing:
        return await serialize_live_session(existing, user)

    live = {
        "live_id": f"live_{uuid.uuid4().hex[:12]}",
        "host_id": user["user_id"],
        "title": (body.title or "").strip() or f"{user.get('name', 'Athlete')} is live",
        "topic": (body.topic or "").strip(),
        "cover_image": (body.cover_image or "").strip() or user.get("avatar", ""),
        "status": "live",
        "viewer_count": 0,
        "like_count": 0,
        "comment_count": 0,
        "comments_enabled": bool(body.comments_enabled),
        "pinned_comment_id": None,
        "guest_user_ids": [],
        "pending_guest_request_user_ids": [],
        "started_at": now_utc(),
        "ended_at": None,
    }
    await db.live_sessions.insert_one(live)

    follower_ids: list[str] = []
    async for row in db.crew.find({"following": user["user_id"]}, {"_id": 0, "follower": 1}):
        follower_ids.append(row["follower"])
    if follower_ids:
        await send_push(
            follower_ids,
            "Live Now",
            f"{user.get('name', 'Someone')} just started a live session.",
            {"type": "live_started", "live_id": live["live_id"]},
        )
    return await serialize_live_session(live, user)


@router.get("/live")
async def list_live_sessions(user=Depends(get_current_user)):
    sessions = []
    async for live in db.live_sessions.find({"status": "live"}).sort("started_at", -1).limit(100):
        if not await can_view_user_live(live["host_id"], user):
            continue
        live = dict(live)
        live["viewer_count"] = manager.viewer_count(room_key("live", live["live_id"])) or int(live.get("viewer_count", 0) or 0)
        sessions.append(live)
    ranked_sessions = await rank_live_sessions_for_user(sessions, user)
    return [await serialize_live_session(live, user) for live in ranked_sessions]


@router.get("/live/user/{user_id}/active")
async def get_user_active_live(user_id: str, viewer=Depends(optional_user)):
    if not await can_view_user_live(user_id, viewer):
        return None
    live = await db.live_sessions.find_one({"host_id": user_id, "status": "live"}, {"_id": 0})
    if not live:
        return None
    live["viewer_count"] = manager.viewer_count(room_key("live", live["live_id"])) or int(live.get("viewer_count", 0) or 0)
    return await serialize_live_session(live, viewer)


@router.get("/live/{live_id}")
async def get_live_session(live_id: str, viewer=Depends(optional_user)):
    live = await db.live_sessions.find_one({"live_id": live_id}, {"_id": 0})
    if not live:
        raise HTTPException(404, "Live session not found")
    if not await can_view_user_live(live["host_id"], viewer):
        raise HTTPException(403, "Private live")
    live["viewer_count"] = manager.viewer_count(room_key("live", live["live_id"])) or int(live.get("viewer_count", 0) or 0)
    return await serialize_live_session(live, viewer)


@router.post("/live/{live_id}/end")
async def end_live_session(live_id: str, user=Depends(get_current_user)):
    live = await db.live_sessions.find_one({"live_id": live_id}, {"_id": 0})
    if not live:
        raise HTTPException(404, "Live session not found")
    if live["host_id"] != user["user_id"]:
        raise HTTPException(403, "Only the host can end this live session")
    await db.live_sessions.update_one(
        {"live_id": live_id},
        {"$set": {"status": "ended", "ended_at": now_utc(), "viewer_count": 0, "pending_guest_request_user_ids": [], "guest_user_ids": []}},
    )
    updated = await db.live_sessions.find_one({"live_id": live_id}, {"_id": 0})
    return await serialize_live_session(updated, user)


@router.get("/live/{live_id}/stream-access")
async def live_stream_access(live_id: str, user=Depends(get_current_user)):
    live = await get_active_live_session(live_id)
    if not await can_view_user_live(live["host_id"], user):
        raise HTTPException(403, "Private live")

    if not (env_set("AGORA_APP_ID") and env_set("AGORA_APP_CERTIFICATE")):
        return {
            "enabled": False,
            "reason": "Agora not configured on the backend.",
            "role": "host" if user["user_id"] == live["host_id"] or user["user_id"] in (live.get("guest_user_ids") or []) else "audience",
            "channel": live["live_id"],
        }

    role = "host" if user["user_id"] == live["host_id"] or user["user_id"] in (live.get("guest_user_ids") or []) else "audience"
    return build_agora_token(live["live_id"], user["user_id"], role)


@router.get("/live/{live_id}/guest-requests")
async def get_live_guest_requests(live_id: str, user=Depends(get_current_user)):
    live = await db.live_sessions.find_one({"live_id": live_id}, {"_id": 0})
    if not live:
        raise HTTPException(404, "Live session not found")
    if live["host_id"] != user["user_id"]:
        raise HTTPException(403, "Only the host can view guest requests")
    return await public_users_for_ids(live.get("pending_guest_request_user_ids", []) or [])


@router.post("/live/{live_id}/guest-request")
async def request_live_guest_slot(live_id: str, user=Depends(get_current_user)):
    live = await get_active_live_session(live_id)
    if user["user_id"] == live["host_id"]:
        raise HTTPException(400, "Host is already on stream")
    if user["user_id"] in (live.get("guest_user_ids") or []):
        return {"ok": True, "status": "joined"}
    if user["user_id"] in (live.get("pending_guest_request_user_ids") or []):
        return {"ok": True, "status": "pending"}

    await db.live_sessions.update_one(
        {"live_id": live_id},
        {"$addToSet": {"pending_guest_request_user_ids": user["user_id"]}},
    )
    public_user = await build_user_public(user)
    await manager.broadcast(
        room_key("live", live_id),
        {
            "type": "guest.request.created",
            "room_type": "live",
            "room_id": live_id,
            "user": public_user,
        },
    )
    return {"ok": True, "status": "pending"}


@router.post("/live/{live_id}/guest-requests/{target_user_id}/respond")
async def respond_live_guest_request(live_id: str, target_user_id: str, body: LiveGuestRespondBody, user=Depends(get_current_user)):
    live = await db.live_sessions.find_one({"live_id": live_id}, {"_id": 0})
    if not live:
        raise HTTPException(404, "Live session not found")
    if live["host_id"] != user["user_id"]:
        raise HTTPException(403, "Only the host can respond to guest requests")

    pending_ids = live.get("pending_guest_request_user_ids", []) or []
    if target_user_id not in pending_ids:
        raise HTTPException(404, "Guest request not found")

    update: dict[str, Any] = {"$pull": {"pending_guest_request_user_ids": target_user_id}}
    status = "declined"
    if body.accept:
        update["$addToSet"] = {"guest_user_ids": target_user_id}
        status = "accepted"
    await db.live_sessions.update_one({"live_id": live_id}, update)
    updated = await db.live_sessions.find_one({"live_id": live_id}, {"_id": 0})
    guest_users = await public_users_for_ids(updated.get("guest_user_ids", []) or [])
    await manager.broadcast(
        room_key("live", live_id),
        {
            "type": "guest.state",
            "room_type": "live",
            "room_id": live_id,
            "acted_user_id": target_user_id,
            "status": status,
            "guest_users": guest_users,
        },
    )
    return {"ok": True, "status": status, "guest_users": guest_users}


@router.get("/live-chat/{room_type}/{room_id}")
async def list_live_room_comments(room_type: str, room_id: str, user=Depends(get_current_user)):
    room = await ensure_room_available(room_type, room_id)
    if room_type == "live" and not await can_view_user_live(room["host_id"], user):
        raise HTTPException(403, "Private live")
    comments = await recent_room_comments(room_type, room_id, limit=60)
    return [await serialize_live_comment(comment) for comment in comments]


@router.get("/live-chat/{room_type}/{room_id}/analytics")
async def live_room_analytics(room_type: str, room_id: str, user=Depends(get_current_user)):
    room = await ensure_room_available(room_type, room_id)
    if room_type == "live" and not await can_view_user_live(room["host_id"], user):
        raise HTTPException(403, "Private live")
    comments = await recent_room_comments(room_type, room_id, limit=80)
    entity = room["entity"]
    analytics = build_live_room_ai_analytics(
        room_type,
        room_id,
        comments,
        viewer_count=manager.viewer_count(room_key(room_type, room_id)) if room_type == "live" else 0,
        like_count=int(entity.get("like_count", 0) or 0) if room_type == "live" else 0,
        comment_count=int(entity.get("comment_count", 0) or len(comments) or 0),
    )
    return analytics


@router.websocket("/ws/live-chat/{room_type}/{room_id}")
async def live_room_socket(websocket: WebSocket, room_type: str, room_id: str, token: str = Query(...)):
    try:
        payload = decode_token(token)
    except Exception:
        await websocket.close(code=4401)
        return

    user = await db.users.find_one({"user_id": payload["sub"]}, {"_id": 0, "password_hash": 0})
    if not user:
        await websocket.close(code=4403)
        return

    try:
        room = await ensure_room_available(room_type, room_id)
        if room_type == "live" and not await can_view_user_live(room["host_id"], user):
            await websocket.close(code=4403)
            return
    except HTTPException as exc:
        await websocket.close(code=4404 if exc.status_code == 404 else 4400)
        return

    key = room_key(room_type, room_id)
    await manager.connect(key, user["user_id"], websocket)
    if room_type == "live":
        await sync_live_viewer_count(room_id)

    room_entity = room["entity"]
    comments = await recent_room_comments(room_type, room_id, limit=40)
    pinned_comment = None
    pinned_comment_id = room_entity.get("pinned_comment_id")
    if pinned_comment_id:
        pinned_doc = await db.live_comments.find_one({"comment_id": pinned_comment_id}, {"_id": 0})
        if pinned_doc:
            pinned_comment = await serialize_live_comment(pinned_doc)
    guest_users = []
    like_count = 0
    if room_type == "live":
        like_count = int(room_entity.get("like_count", 0) or 0)
        guest_users = await public_users_for_ids(room_entity.get("guest_user_ids", []) or [])

    await manager.send_personal(
        websocket,
        {
            "type": "init",
            "room_type": room_type,
            "room_id": room_id,
            "viewer_count": manager.viewer_count(key),
            "like_count": like_count,
            "pinned_comment": pinned_comment,
            "guest_users": guest_users,
            "comments": [await serialize_live_comment(comment) for comment in comments],
        },
    )
    await manager.broadcast(
        key,
        {
            "type": "presence.state",
            "room_type": room_type,
            "room_id": room_id,
            "viewer_count": manager.viewer_count(key),
        },
        exclude_user_id=None,
    )

    try:
        while True:
            payload = await websocket.receive_json()
            event_type = payload.get("type")
            if event_type == "comment":
                room_doc = (
                    await db.live_sessions.find_one({"live_id": room_id}, {"_id": 0, "comments_enabled": 1})
                    if room_type == "live"
                    else await db.stage_sessions.find_one({"stage_id": room_id}, {"_id": 0, "comments_enabled": 1})
                )
                if room_doc and not room_doc.get("comments_enabled", True):
                    await manager.send_personal(
                        websocket,
                        {"type": "error", "message": "Comments are turned off for this room."},
                    )
                    continue
                text = str(payload.get("text") or "").strip()
                if not text:
                    continue
                if len(text) > 400:
                    await manager.send_personal(
                        websocket,
                        {"type": "error", "message": "Comment is too long."},
                    )
                    continue
                comment = {
                    "comment_id": f"lvc_{uuid.uuid4().hex[:12]}",
                    "room_type": room_type,
                    "room_id": room_id,
                    "user_id": user["user_id"],
                    "text": encrypt_text(text),
                    "created_at": now_utc(),
                }
                await db.live_comments.insert_one(comment)
                if room_type == "live":
                    await db.live_sessions.update_one({"live_id": room_id}, {"$inc": {"comment_count": 1}})
                serialized = await serialize_live_comment(comment)
                await manager.broadcast(
                    key,
                    {
                        "type": "comment.created",
                        "room_type": room_type,
                        "room_id": room_id,
                        "comment": serialized,
                        "viewer_count": manager.viewer_count(key),
                    },
                )
            elif event_type == "reaction":
                reaction = str(payload.get("reaction") or "heart").strip()[:16] or "heart"
                like_count = None
                if room_type == "live":
                    await db.live_sessions.update_one({"live_id": room_id}, {"$inc": {"like_count": 1}})
                    latest = await db.live_sessions.find_one({"live_id": room_id}, {"_id": 0, "like_count": 1})
                    like_count = int((latest or {}).get("like_count", 0) or 0)
                await manager.broadcast(
                    key,
                    {
                        "type": "reaction.burst",
                        "room_type": room_type,
                        "room_id": room_id,
                        "reaction": reaction,
                        "user_id": user["user_id"],
                        "like_count": like_count,
                        "viewer_count": manager.viewer_count(key),
                    },
                )
            elif event_type == "pin":
                if user["user_id"] != room["host_id"]:
                    await manager.send_personal(websocket, {"type": "error", "message": "Only the host can pin messages."})
                    continue
                comment_id = payload.get("comment_id")
                pinned_comment = None
                if comment_id:
                    comment_doc = await db.live_comments.find_one(
                        {"comment_id": comment_id, "room_type": room_type, "room_id": room_id},
                        {"_id": 0},
                    )
                    if not comment_doc:
                        await manager.send_personal(websocket, {"type": "error", "message": "Comment not found."})
                        continue
                    pinned_comment = await serialize_live_comment(comment_doc)
                target_collection = db.live_sessions if room_type == "live" else db.stage_sessions
                target_id_key = "live_id" if room_type == "live" else "stage_id"
                await target_collection.update_one({target_id_key: room_id}, {"$set": {"pinned_comment_id": comment_id or None}})
                await manager.broadcast(
                    key,
                    {
                        "type": "pin.updated",
                        "room_type": room_type,
                        "room_id": room_id,
                        "pinned_comment": pinned_comment,
                    },
                )
    except WebSocketDisconnect:
        manager.disconnect(key, user["user_id"], websocket)
        if room_type == "live":
            await sync_live_viewer_count(room_id)
        await manager.broadcast(
            key,
            {
                "type": "presence.state",
                "room_type": room_type,
                "room_id": room_id,
                "viewer_count": manager.viewer_count(key),
            },
        )
