from datetime import datetime, timedelta, timezone
from typing import Optional

from app.db import db
from app.services.crypto import decrypt_text
from app.utils import REACTION_KEYS, clean_doc, compute_tier, ensure_utc, now_utc

RATING_REACTION_WEIGHTS = {
    "thumbs_up": 1,
    "heart": 2,
    "fire": 3,
    "beast_mode": 4,
}
RATING_WIN_VALUE = 25
RATING_SCALE = 100


def format_compact_number(value: int | float | None) -> str:
    numeric_value = int(value or 0)
    abs_value = abs(numeric_value)
    if abs_value < 1000:
        return str(numeric_value)
    units = (
        (1_000_000_000, "B"),
        (1_000_000, "M"),
        (1_000, "K"),
    )
    for threshold, suffix in units:
        if abs_value >= threshold:
            compact = numeric_value / threshold
            digits = 0 if abs(compact) >= 10 else 1
            rounded = round(compact, digits)
            if float(rounded).is_integer():
                rounded = int(rounded)
            return f"{rounded}{suffix}"
    return str(numeric_value)


def summarize_message(message: dict | None) -> str | None:
    if not message:
        return None
    if message.get("deleted_for_everyone") or message.get("is_deleted"):
        return "Message deleted"
    shared_preview = message.get("shared_preview")
    if isinstance(message.get("shared"), dict) or isinstance(shared_preview, dict):
        kind = (message.get("shared") or {}).get("kind") or (shared_preview or {}).get("kind")
        return "Shared a click" if kind == "post" else "Shared a profile"
    text = (decrypt_text(message.get("text")) or "").strip()
    if text:
        return text[:120]
    attachments = list(message.get("attachments", []) or [])
    if attachments:
        primary = attachments[0]
        kind = primary.get("kind")
        if kind == "image":
            return "Sent a photo"
        if kind == "video":
            return "Sent a video"
        if kind == "audio":
            return "Sent a voice note"
        return f"Sent {primary.get('name') or 'a file'}"
    if message.get("media_url"):
        return "Sent media"
    return "New message"


async def build_user_public(user: dict, viewer: Optional[dict] = None) -> dict:
    public_user = clean_doc(dict(user))
    public_user["profile_visibility"] = {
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
        **(public_user.get("profile_visibility") or {}),
    }
    profile_visibility = public_user["profile_visibility"]
    if "show_rating_count" not in profile_visibility:
        profile_visibility["show_rating_count"] = bool(profile_visibility.get("show_points_count", True))
    rating_bundle = await compute_user_rating_bundle(public_user)
    profile_reactions = public_user.get("profile_reactions", {}) or {}
    profile_reaction_counts = rating_bundle["profile_reaction_counts"]
    wins_value = int(public_user.get("wins", 0) or 0)
    rating_value = rating_bundle["rating_value"]
    public_user["tier"] = compute_tier(rating_value)
    public_user["is_private"] = bool(public_user.get("settings", {}).get("private_account", False))
    public_user["rating"] = format_compact_number(rating_value)
    public_user["wins"] = format_compact_number(wins_value)
    public_user["crew_count"] = format_compact_number(public_user.get("crew_count", 0))
    public_user["following_count"] = format_compact_number(public_user.get("following_count", 0))
    public_user["profile_reaction_counts"] = {key: format_compact_number(value) for key, value in profile_reaction_counts.items()}
    public_user["profile_total_reactions"] = format_compact_number(rating_bundle["profile_total_reactions"])
    public_user["user_profile_reaction"] = None
    if viewer:
        public_user["user_profile_reaction"] = next(
            (key for key in REACTION_KEYS if viewer["user_id"] in (profile_reactions.get(key, []) or [])),
            None,
        )
    public_user.pop("points", None)
    return public_user


