import random
import uuid

from fastapi import APIRouter, Depends, HTTPException, Request

from app.db import db
from app.dependencies import get_current_user
from app.schemas import (
    AuthSessionPublic,
    ChangePasswordBody,
    ForgotPasswordBody,
    DeleteAccountBody,
    GoogleSessionBody,
    LoginBody,
    RevokeSessionBody,
    RegisterBody,
    ResetPasswordBody,
    TwoFactorDisableBody,
    TwoFactorEnableConfirmBody,
    TwoFactorEnableRequestBody,
    TwoFactorLoginVerifyBody,
    TwoFactorResendBody,
    TwoFactorStatus,
    UpdateProfileBody,
    UpdateSettingsBody,
    UserSettings,
    VerifyEmailConfirmBody,
    VerifyEmailRequestBody,
)
from app.security import hash_password, verify_password
from app.services.auth_mail import (
    RESET_PASSWORD_PURPOSE,
    TWO_FACTOR_ENABLE_PURPOSE,
    TWO_FACTOR_LOGIN_PURPOSE,
    VERIFY_EMAIL_PURPOSE,
    consume_auth_code,
    has_pending_auth_code,
    issue_auth_code,
    send_welcome_email,
)
from app.services.auth_sessions import create_auth_session, list_user_sessions, revoke_all_sessions, revoke_session
from app.services.google_auth import verify_google_id_token
from app.services.serializers import build_user_public
from app.services.startup import DEMO_AVATARS
from app.utils import now_utc


router = APIRouter()


DEFAULT_SETTINGS = UserSettings().model_dump()


def _auth_error(message: str, *, status_code: int | None = None, code: str | None = None, email: str | None = None) -> HTTPException:
    detail: dict[str, str] = {"message": message}
    if code:
        detail["code"] = code
    if email:
        detail["email"] = email
    resolved_status = status_code
    if resolved_status is None:
        resolved_status = 400 if code != "EMAIL_NOT_VERIFIED" else 403
    return HTTPException(status_code=resolved_status, detail=detail)


async def _issue_login_response(user: dict, request: Request | None, *, auth_method: str):
    if user.get("two_factor_enabled", False):
        await issue_auth_code(
            user_id=user["user_id"],
            email=user["email"],
            purpose=TWO_FACTOR_LOGIN_PURPOSE,
            name=user.get("name", ""),
        )
        raise _auth_error(
            "Two-step protection is enabled. We sent a sign-in code to your email.",
            status_code=403,
            code="TWO_FACTOR_REQUIRED",
            email=user["email"],
        )

    token, _session = await create_auth_session(user=user, request=request, auth_method=auth_method)
    return {"token": token, "user": await build_user_public(user)}


@router.post("/auth/register")
async def register(body: RegisterBody):
    email = body.email.lower()
    if await db.users.find_one({"email": email}):
        raise HTTPException(400, "Email already registered")
    if await db.users.find_one({"username": body.username.lower()}):
        raise HTTPException(400, "Username already taken")

    user_id = f"user_{uuid.uuid4().hex[:12]}"
    user = {
        "user_id": user_id,
        "email": email,
        "username": body.username.lower(),
        "password_hash": hash_password(body.password),
        "name": body.name,
        "phone": "",
        "avatar": random.choice(DEMO_AVATARS),
        "bio": "",
        "pronouns": "",
        "location": "",
        "website": "",
        "social_links": {"instagram": "", "tiktok": "", "youtube": "", "x": ""},
        "profile_visibility": {
            "show_click_count": True,
            "show_crew_count": True,
            "show_following_count": True,
            "show_wins_count": True,
            "show_rating_count": True,
            "show_bio": True,
            "show_goals": True,
            "show_location": True,
            "show_website": True,
            "show_trainer_badge": True,
            "show_highlights": True,
        },
        "goals": [],
        "is_trainer": False,
        "account_type": "personal",
        "profile_category": "",
        "verified_profile": False,
        "email_verified": False,
        "email_verified_at": None,
        "two_factor_enabled": False,
        "settings": DEFAULT_SETTINGS,
        "points": 0,
        "wins": 0,
        "crew_count": 0,
        "following_count": 0,
        "session_version": 0,
        "created_at": now_utc(),
    }
    await db.users.insert_one(user)
    await issue_auth_code(
        user_id=user_id,
        email=email,
        purpose=VERIFY_EMAIL_PURPOSE,
        name=body.name,
    )
    return {
        "ok": True,
        "email": email,
        "requires_verification": True,
        "message": "We sent a confirmation code to your email.",
    }


