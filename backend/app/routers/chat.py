import json
import os
import re
import uuid
from collections import defaultdict
from datetime import datetime, timedelta
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, WebSocket, WebSocketDisconnect
from starlette.websockets import WebSocketState

from app.db import db
from app.dependencies import get_current_user
from app.schemas import (
    ChatPreferencesBody,
    ChatCreateBody,
    ChatCallCreateBody,
    ChatCallRespondBody,
    ChatPublicKeyBody,
    ChatReadBody,
    ForwardMessageBody,
    GroupInviteLinkBody,
    GroupMembersBody,
    GroupUpdateBody,
    MessageCreateBody,
    MessageDeleteBody,
    MessageRequestCreateBody,
    MessageRequestRespondBody,
    MessageViewOnceBody,
)
from app.security import decode_token
from app.services.crypto import decrypt_text, encrypt_text
from app.services.integrations import agora_expiry_timestamp, env_set, send_push
from app.services.rate_limit import enforce_rate_limit
from app.services.serializers import build_user_public, serialize_chat, serialize_chats, serialize_message, serialize_post
from app.utils import ensure_utc, now_utc


router = APIRouter()

SEARCH_REGEX_SPECIALS = re.compile(r"([.^$*+?{}\\[\\]|()])")


class ChatConnectionManager:
    def __init__(self) -> None:
        self.connections: dict[str, dict[str, set[WebSocket]]] = defaultdict(lambda: defaultdict(set))

    async def connect(self, chat_id: str, user_id: str, websocket: WebSocket) -> None:
        await websocket.accept()
        self.connections[chat_id][user_id].add(websocket)

    def disconnect(self, chat_id: str, user_id: str, websocket: WebSocket) -> None:
        chat_connections = self.connections.get(chat_id)
        if not chat_connections:
            return
        user_connections = chat_connections.get(user_id)
        if not user_connections:
            return
        user_connections.discard(websocket)
        if not user_connections:
            chat_connections.pop(user_id, None)
        if not chat_connections:
            self.connections.pop(chat_id, None)

    async def send_personal(self, websocket: WebSocket, event: dict[str, Any]) -> None:
        if websocket.application_state == WebSocketState.CONNECTED:
            await websocket.send_text(json.dumps(event))

    async def broadcast(self, chat_id: str, event: dict[str, Any], exclude_user_id: str | None = None) -> None:
        for user_id, sockets in list(self.connections.get(chat_id, {}).items()):
            if exclude_user_id and user_id == exclude_user_id:
                continue
            for socket in list(sockets):
                if socket.application_state != WebSocketState.CONNECTED:
                    self.disconnect(chat_id, user_id, socket)
                    continue
                await socket.send_text(json.dumps(event))

    def online_users(self, chat_id: str) -> list[str]:
        return list(self.connections.get(chat_id, {}).keys())


manager = ChatConnectionManager()


@router.post("/chat-security/public-key")
async def publish_chat_public_key(body: ChatPublicKeyBody, user=Depends(get_current_user)):
    public_key = (body.public_key or "").strip()
    await db.users.update_one({"user_id": user["user_id"]}, {"$set": {"chat_public_key": public_key}})
    return {"ok": True, "public_key": public_key}


def summarize_message(message: dict) -> str:
    if message.get("deleted_for_everyone"):
        return "Message deleted"
    if message.get("e2ee_enabled"):
        return "Encrypted message"
    if message.get("shared"):
        shared_kind = (message.get("shared") or {}).get("kind")
        if shared_kind == "post":
            return "Shared a post"
        if shared_kind == "profile":
            return "Shared a profile"
    text = (decrypt_text(message.get("text")) or "").strip()
    if text:
        return text[:120]
    attachments = message.get("attachments", [])
    if attachments:
        primary = attachments[0]
        if primary.get("kind") == "image":
            return "Sent a photo"
        if primary.get("kind") == "video":
            return "Sent a video"
        if primary.get("kind") == "audio":
            return "Sent a voice note"
        return f"Sent {primary.get('name') or 'a file'}"
    if message.get("media_url"):
        return "Sent media"
    return "New message"


def attachment_supports_view_once(attachment: dict) -> bool:
    return attachment.get("kind") in {"image", "video"}


def serialize_attachment_cleanup(attachment: dict) -> dict:
    cleaned = dict(attachment)
    cleaned["url"] = None
    cleaned["thumbnail_url"] = None
    cleaned["public_id"] = None
    cleaned["size_bytes"] = None
    cleaned["view_once_consumed"] = True
    return cleaned


def cloudinary_ready() -> bool:
    return env_set("CLOUDINARY_CLOUD_NAME") and env_set("CLOUDINARY_API_KEY") and env_set("CLOUDINARY_API_SECRET")


def destroy_cloudinary_attachment(attachment: dict) -> None:
    public_id = attachment.get("public_id")
    resource_type = attachment.get("resource_type") or "raw"
    if not public_id or resource_type not in {"image", "video", "raw"} or not cloudinary_ready():
        return
    try:
        import cloudinary
        import cloudinary.uploader

        cloudinary.config(
            cloud_name=os.environ["CLOUDINARY_CLOUD_NAME"],
            api_key=os.environ["CLOUDINARY_API_KEY"],
            api_secret=os.environ["CLOUDINARY_API_SECRET"],
            secure=True,
        )
        cloudinary.uploader.destroy(public_id, resource_type=resource_type, invalidate=True)
    except Exception:
        return


async def other_message_references_attachment(public_id: str, message_id: str) -> bool:
    if not public_id:
        return False
    existing = await db.messages.find_one(
        {
            "message_id": {"$ne": message_id},
            "attachments": {"$elemMatch": {"public_id": public_id}},
        },
        {"_id": 0, "message_id": 1},
    )
    return existing is not None


async def cleanup_message_cloudinary_attachments(message: dict) -> None:
    for attachment in message.get("attachments", []) or []:
        public_id = attachment.get("public_id")
        if not public_id:
            continue
        if await other_message_references_attachment(public_id, message.get("message_id", "")):
            continue
        destroy_cloudinary_attachment(attachment)


async def serialize_message_request(request: dict) -> dict:
    sender = await db.users.find_one({"user_id": request["sender_id"]}, {"_id": 0, "password_hash": 0})
    recipient = await db.users.find_one({"user_id": request["recipient_id"]}, {"_id": 0, "password_hash": 0})
    return {
        **request,
        "text": decrypt_text(request.get("text")) or "",
        "sender": sender,
        "recipient": recipient,
    }


async def find_existing_dm(participant_ids: list[str]) -> dict | None:
    return await db.chats.find_one({"type": "dm", "participants": {"$all": participant_ids, "$size": 2}})


async def create_dm_chat(participant_ids: list[str], created_by: str) -> dict:
    chat = {
        "chat_id": f"chat_{uuid.uuid4().hex[:12]}",
        "type": "dm",
        "participants": sorted(participant_ids),
        "name": None,
        "avatar": None,
        "description": "",
        "admin_ids": [],
        "invite_code": None,
        "invite_link_expires_at": None,
        "settings": {
            "only_admins_can_edit": False,
            "only_admins_can_invite": False,
        },
        "created_by": created_by,
        "created_at": now_utc(),
        "last_message": None,
        "last_message_at": now_utc(),
    }
    await db.chats.insert_one(chat)
    return chat