async def compute_user_rating_bundle(user: dict) -> dict:
    profile_reactions = user.get("profile_reactions", {}) or {}
    profile_reaction_counts = {key: len(profile_reactions.get(key, []) or []) for key in REACTION_KEYS}
    profile_reaction_score = sum(profile_reaction_counts[key] * RATING_REACTION_WEIGHTS[key] for key in REACTION_KEYS)
    post_reaction_score = 0
    async for post in db.posts.find(
        {"user_id": user["user_id"], "type": {"$in": ["post", "reel"]}},
        {"_id": 0, "reactions": 1},
    ):
        reactions = post.get("reactions", {}) or {}
        post_reaction_score += sum(len(reactions.get(key, []) or []) * RATING_REACTION_WEIGHTS[key] for key in REACTION_KEYS)
    stage_reaction_score = 0
    async for session in db.stage_sessions.find(
        {
            "status": {"$in": ["accepted", "live", "ended"]},
            "viewer_reactions.target": user["user_id"],
        },
        {"_id": 0, "viewer_reactions": 1},
    ):
        for reaction in session.get("viewer_reactions", []) or []:
            if reaction.get("target") != user["user_id"]:
                continue
            reaction_key = reaction.get("reaction")
            if reaction_key in RATING_REACTION_WEIGHTS:
                stage_reaction_score += RATING_REACTION_WEIGHTS[reaction_key]
    wins_value = int(user.get("wins", 0) or 0)
    return {
        "rating_value": (post_reaction_score + profile_reaction_score + stage_reaction_score + wins_value * RATING_WIN_VALUE) * RATING_SCALE,
        "profile_reaction_counts": profile_reaction_counts,
        "profile_total_reactions": sum(profile_reaction_counts.values()),
    }


async def serialize_posts(posts: list[dict], viewer: Optional[dict] = None) -> list[dict]:
    if not posts:
        return []

    clean_posts = [clean_doc(dict(post)) for post in posts]
    post_ids = [post["post_id"] for post in clean_posts]
    user_ids = list({post["user_id"] for post in clean_posts})

    authors: dict[str, dict] = {}
    async for user in db.users.find({"user_id": {"$in": user_ids}}, {"_id": 0, "password_hash": 0}):
        authors[user["user_id"]] = await build_user_public(user)

    tagged_user_ids = list(
        {
            tagged_user_id
            for post in clean_posts
            for tagged_user_id in post.get("tagged_user_ids", [])
        }
    )
    tagged_users: dict[str, dict] = {}
    if tagged_user_ids:
        async for user in db.users.find({"user_id": {"$in": tagged_user_ids}}, {"_id": 0, "password_hash": 0}):
            tagged_users[user["user_id"]] = await build_user_public(user)

    comment_counts: dict[str, int] = {}
    async for row in db.comments.aggregate([
        {"$match": {"post_id": {"$in": post_ids}}},
        {"$group": {"_id": "$post_id", "count": {"$sum": 1}}},
    ]):
        comment_counts[row["_id"]] = row["count"]

    save_counts: dict[str, int] = {}
    async for row in db.saved_posts.aggregate([
        {"$match": {"post_id": {"$in": post_ids}}},
        {"$group": {"_id": "$post_id", "count": {"$sum": 1}}},
    ]):
        save_counts[row["_id"]] = row["count"]

    viewer_saved_post_ids: set[str] = set()
    if viewer:
        async for row in db.saved_posts.find(
            {"post_id": {"$in": post_ids}, "user_id": viewer["user_id"]},
            {"_id": 0, "post_id": 1},
        ):
            viewer_saved_post_ids.add(row["post_id"])

    serialized: list[dict] = []
    for post in clean_posts:
        is_owner_view = bool(viewer and viewer["user_id"] == post["user_id"])
        reactions = post.get("reactions", {}) or {}
        normalized_reactions = {key: list(reactions.get(key, [])) for key in REACTION_KEYS}
        post["author"] = authors.get(post["user_id"])
        reaction_counts = {key: len(values) for key, values in normalized_reactions.items()}
        total_reactions = sum(reaction_counts.values())
        comment_count = comment_counts.get(post["post_id"], 0)
        save_count = save_counts.get(post["post_id"], 0)
        share_count = int(post.get("share_count", 0) or 0)
        post["comments_enabled"] = bool(post.get("comments_enabled", True))
        post["hide_reaction_counts"] = bool(post.get("hide_reaction_counts", False))
        post["hide_share_count"] = bool(post.get("hide_share_count", False))
        post["hashtags"] = list(post.get("hashtags", []))
        post["title"] = post.get("title", "")
        post["body"] = post.get("body", "")
        post["media_kind"] = post.get("media_kind", "image")
        post["tagged_users"] = [
            tagged_users[tagged_user_id]
            for tagged_user_id in post.get("tagged_user_ids", [])
            if tagged_user_id in tagged_users
        ]
        post["is_active_story"] = bool(
            post.get("type") == "story"
            and post.get("created_at")
            and (now_utc() - ensure_utc(post.get("created_at"))).total_seconds() <= 86400
        )
        post["is_archived"] = bool(post.get("is_archived", False))
        archived_at = ensure_utc(post.get("archived_at"))
        post["archived_at"] = archived_at.isoformat() if archived_at else None
        post["created_at"] = ensure_utc(post.get("created_at")).isoformat() if post.get("created_at") else None
        post["user_reaction"] = None
        post["is_saved"] = False
        if viewer:
            post["user_reaction"] = next(
                (key for key, values in normalized_reactions.items() if viewer["user_id"] in values),
                None,
            )
            post["is_saved"] = post["post_id"] in viewer_saved_post_ids
        if post["hide_reaction_counts"] and not is_owner_view:
            reaction_counts = {key: 0 for key in REACTION_KEYS}
            total_reactions = 0
        if post["hide_share_count"] and not is_owner_view:
            share_count = 0
        post["reaction_counts"] = {key: format_compact_number(value) for key, value in reaction_counts.items()}
        post["total_reactions"] = format_compact_number(total_reactions)
        post["comment_count"] = format_compact_number(comment_count)
        post["save_count"] = format_compact_number(save_count)
        post["share_count"] = format_compact_number(share_count)
        post.pop("reactions", None)
        serialized.append(post)

    return serialized


