from collections import Counter, defaultdict
from datetime import timezone, timedelta
from typing import Any, Dict, Optional

from fastapi import APIRouter, Depends, HTTPException

from app.db import db
from app.dependencies import get_current_user
from app.services.ai_features import build_metrics_ai_insights
from app.services.serializers import build_user_public, compute_user_rating_bundle, serialize_community
from app.utils import now_utc


router = APIRouter()


def _days_ago(days: int):
    return now_utc() - timedelta(days=days)


def _normalize_datetime(value: Optional[Any]):
    if value is None:
        return None
    if getattr(value, "tzinfo", None) is None:
        return value.replace(tzinfo=timezone.utc)
    return value


async def _compute_activity_streak(collection_name: str, user_id: str) -> int:
    dates = []
    async for item in getattr(db, collection_name).find(
        {"user_id": user_id},
        {"_id": 0, "created_at": 1},
    ).sort("created_at", -1):
        created_at = item.get("created_at")
        if created_at:
            dates.append(_normalize_datetime(created_at).date())

    if not dates:
        return 0

    unique_dates = sorted(set(dates), reverse=True)
    today = now_utc().date()
    valid_starts = {today, today - timedelta(days=1)}
    if unique_dates[0] not in valid_starts:
        return 0

    streak = 1
    for index in range(1, len(unique_dates)):
        expected = unique_dates[index - 1] - timedelta(days=1)
        if unique_dates[index] != expected:
            break
        streak += 1
    return streak


async def _compute_challenge_progress(
    challenge: dict,
    user_id: str,
    joined_at: Optional[Any],
) -> Dict[str, Any]:
    metric_type = challenge.get("metric_type", "workouts_completed")
    since = joined_at or challenge.get("created_at") or _days_ago(challenge.get("duration_days", 30))
    goal_value = max(int(challenge.get("goal_value", 1)), 1)

    if metric_type == "workouts_completed":
        progress = await db.workouts.count_documents({"user_id": user_id, "created_at": {"$gte": since}})
    elif metric_type == "workout_minutes":
        progress = 0
        async for workout in db.workouts.find(
            {"user_id": user_id, "created_at": {"$gte": since}},
            {"_id": 0, "duration_min": 1},
        ):
            progress += int(workout.get("duration_min", 0) or 0)
    elif metric_type == "calories_burned":
        progress = 0
        async for workout in db.workouts.find(
            {"user_id": user_id, "created_at": {"$gte": since}},
            {"_id": 0, "calories": 1},
        ):
            progress += int(workout.get("calories", 0) or 0)
    elif metric_type == "metrics_logged":
        progress = await db.metrics.count_documents({"user_id": user_id, "created_at": {"$gte": since}})
    elif metric_type == "stage_wins":
        progress = await db.stage_sessions.count_documents(
            {
                "winner_id": user_id,
                "ended_at": {"$gte": since},
            }
        )
    else:
        progress = 0

    completed = progress >= goal_value
    return {
        "progress_value": progress,
        "goal_value": goal_value,
        "progress_ratio": min(progress / goal_value, 1),
        "completed": completed,
    }


async def _serialize_challenge(challenge: dict, user: dict) -> dict:
    challenge = dict(challenge)
    challenge.pop("_id", None)
    entry = await db.challenge_entries.find_one(
        {"challenge_id": challenge["challenge_id"], "user_id": user["user_id"]},
        {"_id": 0},
    )
    progress = await _compute_challenge_progress(
        challenge,
        user["user_id"],
        entry.get("joined_at") if entry else None,
    )
    challenge.update(progress)
    challenge["joined"] = bool(entry)
    challenge["joined_at"] = entry.get("joined_at").isoformat() if entry and entry.get("joined_at") else None
    challenge["reward_claimed"] = bool(entry and entry.get("reward_claimed"))
    return challenge