@router.post("/auth/login")
async def login(body: LoginBody, request: Request):
    email = body.email.lower()
    user = await db.users.find_one({"email": email})
    if not user or not verify_password(body.password, user.get("password_hash", "")):
        raise HTTPException(401, "Invalid credentials")
    if not user.get("email_verified", False):
        await issue_auth_code(
            user_id=user["user_id"],
            email=email,
            purpose=VERIFY_EMAIL_PURPOSE,
            name=user.get("name", ""),
        )
        raise _auth_error(
            "Email not verified yet. We sent a fresh confirmation code.",
            code="EMAIL_NOT_VERIFIED",
            email=email,
        )
    return await _issue_login_response(user, request, auth_method="password")


@router.post("/auth/verify-email/request")
async def request_email_verification(body: VerifyEmailRequestBody):
    email = body.email.lower()
    user = await db.users.find_one({"email": email})
    if user and not user.get("email_verified", False):
        await issue_auth_code(
            user_id=user["user_id"],
            email=email,
            purpose=VERIFY_EMAIL_PURPOSE,
            name=user.get("name", ""),
        )
    return {"ok": True, "message": "If that email exists, a confirmation code is on the way."}


@router.post("/auth/verify-email/confirm")
async def confirm_email_verification(body: VerifyEmailConfirmBody, request: Request):
    email = body.email.lower()
    user = await db.users.find_one({"email": email})
    if not user:
        raise HTTPException(400, "Invalid confirmation code")
    record = await consume_auth_code(email=email, purpose=VERIFY_EMAIL_PURPOSE, code=body.code)
    if not record:
        raise HTTPException(400, "Invalid or expired confirmation code")
    now = now_utc()
    await db.users.update_one(
        {"user_id": user["user_id"]},
        {"$set": {"email_verified": True, "email_verified_at": now}},
    )
    fresh = await db.users.find_one({"user_id": user["user_id"]})
    await send_welcome_email(email=fresh["email"], name=fresh.get("name", ""))
    token, _session = await create_auth_session(user=fresh, request=request, auth_method="email_verification")
    return {
        "token": token,
        "user": await build_user_public(fresh),
        "message": "Email verified successfully.",
    }


@router.post("/auth/forgot-password")
async def forgot_password(body: ForgotPasswordBody):
    email = body.email.lower()
    user = await db.users.find_one({"email": email})
    if user:
        await issue_auth_code(
            user_id=user["user_id"],
            email=email,
            purpose=RESET_PASSWORD_PURPOSE,
            name=user.get("name", ""),
        )
    return {"ok": True, "message": "If that email exists, a reset code is on the way."}


@router.post("/auth/reset-password")
async def reset_password(body: ResetPasswordBody):
    email = body.email.lower()
    user = await db.users.find_one({"email": email})
    if not user:
        raise HTTPException(400, "Invalid or expired reset code")
    record = await consume_auth_code(email=email, purpose=RESET_PASSWORD_PURPOSE, code=body.code)
    if not record:
        raise HTTPException(400, "Invalid or expired reset code")
    await db.users.update_one(
        {"user_id": user["user_id"]},
        {
            "$set": {
                "password_hash": hash_password(body.new_password),
                "email_verified": True,
                "email_verified_at": user.get("email_verified_at") or now_utc(),
            },
            "$inc": {"session_version": 1},
        },
    )
    return {"ok": True, "message": "Password updated successfully. You can sign in now."}