async def serialize_post(post: dict, viewer: Optional[dict] = None) -> dict:
    return (await serialize_posts([post], viewer))[0]


async def serialize_comment(comment: dict, viewer: Optional[dict] = None) -> dict:
    comment = dict(comment)
    comment.pop("_id", None)
    author = await db.users.find_one({"user_id": comment["user_id"]}, {"_id": 0, "password_hash": 0})
    comment["author"] = await build_user_public(author) if author else None
    mentioned_users = []
    mentioned_ids = comment.get("mentioned_user_ids", [])
    if mentioned_ids:
        async for user in db.users.find({"user_id": {"$in": mentioned_ids}}, {"_id": 0, "password_hash": 0}):
            mentioned_users.append(await build_user_public(user))
    comment["mentioned_users"] = mentioned_users
    comment["parent_comment_id"] = comment.get("parent_comment_id")
    reactions = comment.get("reactions", {}) or {}
    normalized_reactions = {key: list(reactions.get(key, [])) for key in REACTION_KEYS}
    reaction_counts = {key: len(values) for key, values in normalized_reactions.items()}
    total_reactions = sum(reaction_counts.values())
    comment["reaction_counts"] = {key: format_compact_number(value) for key, value in reaction_counts.items()}
    comment["total_reactions"] = format_compact_number(total_reactions)
    comment["user_reaction"] = None
    if viewer:
        comment["user_reaction"] = next(
            (key for key, values in normalized_reactions.items() if viewer["user_id"] in values),
            None,
        )
    comment.pop("reactions", None)
    created_at = comment.get("created_at")
    created_at = ensure_utc(created_at)
    if isinstance(created_at, datetime):
        comment["created_at"] = created_at.isoformat()
    edited_at = ensure_utc(comment.get("edited_at"))
    comment["edited_at"] = edited_at.isoformat() if isinstance(edited_at, datetime) else None
    return comment