def _recommendation_reason(candidate: dict, current_user: dict, following_ids: set[str]) -> str:
    shared_goals = set(candidate.get("goals", [])) & set(current_user.get("goals", []))
    if candidate["user_id"] in following_ids:
        return "Already in your circle, so the model treats this as a proven signal rather than a cold recommendation."
    if candidate.get("is_trainer") and shared_goals:
        return f"Trainer overlap on {next(iter(shared_goals)).lower()} makes this a strong coaching match."
    if candidate.get("tier") == current_user.get("tier") and shared_goals:
        return f"Same tier and shared {next(iter(shared_goals)).lower()} goals make this a high-probability rival fit."
    if candidate.get("is_trainer"):
        return "Higher-trust trainer profile that can sharpen your current training block."
    if shared_goals:
        return f"Shared {next(iter(shared_goals)).lower()} goals pushed this profile up the recommendation stack."
    return "The model sees this as a useful stretch connection based on tier, wins, and profile momentum."


def _challenge_reason(challenge: dict, workouts_this_week: int, joined_challenges: int) -> str:
    metric_type = challenge.get("metric_type", "")
    if metric_type == "metrics_logged":
        return "Good fit if you want tighter body-comp feedback and more consistent check-ins."
    if metric_type == "workouts_completed" and workouts_this_week < 4:
        return "The model picked this because a short-term consistency target should be achievable from your current pace."
    if metric_type == "workout_minutes":
        return "Volume-focused challenge that can increase your weekly training signal without changing the whole plan."
    if joined_challenges == 0:
        return "Low-friction first challenge to build accountability quickly."
    return "Recommended because it complements your recent activity pattern."


def _community_reason(community: dict, user: dict) -> str:
    goals = [goal.lower() for goal in user.get("goals", [])]
    if goals:
        return f"Active room with enough member density to surface more {goals[0]} conversations."
    return "High-activity community that should improve your discovery quality fast."