async def ensure_chat_participant(chat_id: str, user_id: str) -> dict:
    chat = await db.chats.find_one({"chat_id": chat_id})
    if not chat or user_id not in chat.get("participants", []):
        raise HTTPException(404, "Chat not found")
    return chat


def ensure_group_chat(chat: dict) -> None:
    if chat.get("type") != "group":
        raise HTTPException(400, "This action is only available in group chats.")


def group_admin_ids(chat: dict) -> list[str]:
    admin_ids = list(chat.get("admin_ids", []) or [])
    if not admin_ids and chat.get("type") == "group" and chat.get("created_by"):
        admin_ids = [chat["created_by"]]
    return admin_ids


def ensure_group_admin(chat: dict, user_id: str) -> None:
    ensure_group_chat(chat)
    if user_id not in group_admin_ids(chat):
        raise HTTPException(403, "Only group admins can do that.")


def can_invite_to_group(chat: dict, user_id: str) -> bool:
    if chat.get("type") != "group":
        return False
    settings = chat.get("settings", {}) or {}
    if settings.get("only_admins_can_invite"):
        return user_id in group_admin_ids(chat)
    return user_id in chat.get("participants", [])


def build_group_invite_code() -> str:
    return f"crew-{uuid.uuid4().hex[:10]}"


def build_agora_token(channel: str, user_id: str, role: str) -> dict:
    from agora_token_builder import RtcTokenBuilder

    expire_ts = agora_expiry_timestamp()
    role_int = 1 if role in {"host", "broadcaster"} else 2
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


async def serialize_chat_call(call: dict) -> dict:
    call = dict(call)
    call.pop("_id", None)
    for field in ("created_at", "started_at", "ended_at"):
        value = ensure_utc(call.get(field))
        call[field] = value.isoformat() if isinstance(value, datetime) else None
    return call


async def serialize_chat_library_item(message: dict, kind: str, payload: dict, item_id: str) -> dict:
    sender = await db.users.find_one({"user_id": message["sender_id"]}, {"_id": 0, "password_hash": 0})
    created_at = ensure_utc(message.get("created_at"))
    base = {
        "id": item_id,
        "message_id": message["message_id"],
        "created_at": created_at.isoformat() if isinstance(created_at, datetime) else None,
        "sender": await build_user_public(sender) if sender else None,
    }

    if kind == "shared":
        shared = dict(payload)
        preview = None
        entity_id = shared.get("id")
        if shared.get("kind") == "post" and entity_id:
            post = await db.posts.find_one({"post_id": entity_id}, {"_id": 0})
            if post and not post.get("is_archived"):
                serialized_post = await serialize_post(post)
                preview = {
                    "kind": "post",
                    "id": entity_id,
                    "title": serialized_post.get("author", {}).get("name") or "Shared click",
                    "subtitle": serialized_post.get("caption") or "Open click",
                    "image_url": serialized_post.get("media_url"),
                    "username": serialized_post.get("author", {}).get("username"),
                }
        elif shared.get("kind") == "profile" and entity_id:
            target_user = await db.users.find_one({"user_id": entity_id}, {"_id": 0, "password_hash": 0})
            if target_user:
                public_user = await build_user_public(target_user)
                preview = {
                    "kind": "profile",
                    "id": entity_id,
                    "title": public_user.get("name") or "Shared profile",
                    "subtitle": public_user.get("bio") or f"@{public_user.get('username', '')}",
                    "image_url": public_user.get("avatar"),
                    "username": public_user.get("username"),
                }
        if not preview:
            return {}
        return {**base, "type": "shared", "preview": preview}

    return {**base, "type": kind, "attachment": payload}


async def get_membership(chat_id: str, user_id: str) -> dict:
    membership = await db.chat_memberships.find_one({"chat_id": chat_id, "user_id": user_id}, {"_id": 0})
    return membership or {"chat_id": chat_id, "user_id": user_id}


def apply_cleared_cutoff(query: dict[str, Any], membership: dict | None) -> dict[str, Any]:
    cleared_at = ensure_utc((membership or {}).get("cleared_at"))
    if isinstance(cleared_at, datetime):
        created_at_filter = dict(query.get("created_at") or {})
        existing_gt = created_at_filter.get("$gt")
        if existing_gt is None or ensure_utc(existing_gt) is None or ensure_utc(existing_gt) < cleared_at:
            created_at_filter["$gt"] = cleared_at
        query["created_at"] = created_at_filter
    return query


async def set_archived_state(chat_id: str, user_id: str, archived: bool) -> None:
    updates = {
        "$set": {
            "chat_id": chat_id,
            "user_id": user_id,
            "updated_at": now_utc(),
            "archived_at": now_utc() if archived else None,
        }
    }
    await db.chat_memberships.update_one({"chat_id": chat_id, "user_id": user_id}, updates, upsert=True)


async def clear_chat_history(chat_id: str, user_id: str) -> None:
    await db.chat_memberships.update_one(
        {"chat_id": chat_id, "user_id": user_id},
        {
            "$set": {
                "chat_id": chat_id,
                "user_id": user_id,
                "updated_at": now_utc(),
                "cleared_at": now_utc(),
            }
        },
        upsert=True,
    )


async def mark_chat_active_for_participants(chat_id: str, participant_ids: list[str]) -> None:
    if not participant_ids:
        return
    await db.chat_memberships.update_many(
        {"chat_id": chat_id, "user_id": {"$in": participant_ids}},
        {"$set": {"archived_at": None, "updated_at": now_utc()}},
    )


async def ensure_dm_allowed(user: dict, participant_ids: list[str]) -> None:
    if len(participant_ids) != 2:
        return
    other_user_id = next((participant_id for participant_id in participant_ids if participant_id != user["user_id"]), None)
    if not other_user_id:
        return
    target = await db.users.find_one({"user_id": other_user_id}, {"_id": 0, "settings": 1, "user_id": 1})
    if not target:
        raise HTTPException(404, "User not found")
    if target.get("settings", {}).get("allow_dm_from_non_crew", True):
        return
    is_crew = await db.crew.find_one({"follower": user["user_id"], "following": other_user_id})
    if not is_crew:
        raise HTTPException(403, "This user only allows messages from their crew.")


def normalize_query_regex(value: str) -> str:
    return SEARCH_REGEX_SPECIALS.sub(r"\\\\\1", value.strip())


def active_message_query(chat_id: str, viewer_user_id: str | None = None) -> dict[str, Any]:
    query: dict[str, Any] = {
        "chat_id": chat_id,
        "$or": [{"expires_at": None}, {"expires_at": {"$gt": now_utc()}}],
    }
    if viewer_user_id:
        query["deleted_for_user_ids"] = {"$ne": viewer_user_id}
    return query


async def recompute_chat_last_message(chat_id: str) -> None:
    latest = await db.messages.find_one(
        active_message_query(chat_id),
        {"_id": 0},
        sort=[("created_at", -1)],
    )
    if latest:
        await db.chats.update_one(
            {"chat_id": chat_id},
            {"$set": {"last_message": encrypt_text(summarize_message(latest)), "last_message_at": latest.get("created_at", now_utc())}},
        )
    else:
        await db.chats.update_one(
            {"chat_id": chat_id},
            {"$set": {"last_message": None, "last_message_at": now_utc()}},
        )


