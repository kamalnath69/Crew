import os
import uuid

from fastapi import APIRouter, Depends, HTTPException, Query

from app.db import db
from app.dependencies import get_current_user, optional_user
from app.schemas import StageInviteBody, StageRateBody, StageRespondBody
from app.services.integrations import agora_expiry_timestamp, env_set, send_push
from app.services.serializers import serialize_stage
from app.utils import REACTION_KEYS
from app.utils import gen_code, now_utc


router = APIRouter()


def build_paginated_response(*, items: list[dict], offset: int, total: int) -> dict:
    next_offset = offset + len(items)
    return {
        "items": items,
        "offset": offset,
        "next_offset": next_offset,
        "has_more": next_offset < total,
        "total": total,
    }


async def create_stage_notification(
    *,
    user_id: str,
    type: str,
    actor_id: str,
    stage_id: str,
    message: str = "",
) -> None:
    if user_id == actor_id:
        return
    await db.notifications.insert_one(
        {
            "notification_id": f"notif_{uuid.uuid4().hex[:12]}",
            "user_id": user_id,
            "type": type,
            "actor_id": actor_id,
            "stage_id": stage_id,
            "message": message,
            "is_read": False,
            "created_at": now_utc(),
        }
    )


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


@router.post("/stage/invite")
async def stage_invite(body: StageInviteBody, user=Depends(get_current_user)):
    if body.opponent_id == user["user_id"]:
        raise HTTPException(400, "Cannot invite yourself")

    opponent = await db.users.find_one({"user_id": body.opponent_id})
    if not opponent:
        raise HTTPException(404, "Opponent not found")

    code = gen_code()
    while await db.stage_sessions.find_one({"code": code}):
        code = gen_code()

    session = {
        "stage_id": f"stage_{uuid.uuid4().hex[:12]}",
        "code": code,
        "host_id": user["user_id"],
        "opponent_id": body.opponent_id,
        "category": body.category,
        "scheduled_at": body.scheduled_at,
        "duration_min": body.duration_min,
        "comments_enabled": bool(body.comments_enabled),
        "status": "pending",
        "ratings": [],
        "viewer_reactions": [],
        "winner_id": None,
        "created_at": now_utc(),
    }
    await db.stage_sessions.insert_one(session)
    await create_stage_notification(
        user_id=body.opponent_id,
        type="stage_invite",
        actor_id=user["user_id"],
        stage_id=session["stage_id"],
        message=f"{user.get('name', 'Someone')} invited you to a {body.category} stage.",
    )
    await send_push(
        [body.opponent_id],
        "Stage Mode Invite",
        f"{user.get('name', 'Someone')} challenged you to a {body.category}!",
        {"type": "stage_invite", "stage_id": session["stage_id"]},
    )
    return await serialize_stage(session, user)


@router.post("/stage/{stage_id}/respond")
async def stage_respond(stage_id: str, body: StageRespondBody, user=Depends(get_current_user)):
    session = await db.stage_sessions.find_one({"stage_id": stage_id})
    if not session:
        raise HTTPException(404, "Session not found")
    if session["opponent_id"] != user["user_id"]:
        raise HTTPException(403, "Only the invited user can respond")
    if session["status"] != "pending":
        raise HTTPException(400, "Already responded")

    new_status = "accepted" if body.accept else "declined"
    await db.stage_sessions.update_one({"stage_id": stage_id}, {"$set": {"status": new_status}})
    updated = await db.stage_sessions.find_one({"stage_id": stage_id})

    await create_stage_notification(
        user_id=session["host_id"],
        type="stage_accept" if body.accept else "stage_decline",
        actor_id=user["user_id"],
        stage_id=stage_id,
        message="Your stage invite was accepted." if body.accept else "Your stage invite was declined.",
    )
    if body.accept:
        await send_push(
            [session["host_id"]],
            "Stage Invite Accepted",
            f"{user.get('name', 'Your opponent')} accepted your stage invite.",
            {"type": "stage_accept", "stage_id": stage_id},
        )
    return await serialize_stage(updated, user)