@router.get("/discover/insights")
async def discover_insights(user=Depends(get_current_user)):
    following_ids = {
        row["following"]
        async for row in db.crew.find({"follower": user["user_id"]}, {"_id": 0, "following": 1})
    }
    workouts_this_week = await db.workouts.count_documents(
        {"user_id": user["user_id"], "created_at": {"$gte": _days_ago(7)}}
    )
    latest_metric = await db.metrics.find_one(
        {"user_id": user["user_id"]},
        {"_id": 0},
        sort=[("created_at", -1)],
    )
    joined_challenges = await db.challenge_entries.count_documents({"user_id": user["user_id"]})
    streak_days = await _compute_activity_streak("workouts", user["user_id"])

    candidates = []
    async for candidate in db.users.find(
        {"user_id": {"$ne": user["user_id"]}},
        {"_id": 0, "password_hash": 0},
    ):
        public_candidate = await build_user_public(candidate)
        rating_bundle = await compute_user_rating_bundle(candidate)
        candidate_wins = int(candidate.get("wins", 0) or 0)
        user_wins = int(user.get("wins", 0) or 0)
        public_candidate["is_following"] = candidate["user_id"] in following_ids
        public_candidate["similarity_score"] = (
            (12 if public_candidate["tier"] == user.get("tier") else 0)
            + max(0, 15 - abs(candidate_wins - user_wins))
            + (10 if public_candidate.get("is_trainer") else 0)
            + (8 if set(public_candidate.get("goals", [])) & set(user.get("goals", [])) else 0)
            - (30 if public_candidate["user_id"] in following_ids else 0)
        )
        public_candidate["_sort_rating"] = int(rating_bundle.get("rating_value", 0) or 0)
        candidates.append(public_candidate)

    candidates.sort(key=lambda item: (item["similarity_score"], item.get("_sort_rating", 0)), reverse=True)
    trainer_spotlight = [item for item in candidates if item.get("is_trainer")][:5]
    rival_spotlight = [item for item in candidates if not item.get("is_trainer")][:5]

    communities = []
    async for community in db.communities.find({}, {"_id": 0}).sort("created_at", -1).limit(6):
        serialized_community = await serialize_community(community, user)
        serialized_community["_sort_member_count"] = len(community.get("members", []) or [])
        communities.append(serialized_community)
    communities.sort(key=lambda item: item.get("_sort_member_count", 0), reverse=True)

    challenges = []
    async for challenge in db.challenges.find({"is_active": True}, {"_id": 0}).limit(4):
        challenges.append(await _serialize_challenge(challenge, user))

    leaderboard_rows = []
    async for athlete in db.users.find({}, {"_id": 0, "password_hash": 0}):
        public_athlete = await build_user_public(athlete)
        rating_bundle = await compute_user_rating_bundle(athlete)
        public_athlete["_sort_rating"] = int(rating_bundle.get("rating_value", 0) or 0)
        leaderboard_rows.append(public_athlete)
    leaderboard_rows.sort(key=lambda athlete: athlete.get("_sort_rating", 0), reverse=True)
    leaderboard_rows = [{k: v for k, v in athlete.items() if not k.startswith("_sort_")} for athlete in leaderboard_rows[:5]]

    user_reasons: dict[str, str] = {}
    for item in candidates[:8]:
        user_reasons[item["user_id"]] = _recommendation_reason(item, user, following_ids)

    challenge_reasons = {
        challenge["challenge_id"]: _challenge_reason(challenge, workouts_this_week, joined_challenges)
        for challenge in challenges
    }
    community_reasons = {
        item["community_id"]: _community_reason(item, user)
        for item in communities[:4]
    }
    top_goal = next(iter(user.get("goals", []) or []), "consistency").lower()
    ai_brief = {
        "summary": (
            f"Your discovery model is leaning toward {top_goal}-aligned rivals and coaches, "
            f"with {workouts_this_week} workouts and a {streak_days}-day streak shaping the ranking."
        ),
        "energy_score": min(100, 35 + workouts_this_week * 10 + min(streak_days, 5) * 7 + joined_challenges * 6),
        "focus_tags": [goal for goal in (user.get("goals", []) or [])[:3]] or ["Consistency", "Recovery", "Community"],
        "smart_actions": [
            {
                "title": "Scout a rival",
                "body": "Open a same-tier athlete and compare their momentum markers to your current phase.",
                "route": "/discover",
            },
            {
                "title": "Join one challenge",
                "body": "The recommendation engine performs better once it sees which accountability loops you actually opt into.",
                "route": "/metrics",
            },
            {
                "title": "Tighten your graph",
                "body": "One more metric check-in will improve both coaching and discovery recommendations.",
                "route": "/metrics",
            },
        ],
    }

    return {
        "highlights": {
            "active_streak_days": streak_days,
            "workouts_this_week": workouts_this_week,
            "latest_weight_kg": latest_metric.get("weight_kg") if latest_metric else None,
            "joined_challenges": joined_challenges,
        },
        "ai_brief": ai_brief,
        "user_reasons": user_reasons,
        "challenge_reasons": challenge_reasons,
        "community_reasons": community_reasons,
        "recommended_users": [{k: v for k, v in item.items() if not k.startswith("_sort_")} for item in candidates[:6]],
        "trainer_spotlight": [{k: v for k, v in item.items() if not k.startswith("_sort_")} for item in trainer_spotlight],
        "rival_spotlight": [{k: v for k, v in item.items() if not k.startswith("_sort_")} for item in rival_spotlight],
        "trending_communities": [{k: v for k, v in item.items() if not k.startswith("_sort_")} for item in communities[:4]],
        "leaderboard_preview": leaderboard_rows,
        "challenge_preview": challenges,
    }


@router.get("/leaderboard")
async def leaderboard(user=Depends(get_current_user)):
    overall = []
    async for athlete in db.users.find({}, {"_id": 0, "password_hash": 0}):
        public_athlete = await build_user_public(athlete)
        rating_bundle = await compute_user_rating_bundle(athlete)
        public_athlete["_sort_rating"] = int(rating_bundle.get("rating_value", 0) or 0)
        overall.append(public_athlete)
    overall.sort(key=lambda athlete: athlete.get("_sort_rating", 0), reverse=True)
    overall = overall[:20]
    for rank, athlete in enumerate(overall, start=1):
        athlete["rank"] = rank
        athlete.pop("_sort_rating", None)

    weekly_scores: list[dict] = []
    since = _days_ago(7)
    async for athlete in db.users.find({}, {"_id": 0, "password_hash": 0}):
        workout_count = await db.workouts.count_documents({"user_id": athlete["user_id"], "created_at": {"$gte": since}})
        metric_count = await db.metrics.count_documents({"user_id": athlete["user_id"], "created_at": {"$gte": since}})
        stage_wins = await db.stage_sessions.count_documents({"winner_id": athlete["user_id"], "ended_at": {"$gte": since}})
        workout_minutes = 0
        async for workout in db.workouts.find(
            {"user_id": athlete["user_id"], "created_at": {"$gte": since}},
            {"_id": 0, "duration_min": 1},
        ):
            workout_minutes += int(workout.get("duration_min", 0) or 0)

        weekly_score = workout_count * 25 + metric_count * 8 + stage_wins * 100 + workout_minutes
        if weekly_score <= 0:
            continue
        public_athlete = await build_user_public(athlete)
        public_athlete["weekly_score"] = weekly_score
        public_athlete["weekly_workouts"] = workout_count
        public_athlete["weekly_stage_wins"] = stage_wins
        weekly_scores.append(public_athlete)

    weekly_scores.sort(key=lambda item: item["weekly_score"], reverse=True)
    for index, athlete in enumerate(weekly_scores, start=1):
        athlete["rank"] = index

    return {
        "overall": overall,
        "weekly": weekly_scores[:20],
        "me": next((athlete for athlete in overall if athlete["user_id"] == user["user_id"]), None),
    }


