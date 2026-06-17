from typing import Optional

import jwt
from fastapi import Header, HTTPException

from app.db import db
from app.security import decode_token
from app.services.auth_sessions import get_active_session


async def get_current_user(authorization: Optional[str] = Header(None)) -> dict:
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Not authenticated")

    token = authorization.split(" ", 1)[1]
    try:
        payload = decode_token(token)
    except jwt.ExpiredSignatureError:
        raise HTTPException(status_code=401, detail="Token expired")
    except jwt.InvalidTokenError:
        raise HTTPException(status_code=401, detail="Invalid token")

    user = await db.users.find_one({"user_id": payload["sub"]}, {"_id": 0})
    if not user:
        raise HTTPException(status_code=401, detail="User not found")
    if int(payload.get("sv", 0)) != int(user.get("session_version", 0)):
        raise HTTPException(status_code=401, detail="Session expired")
    session_id = payload.get("sid")
    if session_id:
        session = await get_active_session(session_id)
        if not session or session.get("user_id") != user["user_id"]:
            raise HTTPException(status_code=401, detail="Session revoked")
        user["_current_session_id"] = session_id

    user.pop("password_hash", None)
    return user


async def optional_user(authorization: Optional[str] = Header(None)) -> Optional[dict]:
    if not authorization:
        return None
    try:
        return await get_current_user(authorization)
    except HTTPException:
        return None