async def serialize_notification(notification: dict) -> dict:
    notification = dict(notification)
    notification.pop("_id", None)
    actor = None
    actor_id = notification.get("actor_id")
    if actor_id:
        actor = await db.users.find_one({"user_id": actor_id}, {"_id": 0, "password_hash": 0})
    notification["actor"] = await build_user_public(actor) if actor else None
    created_at = notification.get("created_at")
    created_at = ensure_utc(created_at)
    if isinstance(created_at, datetime):
        notification["created_at"] = created_at.isoformat()
    return notification


async def serialize_stage(session: dict, viewer: Optional[dict] = None) -> dict:
    session = dict(session)
    session.pop("_id", None)

    host = await db.users.find_one({"user_id": session["host_id"]}, {"_id": 0, "password_hash": 0})
    opponent = await db.users.find_one(
        {"user_id": session["opponent_id"]},
        {"_id": 0, "password_hash": 0},
    )
    session["host"] = await build_user_public(host) if host else None
    session["opponent"] = await build_user_public(opponent) if opponent else None

    host_scores = [rating["score"] for rating in session.get("ratings", []) if rating["target"] == session["host_id"]]
    opponent_scores = [
        rating["score"]
        for rating in session.get("ratings", [])
        if rating["target"] == session["opponent_id"]
    ]
    viewer_reactions = session.get("viewer_reactions", []) or []
    host_reaction_counts = {key: 0 for key in REACTION_KEYS}
    opponent_reaction_counts = {key: 0 for key in REACTION_KEYS}
    for reaction in viewer_reactions:
        reaction_key = reaction.get("reaction")
        if reaction_key not in REACTION_KEYS:
            continue
        if reaction.get("target") == session["host_id"]:
            host_reaction_counts[reaction_key] += 1
        elif reaction.get("target") == session["opponent_id"]:
            opponent_reaction_counts[reaction_key] += 1
    session["host_avg"] = round(sum(host_scores) / len(host_scores), 1) if host_scores else 0
    session["opponent_avg"] = round(sum(opponent_scores) / len(opponent_scores), 1) if opponent_scores else 0
    session["host_raters"] = len(host_scores)
    session["opponent_raters"] = len(opponent_scores)
    session["host_reaction_counts"] = {key: format_compact_number(value) for key, value in host_reaction_counts.items()}
    session["opponent_reaction_counts"] = {key: format_compact_number(value) for key, value in opponent_reaction_counts.items()}
    session["host_total_reactions"] = format_compact_number(sum(host_reaction_counts.values()))
    session["opponent_total_reactions"] = format_compact_number(sum(opponent_reaction_counts.values()))
    session["user_host_reaction"] = None
    session["user_opponent_reaction"] = None
    if viewer:
        viewer_id = viewer["user_id"]
        for reaction in viewer_reactions:
            if reaction.get("viewer") != viewer_id:
                continue
            if reaction.get("target") == session["host_id"]:
                session["user_host_reaction"] = reaction.get("reaction")
            elif reaction.get("target") == session["opponent_id"]:
                session["user_opponent_reaction"] = reaction.get("reaction")
    session.pop("viewer_reactions", None)

    now = now_utc()
    scheduled_at = session["scheduled_at"]
    if isinstance(scheduled_at, str):
        scheduled_at = datetime.fromisoformat(scheduled_at)
    scheduled_at = ensure_utc(scheduled_at)
    ends_at = scheduled_at + timedelta(minutes=session.get("duration_min", 5))

    if session.get("status") not in {"ended", "declined"} and session.get("status") == "accepted":
        if now >= scheduled_at and now <= ends_at:
            session["status"] = "live"
        elif now > ends_at:
            session["status"] = "ended"

    session["scheduled_at"] = scheduled_at.isoformat()
    session["comments_enabled"] = bool(session.get("comments_enabled", True))
    return session