@router.get("/challenges")
async def list_challenges(user=Depends(get_current_user)):
    challenges = []
    async for challenge in db.challenges.find({"is_active": True}, {"_id": 0}).sort("created_at", -1):
        challenges.append(await _serialize_challenge(challenge, user))
    return challenges


@router.get("/challenges/my")
async def my_challenges(user=Depends(get_current_user)):
    entries = []
    async for entry in db.challenge_entries.find({"user_id": user["user_id"]}, {"_id": 0}):
        entries.append(entry)

    challenges = []
    for entry in entries:
        challenge = await db.challenges.find_one({"challenge_id": entry["challenge_id"]}, {"_id": 0})
        if challenge:
            challenges.append(await _serialize_challenge(challenge, user))
    challenges.sort(key=lambda item: (not item.get("completed", False), -item.get("reward_points", 0)))
    return challenges


@router.post("/challenges/{challenge_id}/join")
async def join_challenge(challenge_id: str, user=Depends(get_current_user)):
    challenge = await db.challenges.find_one({"challenge_id": challenge_id, "is_active": True}, {"_id": 0})
    if not challenge:
        raise HTTPException(404, "Challenge not found")

    existing = await db.challenge_entries.find_one(
        {"challenge_id": challenge_id, "user_id": user["user_id"]},
        {"_id": 0},
    )
    if not existing:
        await db.challenge_entries.insert_one(
            {
                "entry_id": f"entry_{challenge_id}_{user['user_id']}",
                "challenge_id": challenge_id,
                "user_id": user["user_id"],
                "joined_at": now_utc(),
                "reward_claimed": False,
            }
        )

    serialized = await _serialize_challenge(challenge, user)
    if serialized["completed"] and not serialized["reward_claimed"]:
        await db.challenge_entries.update_one(
            {"challenge_id": challenge_id, "user_id": user["user_id"]},
            {"$set": {"reward_claimed": True, "completed_at": now_utc()}},
        )
        await db.users.update_one(
            {"user_id": user["user_id"]},
            {"$inc": {"points": int(challenge.get("reward_points", 0) or 0)}},
        )
        serialized["reward_claimed"] = True
    return serialized


