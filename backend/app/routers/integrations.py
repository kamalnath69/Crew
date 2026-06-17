import os
import time as time_module
import uuid
from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException

from app.db import db
from app.dependencies import get_current_user
from app.schemas import (
    AgoraTokenBody,
    CloudinarySignBody,
    OrderCreate,
    OrderVerify,
    PushTokenBody,
    SubscriptionPlanCreate,
)
from app.services.integrations import (
    agora_expiry_timestamp,
    env_set,
    format_active_subscriptions,
    get_razorpay_client,
)
from app.utils import now_utc


router = APIRouter()


@router.post("/notifications/register-token")
async def register_push_token(body: PushTokenBody, user=Depends(get_current_user)):
    await db.push_tokens.update_one(
        {"user_id": user["user_id"], "expo_push_token": body.expo_push_token},
        {"$set": {"user_id": user["user_id"], "expo_push_token": body.expo_push_token, "active": True, "updated_at": now_utc()}},
        upsert=True,
    )
    return {"ok": True}


@router.post("/notifications/unregister-token")
async def unregister_push_token(body: PushTokenBody, user=Depends(get_current_user)):
    await db.push_tokens.update_one(
        {"user_id": user["user_id"], "expo_push_token": body.expo_push_token},
        {"$set": {"active": False}},
    )
    return {"ok": True}


@router.post("/trainer/plans")
async def create_plan(body: SubscriptionPlanCreate, user=Depends(get_current_user)):
    if not user.get("is_trainer"):
        raise HTTPException(403, "Only trainers can create plans")

    plan = {
        "plan_id": f"plan_{uuid.uuid4().hex[:12]}",
        "trainer_id": user["user_id"],
        "title": body.title,
        "description": body.description,
        "price_inr": body.price_inr,
        "period_days": body.period_days,
        "is_active": True,
        "created_at": now_utc(),
    }
    await db.subscription_plans.insert_one(plan)
    plan.pop("_id", None)
    return plan


@router.get("/trainer/{trainer_id}/plans")
async def list_plans(trainer_id: str):
    plans = []
    async for plan in db.subscription_plans.find({"trainer_id": trainer_id, "is_active": True}, {"_id": 0}):
        plans.append(plan)
    return plans


@router.post("/payments/order")
async def create_order(body: OrderCreate, user=Depends(get_current_user)):
    plan = await db.subscription_plans.find_one({"plan_id": body.plan_id}, {"_id": 0})
    if not plan:
        raise HTTPException(404, "Plan not found")

    client = get_razorpay_client()
    razor_order = client.order.create(
        {
            "amount": plan["price_inr"] * 100,
            "currency": "INR",
            "payment_capture": 1,
            "notes": {"plan_id": plan["plan_id"], "user_id": user["user_id"], "trainer_id": plan["trainer_id"]},
        }
    )
    await db.payment_orders.insert_one(
        {
            "order_id": razor_order["id"],
            "plan_id": plan["plan_id"],
            "user_id": user["user_id"],
            "trainer_id": plan["trainer_id"],
            "amount": plan["price_inr"],
            "status": "created",
            "created_at": now_utc(),
        }
    )
    return {
        "order_id": razor_order["id"],
        "amount": razor_order["amount"],
        "currency": "INR",
        "key_id": os.environ["RAZORPAY_KEY_ID"],
        "plan": plan,
    }


@router.post("/payments/verify")
async def verify_payment(body: OrderVerify, user=Depends(get_current_user)):
    client = get_razorpay_client()
    try:
        client.utility.verify_payment_signature(
            {
                "razorpay_order_id": body.order_id,
                "razorpay_payment_id": body.razorpay_payment_id,
                "razorpay_signature": body.razorpay_signature,
            }
        )
    except Exception:
        raise HTTPException(400, "Signature verification failed")

    order = await db.payment_orders.find_one({"order_id": body.order_id})
    if not order:
        raise HTTPException(404, "Order not found")

    plan = await db.subscription_plans.find_one({"plan_id": order["plan_id"]})
    expires_at = now_utc() + timedelta(days=plan["period_days"] if plan else 30)
    await db.subscriptions.insert_one(
        {
            "subscription_id": f"sub_{uuid.uuid4().hex[:12]}",
            "user_id": user["user_id"],
            "trainer_id": order["trainer_id"],
            "plan_id": order["plan_id"],
            "razorpay_payment_id": body.razorpay_payment_id,
            "active": True,
            "expires_at": expires_at,
            "created_at": now_utc(),
        }
    )
    await db.payment_orders.update_one({"order_id": body.order_id}, {"$set": {"status": "paid"}})
    return {"ok": True, "expires_at": expires_at.isoformat()}


@router.get("/subscriptions/me")
async def my_subs(user=Depends(get_current_user)):
    return await format_active_subscriptions(user["user_id"])


@router.post("/cloudinary/sign")
async def cloudinary_sign(body: CloudinarySignBody, user=Depends(get_current_user)):
    if not (env_set("CLOUDINARY_CLOUD_NAME") and env_set("CLOUDINARY_API_KEY") and env_set("CLOUDINARY_API_SECRET")):
        raise HTTPException(503, "Cloudinary not configured. Set CLOUDINARY_* in backend .env")

    import cloudinary
    import cloudinary.utils

    cloudinary.config(
        cloud_name=os.environ["CLOUDINARY_CLOUD_NAME"],
        api_key=os.environ["CLOUDINARY_API_KEY"],
        api_secret=os.environ["CLOUDINARY_API_SECRET"],
        secure=True,
    )
    folder = f"crew/{body.folder}/{user['user_id']}"
    timestamp = int(time_module.time())
    params = {"timestamp": timestamp, "folder": folder}
    signature = cloudinary.utils.api_sign_request(params, os.environ["CLOUDINARY_API_SECRET"])
    return {
        "signature": signature,
        "timestamp": timestamp,
        "folder": folder,
        "cloud_name": os.environ["CLOUDINARY_CLOUD_NAME"],
        "api_key": os.environ["CLOUDINARY_API_KEY"],
        "resource_type": body.resource_type,
        "upload_url": f"https://api.cloudinary.com/v1_1/{os.environ['CLOUDINARY_CLOUD_NAME']}/{body.resource_type}/upload",
    }


@router.post("/agora/token")
async def agora_token(body: AgoraTokenBody, user=Depends(get_current_user)):
    if not (env_set("AGORA_APP_ID") and env_set("AGORA_APP_CERTIFICATE")):
        raise HTTPException(503, "Agora not configured. Set AGORA_APP_ID + AGORA_APP_CERTIFICATE in backend .env")

    from agora_token_builder import RtcTokenBuilder

    expire_ts = agora_expiry_timestamp()
    role_int = 1 if body.role in ("host", "opponent") else 2
    uid = abs(hash(user["user_id"])) % (10**9)
    token = RtcTokenBuilder.buildTokenWithUid(
        os.environ["AGORA_APP_ID"],
        os.environ["AGORA_APP_CERTIFICATE"],
        body.channel,
        uid,
        role_int,
        expire_ts,
    )
    return {
        "app_id": os.environ["AGORA_APP_ID"],
        "channel": body.channel,
        "uid": uid,
        "token": token,
        "role": body.role,
        "expires_at": expire_ts,
    }
