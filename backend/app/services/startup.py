import logging
import os
import uuid
from datetime import timedelta
from pathlib import Path

from app.db import db
from app.security import hash_password
from app.utils import now_utc


logger = logging.getLogger("crew")

DEFAULT_SETTINGS = {
    "private_account": False,
    "allow_dm_from_non_crew": True,
    "show_activity_status": True,
    "push_notifications_enabled": True,
    "email_notifications_enabled": True,
    "autoplay_videos": True,
    "workout_reminders_enabled": False,
    "login_alerts_enabled": True,
    "discoverable_by_email": False,
    "comment_filter_enabled": True,
    "manual_tag_approval": False,
    "allow_mentions_from_non_crew": True,
    "remix_enabled": True,
    "allow_group_invites": True,
    "read_receipts_enabled": True,
    "live_alerts_enabled": True,
    "promo_alerts_enabled": False,
    "content_sensitivity_reduced": False,
    "focus_mode_enabled": False,
    "daily_reminder_enabled": False,
    "notification_limit_enabled": False,
    "data_saver_enabled": False,
    "high_quality_uploads_enabled": True,
    "captions_enabled": True,
    "reduced_motion_enabled": False,
    "creator_tools_enabled": False,
    "partner_content_enabled": False,
    "quick_replies_enabled": False,
    "linked_sharing_enabled": False,
    "allow_post_tags": True,
    "allow_comment_replies": True,
    "moment_archive_enabled": True,
}

ADMIN_AVATAR = "https://images.pexels.com/photos/10960029/pexels-photo-10960029.jpeg?auto=compress&cs=tinysrgb&w=400"
DEMO_AVATAR = "https://images.pexels.com/photos/3912944/pexels-photo-3912944.jpeg?auto=compress&cs=tinysrgb&w=400"
DEMO_AVATARS = [ADMIN_AVATAR, DEMO_AVATAR]
DEMO_MEDIA = [
    "https://images.pexels.com/photos/17840/pexels-photo.jpg?auto=compress&cs=tinysrgb&w=900",
    "https://images.pexels.com/photos/4720796/pexels-photo-4720796.jpeg?auto=compress&cs=tinysrgb&w=900",
    "https://images.unsplash.com/photo-1628935291759-bbaf33a66dc6?w=900",
    "https://images.pexels.com/photos/9968139/pexels-photo-9968139.jpeg?auto=compress&cs=tinysrgb&w=900",
]