@router.get("/metrics/summary")
async def metrics_summary(user=Depends(get_current_user)):
    metrics = []
    async for metric in db.metrics.find({"user_id": user["user_id"]}, {"_id": 0}).sort("created_at", 1):
        metrics.append(metric)
    workouts = []
    async for workout in db.workouts.find({"user_id": user["user_id"]}, {"_id": 0, "created_at": 1}).sort("created_at", -1).limit(40):
        workouts.append(workout)

    latest = metrics[-1] if metrics else None
    previous = metrics[-2] if len(metrics) > 1 else None
    first = metrics[0] if metrics else None
    streak = await _compute_activity_streak("metrics", user["user_id"])

    monthly_count = sum(
        1
        for item in metrics
        if item.get("created_at") and _normalize_datetime(item["created_at"]) >= _days_ago(30)
    )
    weekly_weights = []
    for item in metrics[-8:]:
        created_at = _normalize_datetime(item["created_at"])
        weekly_weights.append(
            {
                "label": created_at.strftime("%d %b"),
                "weight_kg": item.get("weight_kg"),
                "body_fat": item.get("body_fat"),
                "muscle_mass": item.get("muscle_mass"),
            }
        )

    return {
        "latest_entry": latest,
        "previous_entry": previous,
        "entries_count": len(metrics),
        "entries_last_30_days": monthly_count,
        "logging_streak_days": streak,
        "ai_insights": build_metrics_ai_insights(metrics, workouts),
        "change_since_start": {
            "weight_kg": (
                round((latest.get("weight_kg") or 0) - (first.get("weight_kg") or 0), 1)
                if latest and first and latest.get("weight_kg") is not None and first.get("weight_kg") is not None
                else None
            ),
            "body_fat": (
                round((latest.get("body_fat") or 0) - (first.get("body_fat") or 0), 1)
                if latest and first and latest.get("body_fat") is not None and first.get("body_fat") is not None
                else None
            ),
            "muscle_mass": (
                round((latest.get("muscle_mass") or 0) - (first.get("muscle_mass") or 0), 1)
                if latest and first and latest.get("muscle_mass") is not None and first.get("muscle_mass") is not None
                else None
            ),
        },
        "change_since_previous": {
            "weight_kg": (
                round((latest.get("weight_kg") or 0) - (previous.get("weight_kg") or 0), 1)
                if latest and previous and latest.get("weight_kg") is not None and previous.get("weight_kg") is not None
                else None
            ),
            "body_fat": (
                round((latest.get("body_fat") or 0) - (previous.get("body_fat") or 0), 1)
                if latest and previous and latest.get("body_fat") is not None and previous.get("body_fat") is not None
                else None
            ),
            "muscle_mass": (
                round((latest.get("muscle_mass") or 0) - (previous.get("muscle_mass") or 0), 1)
                if latest and previous and latest.get("muscle_mass") is not None and previous.get("muscle_mass") is not None
                else None
            ),
        },
        "timeline": weekly_weights,
    }


@router.get("/workouts/summary")
async def workouts_summary(user=Depends(get_current_user)):
    workouts = []
    async for workout in db.workouts.find({"user_id": user["user_id"]}, {"_id": 0}).sort("created_at", -1).limit(150):
        workouts.append(workout)

    total_minutes = sum(int(workout.get("duration_min", 0) or 0) for workout in workouts)
    total_calories = sum(int(workout.get("calories", 0) or 0) for workout in workouts)
    streak = await _compute_activity_streak("workouts", user["user_id"])

    weekly_buckets = []
    workout_days = defaultdict(lambda: {"minutes": 0, "sessions": 0})
    for offset in range(6, -1, -1):
        label_date = now_utc().date() - timedelta(days=offset)
        workout_days[label_date.strftime("%Y-%m-%d")]
    for workout in workouts:
        created_at = workout.get("created_at")
        if not created_at:
            continue
        key = _normalize_datetime(created_at).date().strftime("%Y-%m-%d")
        if key in workout_days:
            workout_days[key]["minutes"] += int(workout.get("duration_min", 0) or 0)
            workout_days[key]["sessions"] += 1

    for key, value in workout_days.items():
        weekly_buckets.append({"date": key, **value})

    exercise_counter: Counter[str] = Counter()
    personal_bests: dict[str, int] = {}
    for workout in workouts:
        for exercise in workout.get("exercises", []) or []:
            name = (exercise.get("name") or "Exercise").strip()
            if not name:
                continue
            exercise_counter[name] += 1
            weight = int(exercise.get("weight", 0) or 0)
            if weight > personal_bests.get(name, 0):
                personal_bests[name] = weight
        if workout.get("name"):
            exercise_counter[workout["name"]] += 1

    active_challenges = []
    async for challenge in db.challenges.find({"is_active": True}, {"_id": 0}).limit(3):
        active_challenges.append(await _serialize_challenge(challenge, user))

    return {
        "totals": {
            "sessions": len(workouts),
            "minutes": total_minutes,
            "calories": total_calories,
            "streak_days": streak,
        },
        "weekly": weekly_buckets,
        "top_focus": [{"name": name, "count": count} for name, count in exercise_counter.most_common(5)],
        "personal_bests": [{"name": name, "weight": weight} for name, weight in personal_bests.items() if weight > 0][:5],
        "active_challenges": active_challenges,
        "recent": workouts[:5],
    }