async def create_message_document(chat_id: str, user_id: str, body: MessageCreateBody) -> dict:
    chat = await db.chats.find_one({"chat_id": chat_id}, {"_id": 0, "settings": 1})
    if not chat:
        raise HTTPException(404, "Chat not found")
    attachments = [attachment.model_dump() for attachment in body.attachments]
    if len(attachments) > 8:
        raise HTTPException(400, "Too many attachments")
    for attachment in attachments:
        attachment["view_once"] = bool(attachment.get("view_once", False))
        attachment["view_once_consumed"] = False
        attachment["opened_by_user_ids"] = []
        attachment["opened_at"] = None
        if attachment.get("view_once") and not attachment_supports_view_once(attachment):
            raise HTTPException(400, "View-once is only supported for image and video attachments.")
    if body.media_url and not attachments:
        attachments = [
            {
                "kind": "image",
                "url": body.media_url,
                "name": "media",
                "mime_type": None,
                "size_bytes": None,
                "thumbnail_url": body.media_url,
                "public_id": None,
                "resource_type": "image",
                "view_once": False,
                "view_once_consumed": False,
                "opened_by_user_ids": [],
                "opened_at": None,
            }
        ]

    trimmed_text = (body.text or "").strip()
    shared = body.shared or None
    mentioned_user_ids = list(dict.fromkeys(body.mentioned_user_ids))
    if shared and shared.get("kind") not in {"post", "profile"}:
        raise HTTPException(400, "Unsupported shared content")
    if shared and not shared.get("id"):
        raise HTTPException(400, "Shared content is missing an id")
    if not trimmed_text and not body.media_url and not attachments and not shared:
        raise HTTPException(400, "Empty message")
    e2ee_enabled = bool(body.e2ee_enabled and chat.get("type") == "dm" and body.e2ee_payload)
    disappearing_hours = (chat.get("settings", {}) or {}).get("disappearing_hours")
    created_at = now_utc()
    expires_at = created_at + timedelta(hours=disappearing_hours) if disappearing_hours else None

    return {
        "message_id": f"msg_{uuid.uuid4().hex[:12]}",
        "chat_id": chat_id,
        "sender_id": user_id,
        "text": encrypt_text("" if e2ee_enabled else trimmed_text),
        "e2ee_enabled": e2ee_enabled,
        "e2ee_payload": body.e2ee_payload if e2ee_enabled else None,
        "media_url": body.media_url,
        "attachments": attachments,
        "reply_to_message_id": body.reply_to_message_id,
        "shared": shared,
        "mentioned_user_ids": mentioned_user_ids,
        "forwarded_from_message_id": None,
        "forwarded_from_chat_id": None,
        "forwarded_by_user_id": None,
        "delivered_by": [user_id],
        "read_by": [user_id],
        "deleted_for_user_ids": [],
        "deleted_for_everyone": False,
        "deleted_by_user_id": None,
        "deleted_at": None,
        "created_at": created_at,
        "expires_at": expires_at,
    }


async def mark_messages_delivered(chat_id: str, user_id: str) -> list[str]:
    query = {
        **active_message_query(chat_id, user_id),
        "sender_id": {"$ne": user_id},
        "delivered_by": {"$ne": user_id},
    }
    pending_ids = [
        row["message_id"]
        async for row in db.messages.find(query, {"_id": 0, "message_id": 1})
    ]
    if pending_ids:
        await db.messages.update_many(
            {"chat_id": chat_id, "message_id": {"$in": pending_ids}},
            {"$addToSet": {"delivered_by": user_id}},
        )
    return pending_ids


async def persist_and_broadcast_message(chat: dict, message: dict, sender: dict) -> dict:
    await db.messages.insert_one(message)
    await db.chats.update_one(
        {"chat_id": chat["chat_id"]},
        {"$set": {"last_message": encrypt_text(summarize_message(message)), "last_message_at": message.get("created_at", now_utc())}},
    )
    await mark_chat_active_for_participants(chat["chat_id"], chat.get("participants", []))

    serialized_message = await serialize_message(message)
    await manager.broadcast(
        chat["chat_id"],
        {"type": "message.created", "chat_id": chat["chat_id"], "message": serialized_message},
    )

    others = [participant_id for participant_id in chat["participants"] if participant_id != sender["user_id"]]
    if others:
        await send_push(
            others,
            f"{sender.get('name', 'Someone')}",
            summarize_message(message),
            {"type": "chat_message", "chat_id": chat["chat_id"], "message_id": message["message_id"]},
        )
    return serialized_message


@router.post("/message-requests")
async def create_message_request(body: MessageRequestCreateBody, user=Depends(get_current_user)):
    await enforce_rate_limit(user_id=user["user_id"], action="message_request_create", limit=40, window_seconds=3600)

    target_user_id = (body.target_user_id or "").strip()
    text = (body.text or "").strip()
    if not target_user_id or not text:
        raise HTTPException(400, "Target user and message are required")
    if target_user_id == user["user_id"]:
        raise HTTPException(400, "You cannot message yourself")

    target = await db.users.find_one({"user_id": target_user_id}, {"_id": 0, "password_hash": 0})
    if not target:
        raise HTTPException(404, "User not found")

    participant_ids = sorted([user["user_id"], target_user_id])
    await ensure_dm_allowed(user, participant_ids)

    existing_chat = await find_existing_dm(participant_ids)
    if existing_chat:
        await mark_chat_active_for_participants(existing_chat["chat_id"], participant_ids)
        return {
            "status": "existing_chat",
            "chat": await serialize_chat(existing_chat, user),
        }

    reverse_request = await db.message_requests.find_one(
        {"sender_id": target_user_id, "recipient_id": user["user_id"], "status": "pending"},
        {"_id": 0},
    )
    if reverse_request:
        raise HTTPException(409, "This user already sent you a message request. Check your inbox requests.")

    existing_request = await db.message_requests.find_one(
        {"sender_id": user["user_id"], "recipient_id": target_user_id, "status": "pending"},
        {"_id": 0},
    )
    if existing_request:
        return {
            "status": "pending",
            "request": await serialize_message_request(existing_request),
        }

    request = {
        "request_id": f"mreq_{uuid.uuid4().hex[:12]}",
        "sender_id": user["user_id"],
        "recipient_id": target_user_id,
        "text": encrypt_text(text),
        "status": "pending",
        "created_at": now_utc(),
        "responded_at": None,
    }
    await db.message_requests.insert_one(request)
    return {
        "status": "pending",
        "request": await serialize_message_request(request),
    }


@router.get("/message-requests/incoming")
async def list_incoming_message_requests(user=Depends(get_current_user)):
    requests = []
    async for request in db.message_requests.find(
        {"recipient_id": user["user_id"], "status": "pending"},
        {"_id": 0},
    ).sort("created_at", -1):
        requests.append(await serialize_message_request(request))
    return requests