@router.get("/auth/two-factor/status", response_model=TwoFactorStatus)
async def get_two_factor_status(user=Depends(get_current_user)):
    fresh = await db.users.find_one({"user_id": user["user_id"]}, {"_id": 0, "email": 1, "two_factor_enabled": 1})
    return {
        "enabled": bool(fresh.get("two_factor_enabled", False)),
        "delivery": "email",
        "email": fresh.get("email", ""),
    }


@router.post("/auth/two-factor/request-enable")
async def request_enable_two_factor(body: TwoFactorEnableRequestBody, user=Depends(get_current_user)):
    fresh = await db.users.find_one({"user_id": user["user_id"]})
    if not fresh or not verify_password(body.current_password, fresh.get("password_hash", "")):
        raise HTTPException(400, "Current password is incorrect")
    await issue_auth_code(
        user_id=fresh["user_id"],
        email=fresh["email"],
        purpose=TWO_FACTOR_ENABLE_PURPOSE,
        name=fresh.get("name", ""),
    )
    return {"ok": True, "message": "We sent a confirmation code to enable two-step protection."}


@router.post("/auth/two-factor/confirm-enable")
async def confirm_enable_two_factor(body: TwoFactorEnableConfirmBody, user=Depends(get_current_user)):
    fresh = await db.users.find_one({"user_id": user["user_id"]})
    if not fresh:
        raise HTTPException(404, "User not found")
    record = await consume_auth_code(email=fresh["email"], purpose=TWO_FACTOR_ENABLE_PURPOSE, code=body.code)
    if not record:
        raise HTTPException(400, "Invalid or expired confirmation code")
    await db.users.update_one({"user_id": fresh["user_id"]}, {"$set": {"two_factor_enabled": True}})
    return {"ok": True, "message": "Two-step protection is now enabled."}


@router.post("/auth/two-factor/disable")
async def disable_two_factor(body: TwoFactorDisableBody, user=Depends(get_current_user)):
    fresh = await db.users.find_one({"user_id": user["user_id"]})
    if not fresh or not verify_password(body.current_password, fresh.get("password_hash", "")):
        raise HTTPException(400, "Current password is incorrect")
    await db.users.update_one({"user_id": fresh["user_id"]}, {"$set": {"two_factor_enabled": False}})
    return {"ok": True, "message": "Two-step protection is turned off."}


@router.post("/auth/two-factor/verify-login")
async def verify_two_factor_login(body: TwoFactorLoginVerifyBody, request: Request):
    email = body.email.lower()
    user = await db.users.find_one({"email": email})
    if not user:
        raise HTTPException(400, "Invalid or expired sign-in code")
    record = await consume_auth_code(email=email, purpose=TWO_FACTOR_LOGIN_PURPOSE, code=body.code)
    if not record:
        raise HTTPException(400, "Invalid or expired sign-in code")
    token, _session = await create_auth_session(user=user, request=request, auth_method="two_factor")
    return {"token": token, "user": await build_user_public(user)}


@router.post("/auth/two-factor/resend-login")
async def resend_two_factor_login(body: TwoFactorResendBody):
    email = body.email.lower()
    user = await db.users.find_one({"email": email})
    if user and user.get("two_factor_enabled", False) and await has_pending_auth_code(email=email, purpose=TWO_FACTOR_LOGIN_PURPOSE):
        await issue_auth_code(
            user_id=user["user_id"],
            email=email,
            purpose=TWO_FACTOR_LOGIN_PURPOSE,
            name=user.get("name", ""),
        )
    return {"ok": True, "message": "If a sign-in challenge is active, a fresh code is on the way."}