@router.post("/stage/{stage_id}/start-now")
async def stage_start_now(stage_id: str, user=Depends(get_current_user)):
    session = await db.stage_sessions.find_one({"stage_id": stage_id})
    if not session:
        raise HTTPException(404, "Not found")
    if user["user_id"] not in (session["host_id"], session["opponent_id"]):
        raise HTTPException(403, "Not a participant")
    if session["status"] not in ("accepted", "pending"):
        raise HTTPException(400, "Cannot start")

    now = now_utc()
    await db.stage_sessions.update_one(
        {"stage_id": stage_id},
        {"$set": {"status": "accepted", "scheduled_at": now, "live_started_at": now}},
    )
    updated = await db.stage_sessions.find_one({"stage_id": stage_id})
    for participant_id in {updated["host_id"], updated["opponent_id"]}:
        await create_stage_notification(
            user_id=participant_id,
            type="stage_live",
            actor_id=user["user_id"],
            stage_id=stage_id,
            message="Your stage session is live now.",
        )
    await send_push(
        [updated["host_id"], updated["opponent_id"]],
        "Stage is LIVE",
        "Your competition just started. Get on stage now.",
        {"type": "stage_live", "stage_id": stage_id},
    )
    return await serialize_stage(updated, user)


@router.get("/stage/{stage_id}/stream-access")
async def stage_stream_access(stage_id: str, user=Depends(get_current_user)):
    session = await db.stage_sessions.find_one({"stage_id": stage_id})
    if not session:
        raise HTTPException(404, "Not found")

    serialized = await serialize_stage(session, user)
    is_participant = user["user_id"] in (session["host_id"], session["opponent_id"])
    if serialized["status"] not in ("live", "accepted"):
        raise HTTPException(400, "Stage is not active")
    if serialized["status"] != "live" and not is_participant:
        raise HTTPException(403, "Only participants can prepare before the stage starts")

    if not (env_set("AGORA_APP_ID") and env_set("AGORA_APP_CERTIFICATE")):
        return {
            "enabled": False,
            "reason": "Agora not configured on the backend.",
            "role": "host" if is_participant else "audience",
            "channel": session["stage_id"],
        }

    role = "host" if is_participant else "audience"
    return build_agora_token(session["stage_id"], user["user_id"], role)


@router.post("/stage/{stage_id}/rate")
async def stage_rate(stage_id: str, body: StageRateBody, user=Depends(get_current_user)):
    session = await db.stage_sessions.find_one({"stage_id": stage_id})
    if not session:
        raise HTTPException(404, "Not found")

    serialized = await serialize_stage(session, user)
    if serialized["status"] != "live":
        raise HTTPException(400, "Session not live")
    if body.target_user_id not in (session["host_id"], session["opponent_id"]):
        raise HTTPException(400, "Invalid target")
    if user["user_id"] in (session["host_id"], session["opponent_id"]):
        raise HTTPException(400, "Competitors cannot rate")

    update_operations: list[dict] = []
    if body.score is not None:
        score = max(1, min(10, body.score))
        update_operations.extend(
            [
                {"$pull": {"ratings": {"viewer": user["user_id"], "target": body.target_user_id}}},
                {
                    "$push": {
                        "ratings": {
                            "viewer": user["user_id"],
                            "target": body.target_user_id,
                            "score": score,
                            "at": now_utc(),
                        }
                    }
                },
            ]
        )
    if body.reaction:
        if body.reaction not in REACTION_KEYS:
            raise HTTPException(400, "Invalid reaction")
        update_operations.extend(
            [
                {"$pull": {"viewer_reactions": {"viewer": user["user_id"], "target": body.target_user_id}}},
                {
                    "$push": {
                        "viewer_reactions": {
                            "viewer": user["user_id"],
                            "target": body.target_user_id,
                            "reaction": body.reaction,
                            "at": now_utc(),
                        }
                    }
                },
            ]
        )
    for operation in update_operations:
        await db.stage_sessions.update_one({"stage_id": stage_id}, operation)
    return await serialize_stage(await db.stage_sessions.find_one({"stage_id": stage_id}), user)