@router.post("/message-requests/{request_id}/respond")
async def respond_message_request(request_id: str, body: MessageRequestRespondBody, user=Depends(get_current_user)):
    request = await db.message_requests.find_one(
        {"request_id": request_id, "recipient_id": user["user_id"]},
        {"_id": 0},
    )
    if not request or request.get("status") != "pending":
        raise HTTPException(404, "Message request not found")

    status = "accepted" if body.accept else "declined"
    await db.message_requests.update_one(
        {"request_id": request_id},
        {"$set": {"status": status, "responded_at": now_utc()}},
    )

    if not body.accept:
        await db.message_requests.delete_one({"request_id": request_id})
        return {"ok": True, "status": "declined"}

    participant_ids = sorted([request["sender_id"], request["recipient_id"]])
    chat = await find_existing_dm(participant_ids)
    if not chat:
        chat = await create_dm_chat(participant_ids, created_by=request["sender_id"])

    message = await create_message_document(
        chat["chat_id"],
        request["sender_id"],
        MessageCreateBody(text=decrypt_text(request.get("text")) or ""),
    )
    sender = await db.users.find_one({"user_id": request["sender_id"]}, {"_id": 0, "password_hash": 0})
    if not sender:
        raise HTTPException(404, "Sender not found")

    await persist_and_broadcast_message(chat, message, sender)
    await db.message_requests.delete_one({"request_id": request_id})

    return {
        "ok": True,
        "status": "accepted",
        "chat": await serialize_chat(chat, user),
    }


@router.post("/chats")
async def create_chat(body: ChatCreateBody, user=Depends(get_current_user)):
    await enforce_rate_limit(user_id=user["user_id"], action="chat_create", limit=25, window_seconds=3600)

    participant_ids = sorted(set(body.participant_ids + [user["user_id"]]))
    if len(participant_ids) < 2:
        raise HTTPException(400, "Need at least one other participant")
    if body.type == "dm":
        if len(participant_ids) != 2:
            raise HTTPException(400, "DM must have exactly 2 participants")
        await ensure_dm_allowed(user, participant_ids)
        existing = await find_existing_dm(participant_ids)
        if existing:
            await set_archived_state(existing["chat_id"], user["user_id"], archived=False)
            return await serialize_chat(existing, user)
    else:
        for participant_id in participant_ids:
            if participant_id == user["user_id"]:
                continue
            target = await db.users.find_one({"user_id": participant_id}, {"_id": 0, "settings": 1})
            if not target:
                raise HTTPException(404, "User not found")
            if not target.get("settings", {}).get("allow_group_invites", True):
                raise HTTPException(403, "One of the selected users is not accepting group invites.")

    chat = {
        "chat_id": f"chat_{uuid.uuid4().hex[:12]}",
        "type": body.type,
        "participants": participant_ids,
        "name": (body.name or "").strip() or None,
        "avatar": body.avatar,
        "description": (body.description or "").strip(),
        "admin_ids": [user["user_id"]] if body.type == "group" else [],
        "invite_code": build_group_invite_code() if body.type == "group" else None,
        "invite_link_expires_at": None,
        "settings": {
            "only_admins_can_edit": False,
            "only_admins_can_invite": False,
        },
        "created_by": user["user_id"],
        "created_at": now_utc(),
        "last_message": None,
        "last_message_at": now_utc(),
    }
    await db.chats.insert_one(chat)
    return await serialize_chat(chat, user)


@router.get("/chats")
async def list_chats(
    q: str | None = Query(default=None),
    mode: str = Query(default="active"),
    limit: int = Query(default=100, ge=1, le=250),
    user=Depends(get_current_user),
):
    if mode not in {"active", "archived", "all"}:
        raise HTTPException(400, "Invalid mode")

    chats = []
    async for chat in db.chats.find({"participants": user["user_id"]}).sort("last_message_at", -1).limit(limit * 3):
        chats.append(chat)

    memberships: dict[str, dict] = {}
    async for membership in db.chat_memberships.find({"user_id": user["user_id"]}, {"_id": 0}):
        memberships[membership["chat_id"]] = membership

    serialized = await serialize_chats(chats, user)
    enriched: list[dict] = []
    query = (q or "").strip().lower()

    for chat in serialized:
        membership = memberships.get(chat["chat_id"], {})
        chat["is_archived"] = bool(membership.get("archived_at"))
        if mode == "active" and chat["is_archived"]:
            continue
        if mode == "archived" and not chat["is_archived"]:
            continue
        if query:
            haystack_parts = [
                chat.get("display_name", ""),
                chat.get("last_message") or "",
                " ".join(participant.get("name", "") for participant in chat.get("participants_data", [])),
                " ".join(participant.get("username", "") for participant in chat.get("participants_data", [])),
            ]
            haystack = " ".join(part.lower() for part in haystack_parts if part)
            if query not in haystack:
                continue
        enriched.append(chat)
        if len(enriched) >= limit:
            break

    return enriched


@router.get("/chats/{chat_id}")
async def get_chat(chat_id: str, user=Depends(get_current_user)):
    chat = await ensure_chat_participant(chat_id, user["user_id"])
    serialized = await serialize_chat(chat, user)
    membership = await get_membership(chat_id, user["user_id"])
    serialized["is_archived"] = bool(membership.get("archived_at"))
    return serialized


@router.patch("/chats/{chat_id}/preferences")
async def update_chat_preferences(chat_id: str, body: ChatPreferencesBody, user=Depends(get_current_user)):
    chat = await ensure_chat_participant(chat_id, user["user_id"])
    settings = chat.get("settings", {}) or {}
    should_broadcast = False
    if "disappearing_hours" in body.model_fields_set:
        settings["disappearing_hours"] = body.disappearing_hours
        should_broadcast = True
    if "disappearing_hours" in body.model_fields_set:
        await db.chats.update_one({"chat_id": chat_id}, {"$set": {"settings": settings}})
    if "theme_key" in body.model_fields_set:
        await db.chat_memberships.update_one(
            {"chat_id": chat_id, "user_id": user["user_id"]},
            {
                "$set": {
                    "chat_id": chat_id,
                    "user_id": user["user_id"],
                    "theme_key": (body.theme_key or "").strip() or None,
                    "updated_at": now_utc(),
                }
            },
            upsert=True,
        )
    fresh = await db.chats.find_one({"chat_id": chat_id}, {"_id": 0})
    serialized = await serialize_chat(fresh, user)
    if should_broadcast:
        for target_user_id in manager.online_users(chat_id):
            target_user = await db.users.find_one({"user_id": target_user_id}, {"_id": 0, "password_hash": 0})
            if not target_user:
                continue
            target_chat = await serialize_chat(fresh, target_user)
            for socket in list(manager.connections.get(chat_id, {}).get(target_user_id, set())):
                await manager.send_personal(socket, {"type": "chat.updated", "chat_id": chat_id, "chat": target_chat})
    return serialized


@router.patch("/chats/{chat_id}/group")
async def update_group_chat(chat_id: str, body: GroupUpdateBody, user=Depends(get_current_user)):
    chat = await ensure_chat_participant(chat_id, user["user_id"])
    ensure_group_chat(chat)
    settings = chat.get("settings", {}) or {}
    if settings.get("only_admins_can_edit"):
        ensure_group_admin(chat, user["user_id"])

    updates: dict[str, Any] = {}
    if body.name is not None:
        trimmed_name = body.name.strip()
        if not trimmed_name:
            raise HTTPException(400, "Group name is required.")
        updates["name"] = trimmed_name
    if body.avatar is not None:
        updates["avatar"] = body.avatar
    if body.description is not None:
        updates["description"] = body.description.strip()
    if body.only_admins_can_edit is not None:
        ensure_group_admin(chat, user["user_id"])
        updates["settings.only_admins_can_edit"] = body.only_admins_can_edit
    if body.only_admins_can_invite is not None:
        ensure_group_admin(chat, user["user_id"])
        updates["settings.only_admins_can_invite"] = body.only_admins_can_invite

    if not updates:
        raise HTTPException(400, "Nothing to update")

    await db.chats.update_one({"chat_id": chat_id}, {"$set": updates})
    fresh = await db.chats.find_one({"chat_id": chat_id}, {"_id": 0})
    serialized = await serialize_chat(fresh, user)
    await manager.broadcast(chat_id, {"type": "chat.updated", "chat_id": chat_id, "chat": serialized})
    return serialized