@router.post("/auth/google")
async def google_login(body: GoogleSessionBody, request: Request):
    try:
        data = verify_google_id_token(body.id_token)
    except Exception:
        raise HTTPException(401, "Invalid Google token")
    email = data["email"].lower()
    user = await db.users.find_one({"email": email})
    if not user:
        user_id = f"user_{uuid.uuid4().hex[:12]}"
        username = email.split("@")[0].replace(".", "") + uuid.uuid4().hex[:4]
        user = {
            "user_id": user_id,
            "email": email,
            "username": username,
            "password_hash": "",
            "name": data.get("name", email.split("@")[0]),
            "phone": "",
            "avatar": data.get("picture", random.choice(DEMO_AVATARS)),
            "bio": "",
            "pronouns": "",
            "location": "",
            "website": "",
            "social_links": {"instagram": "", "tiktok": "", "youtube": "", "x": ""},
            "profile_visibility": {
                "show_click_count": True,
                "show_crew_count": True,
                "show_following_count": True,
                "show_wins_count": True,
                "show_rating_count": True,
                "show_bio": True,
                "show_goals": True,
                "show_location": True,
                "show_website": True,
                "show_trainer_badge": True,
                "show_highlights": True,
            },
            "goals": [],
            "is_trainer": False,
            "account_type": "personal",
            "profile_category": "",
            "verified_profile": False,
            "email_verified": True,
            "email_verified_at": now_utc(),
            "two_factor_enabled": False,
            "settings": DEFAULT_SETTINGS,
            "points": 0,
            "wins": 0,
            "crew_count": 0,
            "following_count": 0,
            "google_auth": True,
            "session_version": 0,
            "created_at": now_utc(),
        }
        await db.users.insert_one(user)
        await send_welcome_email(email=email, name=user.get("name", ""))
    else:
        if not user.get("google_auth"):
            await db.users.update_one(
                {"user_id": user["user_id"]},
                {
                    "$set": {
                        "google_auth": True,
                        "email_verified": True,
                        "email_verified_at": user.get("email_verified_at") or now_utc(),
                    }
                },
            )
            user = await db.users.find_one({"user_id": user["user_id"]})

    return await _issue_login_response(user, request, auth_method="google")


@router.get("/auth/me")
async def me(user=Depends(get_current_user)):
    return await build_user_public(user)


@router.put("/auth/profile")
async def update_profile(body: UpdateProfileBody, user=Depends(get_current_user)):
    updates = {key: value for key, value in body.model_dump().items() if value is not None}
    if "username" in updates:
        updates["username"] = updates["username"].lower()
        clash = await db.users.find_one(
            {"username": updates["username"], "user_id": {"$ne": user["user_id"]}}
        )
        if clash:
            raise HTTPException(400, "Username taken")
    if "account_type" in updates:
        updates["account_type"] = updates["account_type"].strip().lower()
        if updates["account_type"] not in {"personal", "creator", "business"}:
            raise HTTPException(400, "Invalid account type")
    if "phone" in updates:
        updates["phone"] = updates["phone"].strip()
    if "profile_category" in updates:
        updates["profile_category"] = updates["profile_category"].strip()

    if updates:
        await db.users.update_one({"user_id": user["user_id"]}, {"$set": updates})
    fresh = await db.users.find_one({"user_id": user["user_id"]}, {"_id": 0})
    return await build_user_public(fresh)


@router.get("/auth/settings")
async def get_settings(user=Depends(get_current_user)):
    return {**DEFAULT_SETTINGS, **user.get("settings", {})}


@router.put("/auth/settings")
async def update_settings(body: UpdateSettingsBody, user=Depends(get_current_user)):
    updates = {key: value for key, value in body.model_dump().items() if value is not None}
    if updates:
        await db.users.update_one({"user_id": user["user_id"]}, {"$set": {f"settings.{key}": value for key, value in updates.items()}})
    fresh = await db.users.find_one({"user_id": user["user_id"]}, {"_id": 0})
    return {**DEFAULT_SETTINGS, **fresh.get("settings", {})}


@router.get("/auth/account-status")
async def get_account_status(user=Depends(get_current_user)):
    fresh = await db.users.find_one({"user_id": user["user_id"]}, {"_id": 0})
    warning_count = int(fresh.get("warning_count", 0) or 0)
    restriction_count = int(fresh.get("restriction_count", 0) or 0)
    return {
        "standing": "clear" if warning_count == 0 and restriction_count == 0 else "review",
        "warning_count": warning_count,
        "restriction_count": restriction_count,
        "verified_profile": bool(fresh.get("verified_profile", False)),
        "account_type": fresh.get("account_type", "personal"),
        "community_message": (
            "Your profile is in good standing."
            if warning_count == 0 and restriction_count == 0
            else "Some features may be limited while your account is under review."
        ),
    }