async def ensure_indexes() -> None:
    await db.users.create_index("email", unique=True)
    await db.users.create_index("username", unique=True)
    await db.users.create_index("user_id", unique=True)
    await db.posts.create_index([("created_at", -1)])
    await db.posts.create_index([("type", 1), ("created_at", -1)])
    await db.posts.create_index([("user_id", 1), ("created_at", -1)])
    await db.posts.create_index([("user_id", 1), ("is_archived", 1), ("created_at", -1)])
    await db.posts.create_index([("type", 1), ("is_archived", 1), ("created_at", -1)])
    await db.posts.create_index("post_id", unique=True)
    await db.comments.create_index([("post_id", 1), ("created_at", -1)])
    await db.comments.create_index([("post_id", 1), ("parent_comment_id", 1), ("created_at", 1)])
    await db.comments.create_index("comment_id", unique=True)
    await db.moment_highlights.create_index("highlight_id", unique=True)
    await db.moment_highlights.create_index([("user_id", 1), ("updated_at", -1)])
    await db.saved_posts.create_index([("user_id", 1), ("post_id", 1)], unique=True)
    await db.saved_posts.create_index([("user_id", 1), ("created_at", -1)])
    await db.post_shares.create_index([("user_id", 1), ("post_id", 1), ("created_at", -1)])
    await db.metrics.create_index([("user_id", 1), ("created_at", -1)])
    await db.workouts.create_index([("user_id", 1), ("created_at", -1)])
    await db.stage_sessions.create_index("code", unique=True)
    await db.stage_sessions.create_index([("status", 1), ("scheduled_at", 1)])
    await db.stage_sessions.create_index([("host_id", 1), ("scheduled_at", -1)])
    await db.stage_sessions.create_index([("opponent_id", 1), ("scheduled_at", -1)])
    await db.live_sessions.create_index("live_id", unique=True)
    await db.live_sessions.create_index([("host_id", 1), ("started_at", -1)])
    await db.live_sessions.create_index([("status", 1), ("started_at", -1)])
    await db.live_comments.create_index([("room_type", 1), ("room_id", 1), ("created_at", -1)])
    await db.live_comments.create_index("comment_id", unique=True)
    await db.challenge_entries.create_index([("challenge_id", 1), ("user_id", 1)], unique=True)
    await db.chats.create_index("chat_id", unique=True)
    await db.chats.create_index([("participants", 1), ("last_message_at", -1)])
    await db.chats.create_index("invite_code", unique=True, sparse=True)
    await db.chats.create_index([("type", 1), ("last_message_at", -1)])
    await db.messages.create_index("message_id", unique=True)
    await db.messages.create_index([("chat_id", 1), ("created_at", -1)])
    await db.messages.create_index([("chat_id", 1), ("sender_id", 1), ("read_by", 1)])
    await db.messages.create_index([("chat_id", 1), ("deleted_for_user_ids", 1), ("deleted_for_everyone", 1)])
    await db.messages.create_index([("chat_id", 1), ("mentioned_user_ids", 1), ("created_at", -1)])
    await db.chat_memberships.create_index([("chat_id", 1), ("user_id", 1)], unique=True)
    await db.chat_memberships.create_index([("user_id", 1), ("archived_at", -1)])
    await db.chat_calls.create_index("call_id", unique=True)
    await db.chat_calls.create_index([("chat_id", 1), ("status", 1), ("created_at", -1)])
    await db.chat_calls.create_index([("participants", 1), ("status", 1), ("created_at", -1)])
    await db.message_requests.create_index([("recipient_id", 1), ("status", 1), ("created_at", -1)])
    await db.message_requests.create_index([("sender_id", 1), ("recipient_id", 1), ("status", 1)])
    await db.message_requests.create_index("request_id", unique=True)
    await db.notifications.create_index([("user_id", 1), ("created_at", -1)])
    await db.notifications.create_index("notification_id", unique=True, sparse=True)
    await db.crew.create_index([("follower", 1), ("following", 1)], unique=True)
    await db.crew.create_index([("following", 1), ("created_at", -1)])
    await db.follow_requests.create_index([("requester_id", 1), ("target_id", 1), ("status", 1)])
    await db.follow_requests.create_index([("target_id", 1), ("status", 1), ("created_at", -1)])
    await db.rate_limits.create_index("bucket", unique=True)
    await db.rate_limits.create_index("expires_at", expireAfterSeconds=120)
    await db.auth_codes.create_index("code_id", unique=True)
    await db.auth_codes.create_index([("email", 1), ("purpose", 1), ("created_at", -1)])
    await db.auth_codes.create_index("expires_at", expireAfterSeconds=0)
    await db.auth_sessions.create_index("session_id", unique=True)
    await db.auth_sessions.create_index([("user_id", 1), ("created_at", -1)])