@router.post("/chats/{chat_id}/members")
async def add_group_members(chat_id: str, body: GroupMembersBody, user=Depends(get_current_user)):
    chat = await ensure_chat_participant(chat_id, user["user_id"])
    ensure_group_chat(chat)
    if not can_invite_to_group(chat, user["user_id"]):
        raise HTTPException(403, "You do not have permission to invite members to this group.")

    user_ids = [user_id for user_id in dict.fromkeys(body.user_ids) if user_id and user_id not in chat.get("participants", [])]
    if not user_ids:
        raise HTTPException(400, "No new members to add.")
    for target_user_id in user_ids:
        target = await db.users.find_one({"user_id": target_user_id}, {"_id": 0, "settings": 1})
        if not target:
            raise HTTPException(404, "User not found")
        if not target.get("settings", {}).get("allow_group_invites", True):
            raise HTTPException(403, "One of the selected users is not accepting group invites.")

    await db.chats.update_one({"chat_id": chat_id}, {"$addToSet": {"participants": {"$each": user_ids}}})
    for new_member_id in user_ids:
        await send_push(
            [new_member_id],
            "Added to group",
            f"You were added to {chat.get('name') or 'a Crew group'}.",
            {"type": "chat_group_added", "chat_id": chat_id},
        )
    fresh = await db.chats.find_one({"chat_id": chat_id}, {"_id": 0})
    serialized = await serialize_chat(fresh, user)
    await manager.broadcast(chat_id, {"type": "chat.updated", "chat_id": chat_id, "chat": serialized})
    return serialized


@router.delete("/chats/{chat_id}/members/{target_user_id}")
async def remove_group_member(chat_id: str, target_user_id: str, user=Depends(get_current_user)):
    chat = await ensure_chat_participant(chat_id, user["user_id"])
    ensure_group_chat(chat)
    ensure_group_admin(chat, user["user_id"])
    if target_user_id == chat.get("created_by"):
        raise HTTPException(400, "The group creator cannot be removed.")
    if target_user_id not in chat.get("participants", []):
        raise HTTPException(404, "Member not found in this group.")

    await db.chats.update_one(
        {"chat_id": chat_id},
        {"$pull": {"participants": target_user_id, "admin_ids": target_user_id}},
    )
    await db.chat_memberships.delete_many({"chat_id": chat_id, "user_id": target_user_id})
    await send_push(
        [target_user_id],
        "Removed from group",
        f"You were removed from {chat.get('name') or 'a Crew group'}.",
        {"type": "chat_group_removed", "chat_id": chat_id},
    )
    fresh = await db.chats.find_one({"chat_id": chat_id}, {"_id": 0})
    serialized = await serialize_chat(fresh, user)
    await manager.broadcast(chat_id, {"type": "chat.updated", "chat_id": chat_id, "chat": serialized})
    return {"ok": True, "chat": serialized}


@router.post("/chats/{chat_id}/leave")
async def leave_group(chat_id: str, user=Depends(get_current_user)):
    chat = await ensure_chat_participant(chat_id, user["user_id"])
    ensure_group_chat(chat)
    admin_ids = group_admin_ids(chat)
    if user["user_id"] == chat.get("created_by") and len(chat.get("participants", [])) > 1:
        raise HTTPException(400, "Transfer or remove the group creator role before leaving.")
    if user["user_id"] in admin_ids and len(admin_ids) == 1 and len(chat.get("participants", [])) > 1:
        raise HTTPException(400, "Promote another admin before leaving the group.")

    await db.chats.update_one(
        {"chat_id": chat_id},
        {"$pull": {"participants": user["user_id"], "admin_ids": user["user_id"]}},
    )
    await db.chat_memberships.delete_many({"chat_id": chat_id, "user_id": user["user_id"]})
    return {"ok": True}


@router.post("/chats/{chat_id}/admins/{target_user_id}")
async def promote_group_admin(chat_id: str, target_user_id: str, user=Depends(get_current_user)):
    chat = await ensure_chat_participant(chat_id, user["user_id"])
    ensure_group_admin(chat, user["user_id"])
    if target_user_id not in chat.get("participants", []):
        raise HTTPException(404, "Member not found in this group.")
    await db.chats.update_one({"chat_id": chat_id}, {"$addToSet": {"admin_ids": target_user_id}})
    fresh = await db.chats.find_one({"chat_id": chat_id}, {"_id": 0})
    serialized = await serialize_chat(fresh, user)
    await manager.broadcast(chat_id, {"type": "chat.updated", "chat_id": chat_id, "chat": serialized})
    return serialized


@router.delete("/chats/{chat_id}/admins/{target_user_id}")
async def demote_group_admin(chat_id: str, target_user_id: str, user=Depends(get_current_user)):
    chat = await ensure_chat_participant(chat_id, user["user_id"])
    ensure_group_admin(chat, user["user_id"])
    if target_user_id == chat.get("created_by"):
        raise HTTPException(400, "The group creator cannot be demoted.")
    admin_ids = group_admin_ids(chat)
    if target_user_id not in admin_ids:
        raise HTTPException(404, "Admin not found.")
    if len(admin_ids) == 1:
        raise HTTPException(400, "A group needs at least one admin.")
    await db.chats.update_one({"chat_id": chat_id}, {"$pull": {"admin_ids": target_user_id}})
    fresh = await db.chats.find_one({"chat_id": chat_id}, {"_id": 0})
    serialized = await serialize_chat(fresh, user)
    await manager.broadcast(chat_id, {"type": "chat.updated", "chat_id": chat_id, "chat": serialized})
    return serialized


@router.post("/chats/{chat_id}/invite-link")
async def refresh_group_invite_link(chat_id: str, body: GroupInviteLinkBody, user=Depends(get_current_user)):
    chat = await ensure_chat_participant(chat_id, user["user_id"])
    ensure_group_chat(chat)
    if not can_invite_to_group(chat, user["user_id"]):
        raise HTTPException(403, "You do not have permission to create invite links.")
    invite_code = build_group_invite_code()
    expires_at = now_utc() + timedelta(hours=body.expires_in_hours)
    await db.chats.update_one(
        {"chat_id": chat_id},
        {"$set": {"invite_code": invite_code, "invite_link_expires_at": expires_at}},
    )
    return {"chat_id": chat_id, "invite_code": invite_code, "expires_at": expires_at.isoformat()}


@router.get("/chats/{chat_id}/invite-link")
async def get_group_invite_link(chat_id: str, user=Depends(get_current_user)):
    chat = await ensure_chat_participant(chat_id, user["user_id"])
    ensure_group_chat(chat)
    expires_at = ensure_utc(chat.get("invite_link_expires_at"))
    return {
        "chat_id": chat_id,
        "invite_code": chat.get("invite_code"),
        "expires_at": expires_at.isoformat() if isinstance(expires_at, datetime) else None,
    }