async def serialize_live_session(session: dict, viewer: dict | None = None) -> dict:
    session = dict(session)
    session.pop("_id", None)
    host = await db.users.find_one({"user_id": session["host_id"]}, {"_id": 0, "password_hash": 0})
    session["host"] = await build_user_public(host) if host else None
    guest_ids = session.get("guest_user_ids", []) or []
    guest_users = []
    if guest_ids:
        async for guest in db.users.find({"user_id": {"$in": guest_ids}}, {"_id": 0, "password_hash": 0}):
            guest_users.append(await build_user_public(guest))
    started_at = ensure_utc(session.get("started_at"))
    ended_at = ensure_utc(session.get("ended_at"))
    session["started_at"] = started_at.isoformat() if isinstance(started_at, datetime) else None
    session["ended_at"] = ended_at.isoformat() if isinstance(ended_at, datetime) else None
    session["viewer_count"] = format_compact_number(int(session.get("viewer_count", 0) or 0))
    session["like_count"] = format_compact_number(int(session.get("like_count", 0) or 0))
    session["comment_count"] = format_compact_number(int(session.get("comment_count", 0) or 0))
    session["comments_enabled"] = bool(session.get("comments_enabled", True))
    session["guest_users"] = guest_users
    session["is_host"] = bool(viewer and viewer["user_id"] == session["host_id"])
    return session


async def serialize_live_comment(comment: dict) -> dict:
    comment = dict(comment)
    comment.pop("_id", None)
    user = await db.users.find_one({"user_id": comment["user_id"]}, {"_id": 0, "password_hash": 0})
    comment["author"] = await build_user_public(user) if user else None
    comment["text"] = decrypt_text(comment.get("text")) or ""
    created_at = ensure_utc(comment.get("created_at"))
    comment["created_at"] = created_at.isoformat() if isinstance(created_at, datetime) else None
    return comment


async def serialize_chat(chat: dict, viewer: dict) -> dict:
    return (await serialize_chats([chat], viewer))[0]