async def seed_users() -> tuple[str, str]:
    admin_email = os.environ["ADMIN_EMAIL"]
    admin_password = os.environ["ADMIN_PASSWORD"]
    demo_email = "demo@local.dev"
    demo_password = "Demo@12345"

    admin = await db.users.find_one({"email": admin_email}, {"_id": 0, "user_id": 1})
    if not admin:
        admin_id = f"user_{uuid.uuid4().hex[:12]}"
        await db.users.insert_one(
            {
                "user_id": admin_id,
                "email": admin_email,
                "username": "admin",
                "password_hash": hash_password(admin_password),
                "name": "Admin",
                "phone": "",
                "avatar": ADMIN_AVATAR,
                "bio": "Crew control hub and platform admin.",
                "pronouns": "they/them",
                "location": "Bengaluru, India",
                "website": "",
                "social_links": {"instagram": "", "tiktok": "", "youtube": "", "x": ""},
                "goals": ["Grow the crew", "Coach the platform"],
                "is_trainer": True,
                "account_type": "business",
                "profile_category": "Platform Team",
                "verified_profile": True,
                "email_verified": True,
                "email_verified_at": now_utc(),
                "two_factor_enabled": False,
                "settings": DEFAULT_SETTINGS,
                "points": 1500,
                "wins": 4,
                "crew_count": 1,
                "following_count": 1,
                "role": "admin",
                "created_at": now_utc(),
            }
        )
    else:
        admin_id = admin["user_id"]
        await db.users.update_one(
            {"user_id": admin_id},
            {
                "$set": {
                    "email_verified": True,
                    "email_verified_at": now_utc(),
                    "two_factor_enabled": False,
                }
            },
        )

    demo = await db.users.find_one({"email": demo_email}, {"_id": 0, "user_id": 1})
    if not demo:
        demo_id = f"user_{uuid.uuid4().hex[:12]}"
        await db.users.insert_one(
            {
                "user_id": demo_id,
                "email": demo_email,
                "username": "demo",
                "password_hash": hash_password(demo_password),
                "name": "Demo Athlete",
                "phone": "",
                "avatar": DEMO_AVATAR,
                "bio": "Demo account for trying clicks, clips, lives, stage, and chat.",
                "pronouns": "",
                "location": "Chennai, India",
                "website": "",
                "social_links": {"instagram": "", "tiktok": "", "youtube": "", "x": ""},
                "goals": ["Build muscle", "Stay consistent", "Win stage battles"],
                "is_trainer": False,
                "account_type": "personal",
                "profile_category": "",
                "verified_profile": False,
                "email_verified": True,
                "email_verified_at": now_utc(),
                "two_factor_enabled": False,
                "settings": DEFAULT_SETTINGS,
                "points": 820,
                "wins": 1,
                "crew_count": 1,
                "following_count": 1,
                "role": "demo",
                "created_at": now_utc(),
            }
        )
    else:
        demo_id = demo["user_id"]
        await db.users.update_one(
            {"user_id": demo_id},
            {
                "$set": {
                    "email_verified": True,
                    "email_verified_at": now_utc(),
                    "two_factor_enabled": False,
                }
            },
        )

    await db.crew.update_one(
        {"follower": admin_id, "following": demo_id},
        {"$setOnInsert": {"created_at": now_utc()}},
        upsert=True,
    )
    await db.crew.update_one(
        {"follower": demo_id, "following": admin_id},
        {"$setOnInsert": {"created_at": now_utc()}},
        upsert=True,
    )
    return admin_id, demo_id