@router.post("/chats/join/{invite_code}")
async def join_group_by_invite(invite_code: str, user=Depends(get_current_user)):
    chat = await db.chats.find_one({"invite_code": invite_code}, {"_id": 0})
    if not chat:
        raise HTTPException(404, "Invite link not found.")
    ensure_group_chat(chat)
    expires_at = ensure_utc(chat.get("invite_link_expires_at"))
    if isinstance(expires_at, datetime) and now_utc() > expires_at:
        raise HTTPException(400, "Invite link has expired.")
    if user["user_id"] in chat.get("participants", []):
        return await serialize_chat(chat, user)
    if not user.get("settings", {}).get("allow_group_invites", True):
        raise HTTPException(403, "Your settings do not allow group invites.")
    await db.chats.update_one({"chat_id": chat["chat_id"]}, {"$addToSet": {"participants": user["user_id"]}})
    fresh = await db.chats.find_one({"chat_id": chat["chat_id"]}, {"_id": 0})
    serialized = await serialize_chat(fresh, user)
    await manager.broadcast(chat["chat_id"], {"type": "chat.updated", "chat_id": chat["chat_id"], "chat": serialized})
    return serialized


@router.post("/chats/{chat_id}/archive")
async def archive_chat(chat_id: str, user=Depends(get_current_user)):
    await ensure_chat_participant(chat_id, user["user_id"])
    await set_archived_state(chat_id, user["user_id"], archived=True)
    return {"ok": True}


@router.delete("/chats/{chat_id}/archive")
async def unarchive_chat(chat_id: str, user=Depends(get_current_user)):
    await ensure_chat_participant(chat_id, user["user_id"])
    await set_archived_state(chat_id, user["user_id"], archived=False)
    return {"ok": True}


@router.delete("/chats/{chat_id}/messages")
async def clear_chat(chat_id: str, user=Depends(get_current_user)):
    await ensure_chat_participant(chat_id, user["user_id"])
    await clear_chat_history(chat_id, user["user_id"])
    return {"ok": True}


@router.get("/chats/{chat_id}/messages")
async def list_messages(
    chat_id: str,
    before: str | None = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
    user=Depends(get_current_user),
):
    chat = await ensure_chat_participant(chat_id, user["user_id"])
    membership = await get_membership(chat_id, user["user_id"])

    query: dict[str, Any] = {
        **active_message_query(chat_id, user["user_id"]),
    }
    if before:
        try:
            before_dt = datetime.fromisoformat(before)
        except ValueError as exc:
            raise HTTPException(400, "Invalid 'before' cursor") from exc
        query["created_at"] = {"$lt": before_dt}
    query = apply_cleared_cutoff(query, membership)

    messages = []
    async for message in db.messages.find(query, {"_id": 0}).sort("created_at", -1).limit(limit):
        messages.append(await serialize_message(message))
    messages.reverse()

    delivered_query = apply_cleared_cutoff(
        {
            **active_message_query(chat_id, user["user_id"]),
            "sender_id": {"$ne": user["user_id"]},
            "delivered_by": {"$ne": user["user_id"]},
        },
        membership,
    )
    delivered_ids = [
        row["message_id"]
        async for row in db.messages.find(delivered_query, {"_id": 0, "message_id": 1})
    ]
    if delivered_ids:
        await db.messages.update_many(
            {"chat_id": chat_id, "message_id": {"$in": delivered_ids}},
            {"$addToSet": {"delivered_by": user["user_id"]}},
        )
    if delivered_ids:
        await manager.broadcast(
            chat_id,
            {"type": "message.delivered", "chat_id": chat_id, "user_id": user["user_id"], "message_ids": delivered_ids},
            exclude_user_id=user["user_id"],
        )

    update_result = await db.messages.update_many(
        apply_cleared_cutoff(
            {
                **active_message_query(chat_id, user["user_id"]),
                "sender_id": {"$ne": user["user_id"]},
                "read_by": {"$ne": user["user_id"]},
            },
            membership,
        ),
        {"$addToSet": {"read_by": user["user_id"]}},
    )
    if update_result.modified_count:
        await manager.broadcast(
            chat_id,
            {"type": "message.read", "chat_id": chat_id, "user_id": user["user_id"], "message_ids": []},
            exclude_user_id=user["user_id"],
        )

    has_more = False
    next_before = None
    if messages:
        oldest = messages[0].get("created_at")
        if oldest:
            next_before = oldest
            older_exists = await db.messages.find_one(
                apply_cleared_cutoff(
                    {
                        **active_message_query(chat_id, user["user_id"]),
                        "created_at": {"$lt": datetime.fromisoformat(oldest)},
                    },
                    membership,
                ),
                {"_id": 0, "message_id": 1},
            )
            has_more = older_exists is not None

    return {
        "items": messages,
        "has_more": has_more,
        "next_before": next_before,
    }


@router.get("/chats/{chat_id}/library")
async def get_chat_library(
    chat_id: str,
    section: str = Query(default="media"),
    offset: int = Query(default=0, ge=0),
    limit: int = Query(default=24, ge=1, le=60),
    user=Depends(get_current_user),
):
    await ensure_chat_participant(chat_id, user["user_id"])
    membership = await get_membership(chat_id, user["user_id"])
    if section not in {"media", "files", "shared"}:
        raise HTTPException(400, "Invalid library section")

    messages = [
        message
        async for message in db.messages.find(
            apply_cleared_cutoff(
                {
                    **active_message_query(chat_id, user["user_id"]),
                    "deleted_for_everyone": {"$ne": True},
                },
                membership,
            ),
            {"_id": 0},
        ).sort("created_at", -1).limit(800)
    ]

    items: list[dict] = []
    for message in messages:
        attachments = list(message.get("attachments", []) or [])
        if section == "media":
            for attachment_index, attachment in enumerate(attachments):
                if attachment.get("kind") not in {"image", "video"}:
                    continue
                if not attachment.get("url") and not attachment.get("thumbnail_url"):
                    continue
                serialized = await serialize_chat_library_item(
                    message,
                    "media",
                    dict(attachment),
                    f"{message['message_id']}:media:{attachment_index}",
                )
                if serialized:
                    items.append(serialized)
        elif section == "files":
            for attachment_index, attachment in enumerate(attachments):
                if attachment.get("kind") != "file":
                    continue
                if not attachment.get("url"):
                    continue
                serialized = await serialize_chat_library_item(
                    message,
                    "file",
                    dict(attachment),
                    f"{message['message_id']}:file:{attachment_index}",
                )
                if serialized:
                    items.append(serialized)
        else:
            shared = message.get("shared")
            if not isinstance(shared, dict):
                continue
            serialized = await serialize_chat_library_item(
                message,
                "shared",
                dict(shared),
                f"{message['message_id']}:shared",
            )
            if serialized:
                items.append(serialized)

    page = items[offset: offset + limit]
    next_offset = offset + len(page)
    return {
        "items": page,
        "offset": offset,
        "next_offset": next_offset,
        "has_more": next_offset < len(items),
        "total": len(items),
    }