@router.post("/auth/change-password")
async def change_password(body: ChangePasswordBody, request: Request, user=Depends(get_current_user)):
    fresh = await db.users.find_one({"user_id": user["user_id"]})
    if not fresh or not verify_password(body.current_password, fresh.get("password_hash", "")):
        raise HTTPException(400, "Current password is incorrect")
    if verify_password(body.new_password, fresh.get("password_hash", "")):
        raise HTTPException(400, "New password must be different from the current password")

    next_session_version = int(fresh.get("session_version", 0)) + 1
    await db.users.update_one(
        {"user_id": user["user_id"]},
        {
            "$set": {"password_hash": hash_password(body.new_password)},
            "$setOnInsert": {"session_version": 0},
            "$inc": {"session_version": 1},
        },
    )
    await revoke_all_sessions(user["user_id"])
    updated = await db.users.find_one({"user_id": user["user_id"]}, {"_id": 0})
    token, _session = await create_auth_session(user=updated, request=request, auth_method="password_reset")
    return {"ok": True, "token": token}


@router.post("/auth/logout")
async def logout_current(user=Depends(get_current_user)):
    current_session_id = user.get("_current_session_id")
    if current_session_id:
        await revoke_session(current_session_id)
    return {"ok": True}


@router.post("/auth/logout-all")
async def logout_all(user=Depends(get_current_user)):
    await db.users.update_one({"user_id": user["user_id"]}, {"$inc": {"session_version": 1}})
    await revoke_all_sessions(user["user_id"])
    return {"ok": True}


@router.get("/auth/sessions", response_model=list[AuthSessionPublic])
async def get_sessions(user=Depends(get_current_user)):
    return await list_user_sessions(user["user_id"], user.get("_current_session_id"))


@router.delete("/auth/sessions/{session_id}")
async def revoke_single_session(session_id: str, user=Depends(get_current_user)):
    session = await db.auth_sessions.find_one({"session_id": session_id}, {"_id": 0, "user_id": 1})
    if not session or session.get("user_id") != user["user_id"]:
        raise HTTPException(404, "Session not found")
    await revoke_session(session_id)
    return {"ok": True}


@router.delete("/auth/account")
async def delete_account(body: DeleteAccountBody, user=Depends(get_current_user)):
    fresh = await db.users.find_one({"user_id": user["user_id"]})
    if not fresh or not verify_password(body.password, fresh.get("password_hash", "")):
        raise HTTPException(400, "Password is incorrect")

    user_id = user["user_id"]
    await db.users.delete_one({"user_id": user_id})
    await db.posts.delete_many({"user_id": user_id})
    await db.comments.delete_many({"user_id": user_id})
    await db.saved_posts.delete_many({"user_id": user_id})
    await db.post_shares.delete_many({"user_id": user_id})
    await db.notifications.delete_many({"$or": [{"user_id": user_id}, {"actor_id": user_id}]})
    await db.crew.delete_many({"$or": [{"follower": user_id}, {"following": user_id}]})
    await db.follow_requests.delete_many({"$or": [{"requester_id": user_id}, {"target_id": user_id}]})
    await db.message_requests.delete_many({"$or": [{"sender_id": user_id}, {"recipient_id": user_id}]})
    await db.auth_sessions.delete_many({"user_id": user_id})
    await db.auth_codes.delete_many({"user_id": user_id})
    await db.messages.delete_many({"sender_id": user_id})
    await db.chats.update_many({"participants": user_id}, {"$pull": {"participants": user_id}})
    await db.chat_memberships.delete_many({"user_id": user_id})
    await db.metrics.delete_many({"user_id": user_id})
    await db.workouts.delete_many({"user_id": user_id})
    await db.challenge_entries.delete_many({"user_id": user_id})
    await db.stage_sessions.delete_many({"$or": [{"host_id": user_id}, {"opponent_id": user_id}]})
    return {"ok": True}