async def serialize_chats(chats: list[dict], viewer: dict) -> list[dict]:
    if not chats:
        return []

    clean_chats = [clean_doc(dict(chat)) for chat in chats]
    chat_ids = [chat["chat_id"] for chat in clean_chats]
    participant_ids = list({participant_id for chat in clean_chats for participant_id in chat.get("participants", [])})
    users_by_id: dict[str, dict] = {}
    async for user in db.users.find({"user_id": {"$in": participant_ids}}, {"_id": 0, "password_hash": 0}):
        users_by_id[user["user_id"]] = await build_user_public(user)

    memberships_by_chat: dict[str, dict] = {}
    async for membership in db.chat_memberships.find(
        {"user_id": viewer["user_id"], "chat_id": {"$in": chat_ids}},
        {"_id": 0},
    ):
        memberships_by_chat[membership["chat_id"]] = membership

    serialized: list[dict] = []
    for chat in clean_chats:
        membership = memberships_by_chat.get(chat["chat_id"], {})
        cleared_at = ensure_utc(membership.get("cleared_at"))
        participants = [
            users_by_id[participant_id]
            for participant_id in chat.get("participants", [])
            if participant_id in users_by_id
        ]
        chat["participants_data"] = participants
        if chat.get("type") == "dm":
            other = next((participant for participant in participants if participant["user_id"] != viewer["user_id"]), None)
            chat["display_name"] = other["name"] if other else "Direct"
            chat["display_avatar"] = other["avatar"] if other else ""
            chat["other_user_id"] = other["user_id"] if other else None
        else:
            chat["display_name"] = chat.get("name", "Group")
            chat["display_avatar"] = chat.get("avatar", "")
            chat["other_user_id"] = None
        chat["description"] = chat.get("description", "")
        chat["admin_ids"] = list(chat.get("admin_ids", []))
        chat["is_group_admin"] = viewer["user_id"] in chat["admin_ids"]
        chat["invite_code"] = chat.get("invite_code")
        invite_link_expires_at = ensure_utc(chat.get("invite_link_expires_at"))
        chat["invite_link_expires_at"] = (
            invite_link_expires_at.isoformat() if isinstance(invite_link_expires_at, datetime) else None
        )
        settings = chat.get("settings", {}) or {}
        chat["settings"] = {
            "only_admins_can_edit": bool(settings.get("only_admins_can_edit", False)),
            "only_admins_can_invite": bool(settings.get("only_admins_can_invite", False)),
            "disappearing_hours": settings.get("disappearing_hours"),
            "theme_key": membership.get("theme_key"),
        }
        visible_message_query = {
            "chat_id": chat["chat_id"],
            "deleted_for_user_ids": {"$ne": viewer["user_id"]},
            "$or": [{"expires_at": None}, {"expires_at": {"$gt": now_utc()}}],
        }
        if isinstance(cleared_at, datetime):
            visible_message_query["created_at"] = {"$gt": cleared_at}
        latest_visible_message = await db.messages.find_one(
            visible_message_query,
            {"_id": 0},
            sort=[("created_at", -1)],
        )
        unread_query = {
            **visible_message_query,
            "sender_id": {"$ne": viewer["user_id"]},
            "read_by": {"$ne": viewer["user_id"]},
        }
        unread_count = await db.messages.count_documents(unread_query)
        created_at = ensure_utc(chat.get("created_at"))
        last_message_at = ensure_utc(
            latest_visible_message.get("created_at") if latest_visible_message else chat.get("last_message_at")
        )
        chat["last_message"] = summarize_message(latest_visible_message) if latest_visible_message else None
        chat["created_at"] = created_at.isoformat() if isinstance(created_at, datetime) else None
        chat["last_message_at"] = last_message_at.isoformat() if isinstance(last_message_at, datetime) else None
        chat["unread_count"] = format_compact_number(unread_count)
        chat["is_archived"] = bool(membership.get("archived_at"))
        serialized.append(chat)
    return serialized