async def seed_content(admin_id: str, demo_id: str) -> None:
    if await db.posts.count_documents({}) == 0:
        post_seed = [
            (admin_id, "post", DEMO_MEDIA[0], "Admin click: welcome to the fresh Crew experience. #crew #fitness"),
            (demo_id, "reel", DEMO_MEDIA[1], "Demo clip: fast push workout highlights. #pushday #clip"),
            (demo_id, "post", DEMO_MEDIA[2], "Demo click: progressive overload check-in. #strength #click"),
            (admin_id, "reel", DEMO_MEDIA[3], "Admin clip: coaching cues for clean reps. #form #coach"),
            (demo_id, "story", DEMO_MEDIA[0], "Quick moment before cardio."),
            (admin_id, "story", DEMO_MEDIA[1], "Going live later with platform tips."),
        ]
        for index, (user_id, type_value, media_url, caption) in enumerate(post_seed):
            await db.posts.insert_one(
                {
                    "post_id": f"post_{uuid.uuid4().hex[:12]}",
                    "user_id": user_id,
                    "media_url": media_url,
                    "caption": caption,
                    "title": "",
                    "body": "",
                    "type": type_value,
                    "media_kind": "video" if type_value == "reel" else "image",
                    "hashtags": [token.strip("#").lower() for token in caption.split() if token.startswith("#")],
                    "mentioned_user_ids": [],
                    "tagged_user_ids": [],
                    "reactions": {"thumbs_up": [], "heart": [], "fire": [], "beast_mode": []},
                    "share_count": 0,
                    "created_at": now_utc() - timedelta(hours=index * 4),
                }
            )
        logger.info("Seeded minimal clicks, clips, and moments")

    if await db.chats.count_documents({}) == 0:
        chat_id = f"chat_{uuid.uuid4().hex[:12]}"
        await db.chats.insert_one(
            {
                "chat_id": chat_id,
                "type": "dm",
                "participants": [admin_id, demo_id],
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
                "created_by": admin_id,
                "created_at": now_utc(),
                "last_message": "Welcome to the demo workspace.",
                "last_message_at": now_utc(),
            }
        )
        await db.messages.insert_one(
            {
                "message_id": f"msg_{uuid.uuid4().hex[:12]}",
                "chat_id": chat_id,
                "sender_id": admin_id,
                "text": "Welcome to the demo workspace.",
                "media_url": None,
                "attachments": [],
                "read_by": [admin_id],
                "created_at": now_utc() - timedelta(minutes=5),
            }
        )
        await db.messages.insert_one(
            {
                "message_id": f"msg_{uuid.uuid4().hex[:12]}",
                "chat_id": chat_id,
                "sender_id": demo_id,
                "text": "Ready to test clicks, clips, lives, and stage mode.",
                "media_url": None,
                "attachments": [],
                "read_by": [demo_id],
                "created_at": now_utc() - timedelta(minutes=2),
            }
        )

    if await db.metrics.count_documents({}) == 0:
        metric_seed = [
            {"user_id": demo_id, "weight_kg": 81.2, "body_fat": 18.4, "muscle_mass": 35.1, "note": "Starting baseline", "created_at": now_utc() - timedelta(days=14)},
            {"user_id": demo_id, "weight_kg": 80.6, "body_fat": 17.8, "muscle_mass": 35.5, "note": "Good consistency week", "created_at": now_utc() - timedelta(days=3)},
            {"user_id": admin_id, "weight_kg": 73.4, "body_fat": 15.0, "muscle_mass": 31.2, "note": "Platform grind still counts", "created_at": now_utc() - timedelta(days=5)},
        ]
        for index, metric in enumerate(metric_seed):
            await db.metrics.insert_one({"metric_id": f"m_seed_{index}", **metric})

    if await db.workouts.count_documents({}) == 0:
        workout_seed = [
            {
                "user_id": demo_id,
                "name": "Demo Push Session",
                "duration_min": 54,
                "calories": 360,
                "note": "Solid pressing volume.",
                "exercises": [{"name": "Bench Press", "sets": 4, "reps": 6, "weight": 85}],
                "created_at": now_utc() - timedelta(days=4),
            },
            {
                "user_id": demo_id,
                "name": "Demo Pull Session",
                "duration_min": 49,
                "calories": 330,
                "note": "Back and rear delt focus.",
                "exercises": [{"name": "Barbell Row", "sets": 4, "reps": 8, "weight": 70}],
                "created_at": now_utc() - timedelta(days=1),
            },
            {
                "user_id": admin_id,
                "name": "Admin Conditioning",
                "duration_min": 38,
                "calories": 280,
                "note": "Quick circuit before reviews.",
                "exercises": [{"name": "Air Bike", "sets": 6, "reps": 1, "weight": 0}],
                "created_at": now_utc() - timedelta(days=2),
            },
        ]
        for index, workout in enumerate(workout_seed):
            await db.workouts.insert_one({"workout_id": f"w_seed_{index}", **workout})

    if await db.challenges.count_documents({}) == 0:
        challenge_seed = [
            {
                "challenge_id": "challenge_consistency_six",
                "title": "6 Session Streak",
                "description": "Log six workout sessions and prove your consistency.",
                "category": "Consistency",
                "metric_type": "workouts_completed",
                "goal_value": 6,
                "duration_days": 21,
                "reward_points": 120,
                "difficulty": "Core",
                "banner": DEMO_MEDIA[0],
                "is_active": True,
                "created_at": now_utc(),
            },
            {
                "challenge_id": "challenge_metrics_weekly",
                "title": "Check-In Ritual",
                "description": "Log three body metric entries to keep your progress honest.",
                "category": "Recovery",
                "metric_type": "metrics_logged",
                "goal_value": 3,
                "duration_days": 21,
                "reward_points": 90,
                "difficulty": "Starter",
                "banner": DEMO_MEDIA[2],
                "is_active": True,
                "created_at": now_utc(),
            },
        ]
        for challenge in challenge_seed:
            await db.challenges.insert_one(challenge)


def write_credentials_file() -> None:
    Path("/app/memory").mkdir(parents=True, exist_ok=True)
    cred_path = Path("/app/memory/test_credentials.md")
    cred_path.write_text(
        "# Crew Test Credentials\n\n"
        f"## Admin\n- email: {os.environ['ADMIN_EMAIL']}\n- password: {os.environ['ADMIN_PASSWORD']}\n- role: admin\n\n"
        "## Demo\n"
        "- email: demo@local.dev\n"
        "- password: Demo@12345\n"
        "- role: demo\n\n"
        "## Auth Endpoints\n"
        "- POST /api/auth/register\n"
        "- POST /api/auth/login\n"
        "- POST /api/auth/google\n"
        "- GET /api/auth/me (Bearer token)\n"
    )


async def run_startup() -> None:
    await ensure_indexes()
    admin_id, demo_id = await seed_users()
    await seed_content(admin_id, demo_id)
    write_credentials_file()