@router.post("/stage/{stage_id}/end")
async def stage_end(stage_id: str, user=Depends(get_current_user)):
    session = await db.stage_sessions.find_one({"stage_id": stage_id})
    if not session:
        raise HTTPException(404, "Not found")
    if user["user_id"] not in (session["host_id"], session["opponent_id"]):
        raise HTTPException(403, "Not a participant")

    serialized = await serialize_stage(session, user)
    winner = None
    if serialized["host_avg"] > serialized["opponent_avg"]:
        winner = session["host_id"]
    elif serialized["opponent_avg"] > serialized["host_avg"]:
        winner = session["opponent_id"]

    await db.stage_sessions.update_one(
        {"stage_id": stage_id},
        {"$set": {"status": "ended", "winner_id": winner, "ended_at": now_utc()}},
    )
    if winner:
        await db.users.update_one({"user_id": winner}, {"$inc": {"wins": 1, "points": 100}})
        loser = session["opponent_id"] if winner == session["host_id"] else session["host_id"]
        await create_stage_notification(
            user_id=winner,
            type="stage_result",
            actor_id=user["user_id"],
            stage_id=stage_id,
            message="You won your stage battle.",
        )
        await create_stage_notification(
            user_id=loser,
            type="stage_result",
            actor_id=user["user_id"],
            stage_id=stage_id,
            message="Your stage battle has ended.",
        )
        await send_push(
            [winner],
            "You won the Stage!",
            "Your win is locked in and your rating climbed. Keep going.",
            {"type": "stage_won", "stage_id": stage_id},
        )
        await send_push(
            [loser],
            "Stage ended",
            "Tough one. Ready for a rematch?",
            {"type": "stage_lost", "stage_id": stage_id},
        )

    return await serialize_stage(await db.stage_sessions.find_one({"stage_id": stage_id}), user)


@router.get("/stage/live")
async def stage_live_feed(
    offset: int = Query(0, ge=0),
    limit: int = Query(12, ge=1, le=40),
    user=Depends(optional_user),
):
    raw_sessions = [
        session
        async for session in db.stage_sessions.find({"status": {"$in": ["accepted", "live"]}}).sort("scheduled_at", 1).limit(100)
    ]
    sessions = []
    for session in raw_sessions:
        serialized = await serialize_stage(session, user)
        if serialized["status"] == "live":
            sessions.append(serialized)
    total = len(sessions)
    return build_paginated_response(items=sessions[offset: offset + limit], offset=offset, total=total)


@router.get("/stage/my")
async def my_stages(
    offset: int = Query(0, ge=0),
    limit: int = Query(12, ge=1, le=40),
    user=Depends(get_current_user),
):
    query = {"$or": [{"host_id": user["user_id"]}, {"opponent_id": user["user_id"]}]}
    total = await db.stage_sessions.count_documents(query)
    sessions = []
    async for session in db.stage_sessions.find(query).sort("scheduled_at", 1).skip(offset).limit(limit):
        sessions.append(await serialize_stage(session, user))
    return build_paginated_response(items=sessions, offset=offset, total=total)


@router.get("/stage/code/{code}")
async def stage_by_code(code: str, user=Depends(optional_user)):
    session = await db.stage_sessions.find_one({"code": code.upper()})
    if not session:
        raise HTTPException(404, "Session not found")
    return await serialize_stage(session, user)


@router.get("/stage/{stage_id}")
async def stage_detail(stage_id: str, user=Depends(optional_user)):
    session = await db.stage_sessions.find_one({"stage_id": stage_id})
    if not session:
        raise HTTPException(404, "Not found")
    return await serialize_stage(session, user)


@router.get("/stage/user/{user_id}")
async def stages_by_user(
    user_id: str,
    offset: int = Query(0, ge=0),
    limit: int = Query(12, ge=1, le=40),
):
    query = {
        "$or": [{"host_id": user_id}, {"opponent_id": user_id}],
        "status": {"$in": ["accepted", "live", "ended"]},
    }
    total = await db.stage_sessions.count_documents(query)
    sessions = []
    async for session in db.stage_sessions.find(query).sort("scheduled_at", -1).skip(offset).limit(limit):
        sessions.append(await serialize_stage(session))
    return build_paginated_response(items=sessions, offset=offset, total=total)