@router.post("/chats/{chat_id}/messages")
async def send_message(chat_id: str, body: MessageCreateBody, user=Depends(get_current_user)):
    await enforce_rate_limit(user_id=user["user_id"], action="chat_send", limit=120, window_seconds=60)
    chat = await ensure_chat_participant(chat_id, user["user_id"])
    if body.mentioned_user_ids:
        invalid_mentions = [mentioned_user_id for mentioned_user_id in body.mentioned_user_ids if mentioned_user_id not in chat.get("participants", [])]
        if invalid_mentions:
            raise HTTPException(400, "Mentions must reference members of this chat.")
    message = await create_message_document(chat_id, user["user_id"], body)
    return await persist_and_broadcast_message(chat, message, user)


@router.delete("/chats/{chat_id}/messages/{message_id}")
async def delete_message(chat_id: str, message_id: str, body: MessageDeleteBody, user=Depends(get_current_user)):
    chat = await ensure_chat_participant(chat_id, user["user_id"])
    message = await db.messages.find_one({"chat_id": chat_id, "message_id": message_id}, {"_id": 0})
    if not message:
        raise HTTPException(404, "Message not found")
    original_attachments = list(message.get("attachments", []) or [])

    if body.for_everyone:
        if message["sender_id"] != user["user_id"]:
            raise HTTPException(403, "Only the sender can delete this message for everyone.")
        updates = {
            "$set": {
                "text": "",
                "media_url": None,
                "attachments": [],
                "shared": None,
                "reply_to_message_id": None,
                "deleted_for_everyone": True,
                "deleted_by_user_id": user["user_id"],
                "deleted_at": now_utc(),
            }
        }
    else:
        updates = {"$addToSet": {"deleted_for_user_ids": user["user_id"]}}

    await db.messages.update_one({"chat_id": chat_id, "message_id": message_id}, updates)
    fresh = await db.messages.find_one({"chat_id": chat_id, "message_id": message_id}, {"_id": 0})
    if body.for_everyone and fresh:
        if original_attachments:
            await cleanup_message_cloudinary_attachments(
                {
                    "message_id": message_id,
                    "attachments": original_attachments,
                }
            )
        await recompute_chat_last_message(chat_id)
        await manager.broadcast(
            chat_id,
            {"type": "message.updated", "chat_id": chat_id, "message": await serialize_message(fresh)},
        )

    return {"ok": True}


@router.post("/chats/{chat_id}/messages/{message_id}/view-once")
async def consume_view_once_message(chat_id: str, message_id: str, body: MessageViewOnceBody, user=Depends(get_current_user)):
    chat = await ensure_chat_participant(chat_id, user["user_id"])
    message = await db.messages.find_one({"chat_id": chat_id, "message_id": message_id}, {"_id": 0})
    if not message:
        raise HTTPException(404, "Message not found")
    if message.get("sender_id") == user["user_id"]:
        raise HTTPException(400, "Senders cannot consume their own view-once media.")

    attachments = list(message.get("attachments", []))
    if body.attachment_index >= len(attachments):
        raise HTTPException(404, "Attachment not found")

    attachment = dict(attachments[body.attachment_index])
    if not attachment.get("view_once"):
        raise HTTPException(400, "This attachment is not view-once.")
    if attachment.get("view_once_consumed"):
        fresh = await db.messages.find_one({"chat_id": chat_id, "message_id": message_id}, {"_id": 0})
        return await serialize_message(fresh) if fresh else {"ok": True}

    opened_by = list(attachment.get("opened_by_user_ids", []))
    if user["user_id"] not in opened_by:
        opened_by.append(user["user_id"])
    attachment["opened_by_user_ids"] = opened_by
    attachment["opened_at"] = now_utc()

    recipient_ids = [participant_id for participant_id in chat.get("participants", []) if participant_id != message.get("sender_id")]
    if set(opened_by) >= set(recipient_ids):
        destroy_cloudinary_attachment(attachment)
        attachment = serialize_attachment_cleanup(attachment)

    attachments[body.attachment_index] = attachment
    await db.messages.update_one(
        {"chat_id": chat_id, "message_id": message_id},
        {"$set": {"attachments": attachments}},
    )
    fresh = await db.messages.find_one({"chat_id": chat_id, "message_id": message_id}, {"_id": 0})
    if not fresh:
        raise HTTPException(404, "Message not found")
    serialized = await serialize_message(fresh)
    await manager.broadcast(
        chat_id,
        {"type": "message.updated", "chat_id": chat_id, "message": serialized},
    )
    return serialized


@router.post("/chats/{chat_id}/messages/forward")
async def forward_message(chat_id: str, body: ForwardMessageBody, user=Depends(get_current_user)):
    await enforce_rate_limit(user_id=user["user_id"], action="chat_forward", limit=60, window_seconds=60)
    target_chat = await ensure_chat_participant(chat_id, user["user_id"])

    source_chat = await ensure_chat_participant(body.source_chat_id, user["user_id"])
    source_message = await db.messages.find_one(
        {
            **active_message_query(body.source_chat_id, user["user_id"]),
            "message_id": body.message_id,
        },
        {"_id": 0},
    )
    if not source_message:
        raise HTTPException(404, "Message not found")
    if source_message.get("deleted_for_everyone"):
        raise HTTPException(400, "Deleted messages cannot be forwarded")

    message = {
        "message_id": f"msg_{uuid.uuid4().hex[:12]}",
        "chat_id": chat_id,
        "sender_id": user["user_id"],
        "text": encrypt_text((body.note or decrypt_text(source_message.get("text")) or "").strip()),
        "e2ee_enabled": False,
        "e2ee_payload": None,
        "media_url": source_message.get("media_url"),
        "attachments": source_message.get("attachments", []),
        "reply_to_message_id": None,
        "shared": source_message.get("shared"),
        "forwarded_from_message_id": source_message["message_id"],
        "forwarded_from_chat_id": source_chat["chat_id"],
        "forwarded_by_user_id": user["user_id"],
        "read_by": [user["user_id"]],
        "deleted_for_user_ids": [],
        "deleted_for_everyone": False,
        "deleted_by_user_id": None,
        "deleted_at": None,
        "created_at": now_utc(),
        "expires_at": (
            now_utc() + timedelta(hours=(target_chat.get("settings", {}) or {}).get("disappearing_hours"))
            if (target_chat.get("settings", {}) or {}).get("disappearing_hours")
            else None
        ),
    }
    return await persist_and_broadcast_message(target_chat, message, user)


@router.post("/chats/{chat_id}/read")
async def mark_messages_read(chat_id: str, body: ChatReadBody, user=Depends(get_current_user)):
    await ensure_chat_participant(chat_id, user["user_id"])
    query: dict[str, Any] = {
        **active_message_query(chat_id, user["user_id"]),
        "sender_id": {"$ne": user["user_id"]},
        "read_by": {"$ne": user["user_id"]},
    }
    if body.message_ids:
        query["message_id"] = {"$in": body.message_ids}

    await db.messages.update_many(query, {"$addToSet": {"read_by": user["user_id"]}})
    await manager.broadcast(
        chat_id,
        {"type": "message.read", "chat_id": chat_id, "user_id": user["user_id"], "message_ids": body.message_ids},
        exclude_user_id=user["user_id"],
    )
    return {"ok": True}


@router.get("/chats/{chat_id}/calls/active")
async def get_active_chat_call(chat_id: str, user=Depends(get_current_user)):
    chat = await ensure_chat_participant(chat_id, user["user_id"])
    call = await db.chat_calls.find_one(
        {"chat_id": chat_id, "status": {"$in": ["ringing", "active"]}},
        {"_id": 0},
        sort=[("created_at", -1)],
    )
    if not call:
        return None
    serialized = await serialize_chat_call(call)
    serialized["can_join"] = user["user_id"] in call.get("participants", [])
    serialized["participant_count"] = len(chat.get("participants", []))
    return serialized


