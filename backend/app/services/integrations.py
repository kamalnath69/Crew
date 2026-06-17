import asyncio
import logging
import os
from datetime import datetime, timedelta, timezone
from typing import List, Optional

from fastapi import HTTPException

from app.db import db
from app.utils import now_utc


logger = logging.getLogger("crew")

PLACEHOLDERS = {
    "REPLACE_WITH_REAL_KEY_ID",
    "REPLACE_WITH_REAL_KEY_SECRET",
    "REPLACE_WITH_REAL_WEBHOOK_SECRET",
    "REPLACE_WITH_CLOUD_NAME",
    "REPLACE_WITH_API_KEY",
    "REPLACE_WITH_API_SECRET",
    "REPLACE_WITH_AGORA_APP_ID",
    "REPLACE_WITH_AGORA_APP_CERTIFICATE",
    "",
}


def env_set(key: str) -> bool:
    value = os.environ.get(key, "")
    return bool(value) and value not in PLACEHOLDERS


async def send_push(user_ids: List[str], title: str, body: str, data: Optional[dict] = None) -> None:
    try:
        from exponent_server_sdk import DeviceNotRegisteredError, PushClient, PushMessage
    except Exception:
        return

    tokens = []
    async for token in db.push_tokens.find({"user_id": {"$in": user_ids}, "active": True}):
        tokens.append(token)
    if not tokens:
        return

    messages = [
        PushMessage(
            to=token["expo_push_token"],
            title=title,
            body=body,
            data=data or {},
            sound="default",
            priority="high",
        )
        for token in tokens
    ]
    client = PushClient()
    try:
        loop = asyncio.get_event_loop()
        await loop.run_in_executor(None, client.publish_multiple, messages)
    except DeviceNotRegisteredError:
        for token in tokens:
            await db.push_tokens.update_one({"_id": token["_id"]}, {"$set": {"active": False}})
    except Exception as exc:
        logger.warning("Push send failed: %s", exc)


def get_razorpay_client():
    if not (env_set("RAZORPAY_KEY_ID") and env_set("RAZORPAY_KEY_SECRET")):
        raise HTTPException(503, "Razorpay not configured. Set RAZORPAY_KEY_ID + RAZORPAY_KEY_SECRET in backend .env")
    import razorpay

    return razorpay.Client(auth=(os.environ["RAZORPAY_KEY_ID"], os.environ["RAZORPAY_KEY_SECRET"]))


async def format_active_subscriptions(user_id: str) -> list[dict]:
    subscriptions = []
    async for subscription in db.subscriptions.find({"user_id": user_id, "active": True}, {"_id": 0}):
        if isinstance(subscription.get("expires_at"), datetime) and subscription["expires_at"].tzinfo is None:
            subscription["expires_at"] = subscription["expires_at"].replace(tzinfo=timezone.utc).isoformat()
        elif isinstance(subscription.get("expires_at"), datetime):
            subscription["expires_at"] = subscription["expires_at"].isoformat()
        subscriptions.append(subscription)
    return subscriptions


def agora_expiry_timestamp(hours: int = 2) -> int:
    return int((now_utc() + timedelta(hours=hours)).timestamp())