async def serialize_message(message: dict) -> dict:
    message = dict(message)
    message.pop("_id", None)
    message["text"] = decrypt_text(message.get("text")) or ""
    message["e2ee_enabled"] = bool(message.get("e2ee_enabled", False))
    message["e2ee_payload"] = message.get("e2ee_payload") if message.get("e2ee_enabled") else None

    sender = await db.users.find_one({"user_id": message["sender_id"]}, {"_id": 0, "password_hash": 0})
    message["sender"] = await build_user_public(sender) if sender else None
    attachments = []
    for attachment in message.get("attachments", []):
        current = dict(attachment)
        current["view_once"] = bool(current.get("view_once", False))
        current["view_once_consumed"] = bool(current.get("view_once_consumed", False))
        current["opened_by_user_ids"] = list(current.get("opened_by_user_ids", []))
        opened_at = ensure_utc(current.get("opened_at"))
        current["opened_at"] = opened_at.isoformat() if isinstance(opened_at, datetime) else None
        attachments.append(current)
    message["attachments"] = attachments
    message["deleted_for_everyone"] = bool(message.get("deleted_for_everyone", False))
    message["is_deleted"] = bool(message.get("deleted_for_everyone", False))
    message["deleted_at"] = None
    message["delivered_by"] = list(message.get("delivered_by", []))
    mentioned_users: list[dict] = []
    mentioned_user_ids = list(message.get("mentioned_user_ids", []))
    if mentioned_user_ids:
        async for mentioned_user in db.users.find({"user_id": {"$in": mentioned_user_ids}}, {"_id": 0, "password_hash": 0}):
            mentioned_users.append(await build_user_public(mentioned_user))
    message["mentioned_users"] = mentioned_users

    if message.get("reply_to_message_id"):
        reply_target = await db.messages.find_one({"message_id": message["reply_to_message_id"]}, {"_id": 0})
        if reply_target:
            reply_sender = await db.users.find_one(
                {"user_id": reply_target["sender_id"]},
                {"_id": 0, "password_hash": 0},
            )
            reply_text = "Encrypted message" if reply_target.get("e2ee_enabled") else (
                "This message was deleted."
                if reply_target.get("deleted_for_everyone")
                else (decrypt_text(reply_target.get("text")) or "")
            )
            reply_attachments = []
            if not reply_target.get("deleted_for_everyone"):
                for attachment in reply_target.get("attachments", []) or []:
                    current = dict(attachment)
                    current["view_once"] = bool(current.get("view_once", False))
                    current["view_once_consumed"] = bool(current.get("view_once_consumed", False))
                    current["opened_by_user_ids"] = list(current.get("opened_by_user_ids", []))
                    opened_at = ensure_utc(current.get("opened_at"))
                    current["opened_at"] = opened_at.isoformat() if isinstance(opened_at, datetime) else None
                    reply_attachments.append(current)
            message["reply_to_message"] = {
                "message_id": reply_target["message_id"],
                "sender_id": reply_target["sender_id"],
                "sender_name": reply_sender.get("name") if reply_sender else "Unknown",
                "text": reply_text,
                "attachments": reply_attachments,
                "created_at": (
                    reply_created_at.isoformat()
                    if (reply_created_at := ensure_utc(reply_target.get("created_at")))
                    else None
                ),
            }
        else:
            message["reply_to_message"] = None
    else:
        message["reply_to_message"] = None

    shared = message.get("shared")
    message["shared_preview"] = None
    if isinstance(shared, dict):
        kind = shared.get("kind")
        entity_id = shared.get("id")
        if kind == "post" and entity_id:
            post = await db.posts.find_one({"post_id": entity_id}, {"_id": 0})
            if post:
                serialized_post = await serialize_post(post)
                message["shared_preview"] = {
                    "kind": "post",
                    "id": entity_id,
                    "title": serialized_post.get("author", {}).get("name") or "Shared post",
                    "subtitle": serialized_post.get("caption") or "Open post",
                    "image_url": serialized_post.get("media_url"),
                    "username": serialized_post.get("author", {}).get("username"),
                }
        elif kind == "profile" and entity_id:
            user = await db.users.find_one({"user_id": entity_id}, {"_id": 0, "password_hash": 0})
            if user:
                public_user = await build_user_public(user)
                message["shared_preview"] = {
                    "kind": "profile",
                    "id": entity_id,
                    "title": public_user.get("name") or "Shared profile",
                    "subtitle": public_user.get("bio") or f"@{public_user.get('username', '')}",
                    "image_url": public_user.get("avatar"),
                    "username": public_user.get("username"),
                }

    created_at = message.get("created_at")
    created_at = ensure_utc(created_at)
    if isinstance(created_at, datetime):
        message["created_at"] = created_at.isoformat()

    deleted_at = ensure_utc(message.get("deleted_at"))
    if isinstance(deleted_at, datetime):
        message["deleted_at"] = deleted_at.isoformat()

    if message.get("deleted_for_everyone"):
        message["text"] = "This message was deleted."
        message["e2ee_enabled"] = False
        message["e2ee_payload"] = None
        message["media_url"] = None
        message["attachments"] = []
        message["shared"] = None
        message["shared_preview"] = None
        message["reply_to_message"] = None
        message["mentioned_users"] = []

    return message


async def serialize_community(community: dict, viewer: Optional[dict] = None) -> dict:
    community = dict(community)
    community.pop("_id", None)
    community["member_count"] = format_compact_number(len(community.get("members", [])))
    if viewer:
        community["is_member"] = viewer["user_id"] in community.get("members", [])
    return community
