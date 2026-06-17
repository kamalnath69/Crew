import uuid
from typing import Optional

from fastapi import Request

from app.db import db
from app.security import create_token
from app.services.auth_mail import send_login_activity_email
from app.utils import ensure_utc, now_utc


def extract_session_metadata(request: Request | None) -> dict:
    headers = request.headers if request else {}
    forwarded_for = headers.get("x-forwarded-for", "") if headers else ""
    ip_address = forwarded_for.split(",")[0].strip() if forwarded_for else ""
    if not ip_address and request and request.client:
        ip_address = request.client.host or ""

    platform = headers.get("x-app-platform", "").strip() or "unknown"
    device_name = headers.get("x-device-name", "").strip()
    user_agent = headers.get("user-agent", "").strip()
    return {
        "ip_address": ip_address,
        "platform": platform,
        "device_name": device_name,
        "user_agent": user_agent,
    }


async def create_auth_session(*, user: dict, request: Request | None, auth_method: str) -> tuple[str, dict]:
    session_id = f"sess_{uuid.uuid4().hex[:16]}"
    now = now_utc()
    metadata = extract_session_metadata(request)
    session = {
        "session_id": session_id,
        "user_id": user["user_id"],
        "email": user["email"],
        "auth_method": auth_method,
        "created_at": now,
        "last_seen_at": now,
        "revoked_at": None,
        **metadata,
    }
    await db.auth_sessions.insert_one(session)
    token = create_token(
        user["user_id"],
        user["email"],
        int(user.get("session_version", 0)),
        session_id=session_id,
    )
    if user.get("settings", {}).get("login_alerts_enabled", True):
        await send_login_activity_email(
            email=user["email"],
            name=user.get("name", ""),
            created_at=now,
            device_name=session.get("device_name") or session.get("platform") or "Unknown device",
            ip_address=session.get("ip_address", ""),
            auth_method=auth_method,
        )
    return token, session


async def revoke_session(session_id: str) -> None:
    await db.auth_sessions.update_one(
        {"session_id": session_id},
        {"$set": {"revoked_at": now_utc()}},
    )


async def revoke_all_sessions(user_id: str, *, except_session_id: Optional[str] = None) -> None:
    query: dict = {"user_id": user_id, "revoked_at": None}
    if except_session_id:
        query["session_id"] = {"$ne": except_session_id}
    await db.auth_sessions.update_many(query, {"$set": {"revoked_at": now_utc()}})


async def get_active_session(session_id: str) -> dict | None:
    return await db.auth_sessions.find_one({"session_id": session_id, "revoked_at": None}, {"_id": 0})


async def list_user_sessions(user_id: str, current_session_id: str | None = None) -> list[dict]:
    sessions: list[dict] = []
    async for session in db.auth_sessions.find(
        {"user_id": user_id},
        {"_id": 0},
    ).sort("created_at", -1):
        created_at = ensure_utc(session.get("created_at"))
        last_seen_at = ensure_utc(session.get("last_seen_at"))
        revoked_at = ensure_utc(session.get("revoked_at"))
        session["created_at"] = created_at.isoformat() if created_at else None
        session["last_seen_at"] = last_seen_at.isoformat() if last_seen_at else None
        session["revoked_at"] = revoked_at.isoformat() if revoked_at else None
        session["is_current"] = session.get("session_id") == current_session_id
        sessions.append(session)
    return sessions