@router.post("/chats/{chat_id}/calls")
async def start_chat_call(chat_id: str, body: ChatCallCreateBody, user=Depends(get_current_user)):
    chat = await ensure_chat_participant(chat_id, user["user_id"])
    mode = (body.mode or "voice").strip().lower()
    if mode not in {"voice", "video"}:
        raise HTTPException(400, "Unsupported call mode.")

    existing = await db.chat_calls.find_one(
        {"chat_id": chat_id, "status": {"$in": ["ringing", "active"]}},
        {"_id": 0},
        sort=[("created_at", -1)],
    )
    if existing:
        return existing

    call = {
        "call_id": f"call_{uuid.uuid4().hex[:12]}",
        "chat_id": chat_id,
        "mode": mode,
        "participants": list(chat.get("participants", [])),
        "created_by": user["user_id"],
        "status": "ringing",
        "answered_by_user_ids": [user["user_id"]],
        "created_at": now_utc(),
        "started_at": None,
        "ended_at": None,
    }
    await db.chat_calls.insert_one(call)
    serialized = await serialize_chat_call(call)
    await manager.broadcast(chat_id, {"type": "call.created", "chat_id": chat_id, "call": serialized})
    others = [participant_id for participant_id in chat.get("participants", []) if participant_id != user["user_id"]]
    if others:
        await send_push(
            others,
            "Incoming Crew call",
            f"{user.get('name', 'Someone')} started a {mode} call.",
            {"type": "chat_call", "chat_id": chat_id, "call_id": call["call_id"]},
        )
    return serialized


@router.post("/calls/{call_id}/respond")
async def respond_chat_call(call_id: str, body: ChatCallRespondBody, user=Depends(get_current_user)):
    call = await db.chat_calls.find_one({"call_id": call_id}, {"_id": 0})
    if not call or user["user_id"] not in call.get("participants", []):
        raise HTTPException(404, "Call not found")
    if call.get("status") == "ended":
        raise HTTPException(400, "Call has already ended")

    chat = await ensure_chat_participant(call["chat_id"], user["user_id"])
    if body.accept:
        update = {"$addToSet": {"answered_by_user_ids": user["user_id"]}, "$set": {"status": "active"}}
        if not call.get("started_at"):
            update["$set"]["started_at"] = now_utc()
        await db.chat_calls.update_one({"call_id": call_id}, update)
        status = "active"
    else:
        await db.chat_calls.update_one({"call_id": call_id}, {"$set": {"status": "declined", "ended_at": now_utc()}})
        status = "declined"

    fresh = await db.chat_calls.find_one({"call_id": call_id}, {"_id": 0})
    serialized = await serialize_chat_call(fresh)
    await manager.broadcast(call["chat_id"], {"type": "call.updated", "chat_id": call["chat_id"], "call": serialized})
    return serialized


@router.post("/calls/{call_id}/end")
async def end_chat_call(call_id: str, user=Depends(get_current_user)):
    call = await db.chat_calls.find_one({"call_id": call_id}, {"_id": 0})
    if not call or user["user_id"] not in call.get("participants", []):
        raise HTTPException(404, "Call not found")
    await db.chat_calls.update_one({"call_id": call_id}, {"$set": {"status": "ended", "ended_at": now_utc()}})
    fresh = await db.chat_calls.find_one({"call_id": call_id}, {"_id": 0})
    serialized = await serialize_chat_call(fresh)
    await manager.broadcast(call["chat_id"], {"type": "call.updated", "chat_id": call["chat_id"], "call": serialized})
    return serialized


@router.get("/calls/{call_id}/stream-access")
async def get_chat_call_stream_access(call_id: str, user=Depends(get_current_user)):
    call = await db.chat_calls.find_one({"call_id": call_id}, {"_id": 0})
    if not call or user["user_id"] not in call.get("participants", []):
        raise HTTPException(404, "Call not found")
    if call.get("status") not in {"ringing", "active"}:
        raise HTTPException(400, "Call is not active")
    if not (env_set("AGORA_APP_ID") and env_set("AGORA_APP_CERTIFICATE")):
        return {
            "enabled": False,
            "reason": "Agora not configured on the backend.",
            "role": "host",
            "channel": call["call_id"],
        }
    return build_agora_token(call["call_id"], user["user_id"], "host")


@router.websocket("/ws/chats/{chat_id}")
async def chat_socket(websocket: WebSocket, chat_id: str, token: str = Query(...)):
    try:
        payload = decode_token(token)
    except Exception:
        await websocket.close(code=4401)
        return

    user = await db.users.find_one({"user_id": payload["sub"]}, {"_id": 0, "password_hash": 0})
    chat = await db.chats.find_one({"chat_id": chat_id})
    if not user or not chat or user["user_id"] not in chat["participants"]:
        await websocket.close(code=4403)
        return

    await manager.connect(chat_id, user["user_id"], websocket)
    delivered_ids = await mark_messages_delivered(chat_id, user["user_id"])
    if delivered_ids:
        await manager.broadcast(
            chat_id,
            {"type": "message.delivered", "chat_id": chat_id, "user_id": user["user_id"], "message_ids": delivered_ids},
            exclude_user_id=user["user_id"],
        )
    await manager.send_personal(
        websocket,
        {
            "type": "presence.state",
            "chat_id": chat_id,
            "online_user_ids": manager.online_users(chat_id),
        },
    )
    await manager.broadcast(
        chat_id,
        {
            "type": "presence.joined",
            "chat_id": chat_id,
            "user_id": user["user_id"],
            "online_user_ids": manager.online_users(chat_id),
        },
        exclude_user_id=user["user_id"],
    )

    try:
        while True:
            payload = await websocket.receive_json()
            event_type = payload.get("type")
            if event_type == "typing":
                await manager.broadcast(
                    chat_id,
                    {
                        "type": "typing",
                        "chat_id": chat_id,
                        "user_id": user["user_id"],
                        "is_typing": bool(payload.get("is_typing")),
                    },
                    exclude_user_id=user["user_id"],
                )
            elif event_type == "read":
                message_ids = payload.get("message_ids") or []
                query: dict[str, Any] = {
                    "chat_id": chat_id,
                    "sender_id": {"$ne": user["user_id"]},
                    "read_by": {"$ne": user["user_id"]},
                    "deleted_for_user_ids": {"$ne": user["user_id"]},
                }
                if message_ids:
                    query["message_id"] = {"$in": message_ids}
                await db.messages.update_many(query, {"$addToSet": {"read_by": user["user_id"]}})
                await manager.broadcast(
                    chat_id,
                    {
                        "type": "message.read",
                        "chat_id": chat_id,
                        "user_id": user["user_id"],
                        "message_ids": message_ids,
                    },
                    exclude_user_id=user["user_id"],
                )
    except WebSocketDisconnect:
        manager.disconnect(chat_id, user["user_id"], websocket)
        await manager.broadcast(
            chat_id,
            {
                "type": "presence.left",
                "chat_id": chat_id,
                "user_id": user["user_id"],
                "online_user_ids": manager.online_users(chat_id),
            },
            exclude_user_id=user["user_id"],
        )
