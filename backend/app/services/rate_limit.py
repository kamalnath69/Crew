from pymongo import ReturnDocument
from fastapi import HTTPException

from app.db import db
from app.utils import now_utc


async def enforce_rate_limit(*, user_id: str, action: str, limit: int, window_seconds: int) -> None:
    now = now_utc()
    window_key = int(now.timestamp()) // max(window_seconds, 1)
    bucket = f"{user_id}:{action}:{window_key}"
    expires_at = now

    result = await db.rate_limits.find_one_and_update(
        {"bucket": bucket},
        {
            "$inc": {"count": 1},
            "$setOnInsert": {
                "bucket": bucket,
                "user_id": user_id,
                "action": action,
                "expires_at": expires_at,
            },
        },
        upsert=True,
        return_document=ReturnDocument.AFTER,
    )

    count = int((result or {}).get("count", 0))
    if count > limit:
        raise HTTPException(429, "Too many requests. Slow down and try again shortly.")
