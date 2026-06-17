from __future__ import annotations

from collections import Counter
from typing import Any

from app.services.crypto import decrypt_text
from app.utils import ensure_utc, now_utc


POSITIVE_WORDS = {
    "amazing",
    "beast",
    "clean",
    "elite",
    "fire",
    "good",
    "great",
    "hard",
    "impressive",
    "insane",
    "love",
    "massive",
    "nice",
    "proud",
    "sharp",
    "solid",
    "strong",
}
NEGATIVE_WORDS = {
    "bad",
    "confused",
    "hate",
    "injury",
    "lost",
    "rough",
    "sloppy",
    "slow",
    "stuck",
    "tired",
    "weak",
    "worse",
}
TOPIC_KEYWORDS = {
    "Training": {"lift", "lifts", "rep", "reps", "set", "sets", "volume", "cardio", "legs", "bench", "squat", "deadlift", "pump"},
    "Nutrition": {"meal", "meals", "protein", "carb", "carbs", "calories", "diet", "cut", "bulk", "hydration", "water"},
    "Recovery": {"sleep", "rest", "recovery", "soreness", "stress", "fatigue", "deload"},
    "Stage Form": {"pose", "posing", "symmetry", "stage", "lat", "back", "front", "conditioning", "quarter"},
    "Coaching": {"tips", "coach", "plan", "routine", "program", "how", "why"},
    "Community": {"crew", "team", "chat", "support", "fam", "group"},
}
INTENT_PATTERNS = {
    "Coaching Qs": {"how", "should", "tips", "plan", "routine", "program"},
    "Logistics": {"when", "where", "link", "time", "schedule", "pin"},
    "Feedback": {"rate", "judge", "who", "winner", "better", "thoughts"},
    "Support": {"proud", "let's", "love", "fire", "beast", "go"},
}


def _clamp(value: float, minimum: int = 0, maximum: int = 100) -> int:
    return max(minimum, min(int(round(value)), maximum))


def _tokenize(text: str) -> list[str]:
    sanitized = []
    for char in text.lower():
        sanitized.append(char if char.isalnum() else " ")
    return [token for token in "".join(sanitized).split() if len(token) >= 3]


def _delta(latest: dict | None, earlier: dict | None, field: str) -> float | None:
    if not latest or not earlier:
        return None
    if latest.get(field) is None or earlier.get(field) is None:
        return None
    return round(float(latest[field]) - float(earlier[field]), 1)


def build_metrics_ai_insights(metrics: list[dict], workouts: list[dict]) -> dict[str, Any]:
    current_time = now_utc()
    latest = metrics[-1] if metrics else None
    previous = metrics[-2] if len(metrics) > 1 else None
    first = metrics[0] if metrics else None

    entries_last_21 = sum(
        1
        for item in metrics
        if item.get("created_at")
        and (created_at := ensure_utc(item["created_at"]))
        and (current_time - created_at).days <= 21
    )
    entries_last_30 = sum(
        1
        for item in metrics
        if item.get("created_at")
        and (created_at := ensure_utc(item["created_at"]))
        and (current_time - created_at).days <= 30
    )
    workouts_last_14 = sum(
        1
        for item in workouts
        if item.get("created_at")
        and (created_at := ensure_utc(item["created_at"]))
        and (current_time - created_at).days <= 14
    )
    days_since_last = (
        (current_time - ensure_utc(latest["created_at"])).days
        if latest and latest.get("created_at") and ensure_utc(latest["created_at"])
        else None
    )

    weight_from_start = _delta(latest, first, "weight_kg")
    fat_from_start = _delta(latest, first, "body_fat")
    muscle_from_start = _delta(latest, first, "muscle_mass")
    weight_from_previous = _delta(latest, previous, "weight_kg")

    consistency_score = _clamp(entries_last_30 * 6 + min(len(metrics), 8) * 4 - (12 if (days_since_last or 0) > 7 else 0))
    momentum_seed = 42 + entries_last_30 * 3 + workouts_last_14 * 4
    if fat_from_start is not None and fat_from_start < 0:
        momentum_seed += 8
    if muscle_from_start is not None and muscle_from_start > 0:
        momentum_seed += 10
    if weight_from_previous is not None and abs(weight_from_previous) <= 0.8:
        momentum_seed += 4
    if days_since_last is not None and days_since_last > 7:
        momentum_seed -= 14
    momentum_score = _clamp(momentum_seed)

    summary_parts: list[str] = []
    if len(metrics) < 2:
        summary = "AI coach needs a second check-in to read your trend, but it already sees the start of a tracking habit."
    else:
        if fat_from_start is not None and fat_from_start < 0:
            summary_parts.append(f"body fat is down {abs(fat_from_start):.1f}%")
        if muscle_from_start is not None and muscle_from_start > 0:
            summary_parts.append(f"muscle mass is up {muscle_from_start:.1f} kg")
        if weight_from_start is not None and abs(weight_from_start) >= 0.5:
            direction = "up" if weight_from_start > 0 else "down"
            summary_parts.append(f"weight is {direction} {abs(weight_from_start):.1f} kg")
        if workouts_last_14 >= 4:
            summary_parts.append(f"training frequency is solid with {workouts_last_14} recent sessions")
        if not summary_parts:
            summary_parts.append("your trend is stable, but the model wants more logs before making a strong call")
        summary = "AI coach read: " + "; ".join(summary_parts[:3]) + "."

    wins: list[str] = []
    if consistency_score >= 65:
        wins.append("Logging cadence is strong enough to trust the trend line.")
    if fat_from_start is not None and fat_from_start < 0:
        wins.append("Body fat is moving in the right direction.")
    if muscle_from_start is not None and muscle_from_start > 0:
        wins.append("Muscle mass is trending up instead of flatlining.")
    if workouts_last_14 >= 5:
        wins.append("Recent workout density supports faster feedback loops.")
    if not wins:
        wins.append("You have enough signal to start building a useful baseline.")

    recommendations: list[str] = []
    if (days_since_last or 0) > 6:
        recommendations.append("Log another check-in within 48 hours so the model stops treating your trend as stale.")
    if workouts_last_14 < 3:
        recommendations.append("Add 2 to 3 sessions over the next 14 days to give the coach stronger momentum data.")
    if fat_from_start is None and muscle_from_start is None:
        recommendations.append("Track body fat or muscle mass occasionally so recommendations can move beyond scale-only analysis.")
    if weight_from_previous is not None and abs(weight_from_previous) > 1.2:
        recommendations.append("Use your next note to explain the spike or drop so future signals can separate noise from real change.")
    if not recommendations:
        recommendations.append("Keep the same logging rhythm for another week and the next milestone forecast will tighten up.")

    risk_flags: list[dict[str, str]] = []
    if (days_since_last or 0) > 10:
        risk_flags.append(
            {
                "title": "Trend confidence falling",
                "detail": "Your last metric entry is getting old, so the model is weighting older data more heavily.",
                "severity": "medium",
            }
        )
    if weight_from_previous is not None and abs(weight_from_previous) > 1.5:
        risk_flags.append(
            {
                "title": "Large weigh-in swing",
                "detail": "A sharp jump between the last two entries may be water, timing, or recovery noise rather than a real body change.",
                "severity": "medium",
            }
        )
    if workouts_last_14 == 0:
        risk_flags.append(
            {
                "title": "No recent training signal",
                "detail": "Without recent workouts, recommendations lean more on body logs than actual performance behavior.",
                "severity": "high",
            }
        )

    next_milestone = "Add one more metric entry to unlock a more confident next-step forecast."
    if workouts_last_14 >= 3 and len(metrics) >= 3:
        next_milestone = "Stay on pace for 7 days and the coach can estimate whether you are cutting, maintaining, or recomping."
    if consistency_score >= 70 and momentum_score >= 70:
        next_milestone = "Your next milestone is sustaining this rhythm long enough to confirm the trend, not chasing a dramatic change."

    return {
        "momentum_score": momentum_score,
        "consistency_score": consistency_score,
        "summary": summary,
        "wins": wins[:3],
        "recommendations": recommendations[:3],
        "risk_flags": risk_flags[:3],
        "next_milestone": next_milestone,
    }


def build_live_room_ai_analytics(
    room_type: str,
    room_id: str,
    comments: list[dict],
    *,
    viewer_count: int = 0,
    like_count: int = 0,
    comment_count: int = 0,
) -> dict[str, Any]:
    topic_counter: Counter[str] = Counter()
    intent_counter: Counter[str] = Counter()
    unique_authors: set[str] = set()
    sample_texts: list[str] = []
    positive_hits = 0
    negative_hits = 0
    question_count = 0

    for comment in comments[-80:]:
        text = decrypt_text(comment.get("text")) or ""
        if not text.strip():
            continue
        sample_texts.append(text.strip())
        unique_authors.add(comment.get("user_id", ""))
        lowered = text.lower()
        tokens = set(_tokenize(text))
        positive_hits += sum(1 for token in tokens if token in POSITIVE_WORDS)
        negative_hits += sum(1 for token in tokens if token in NEGATIVE_WORDS)
        if "?" in text:
            question_count += 1
        for topic, keywords in TOPIC_KEYWORDS.items():
            if tokens & keywords:
                topic_counter[topic] += len(tokens & keywords)
        for intent, keywords in INTENT_PATTERNS.items():
            if tokens & keywords:
                intent_counter[intent] += 1

    sample_size = len(sample_texts)
    sentiment_score = 50
    if sample_size:
        raw_sentiment = (positive_hits - negative_hits) / max(sample_size, 1)
        sentiment_score = _clamp(52 + raw_sentiment * 18)

    engagement_score = _clamp(
        viewer_count * 2.4 + like_count * 0.55 + comment_count * 1.4 + len(unique_authors) * 5 + question_count * 3
    )
    if engagement_score >= 80:
        audience_vibe = "Electric"
    elif engagement_score >= 62:
        audience_vibe = "Upbeat"
    elif engagement_score >= 42:
        audience_vibe = "Focused"
    else:
        audience_vibe = "Quiet"

    top_topics = [{"label": label, "count": count} for label, count in topic_counter.most_common(4)]
    audience_intents = [{"label": label, "count": count} for label, count in intent_counter.most_common(4)]

    host_suggestions: list[str] = []
    if question_count >= 3:
        host_suggestions.append("Answer one tactical audience question out loud to convert chat energy into retention.")
    if top_topics:
        host_suggestions.append(f"Lean into {top_topics[0]['label'].lower()} for the next beat because that is where chat attention is clustering.")
    if engagement_score < 45:
        host_suggestions.append("Prompt the room with a fast yes-or-no question to wake up passive viewers.")
    if room_type == "stage" and any(item["label"] == "Feedback" for item in audience_intents):
        host_suggestions.append("Ask the audience for a clean winner call or rating cue while attention is still high.")
    if not host_suggestions:
        host_suggestions.append("Chat is balanced right now, so keep the current topic and use reactions to test what lands best.")

    moderation_notes: list[str] = []
    if sentiment_score < 42:
        moderation_notes.append("Audience sentiment has cooled off; tighten the room topic or reset the energy.")
    if negative_hits >= max(3, positive_hits):
        moderation_notes.append("Several comments read as frustrated or negative, so keep an eye on moderation.")

    highlight_comment = None
    if sample_texts:
        highlight_comment = max(sample_texts, key=lambda item: len(item) + (10 if "?" in item else 0))

    return {
        "room_type": room_type,
        "room_id": room_id,
        "sample_size": sample_size,
        "audience_vibe": audience_vibe,
        "sentiment_score": sentiment_score,
        "engagement_score": engagement_score,
        "top_topics": top_topics,
        "audience_intents": audience_intents,
        "host_suggestions": host_suggestions[:3],
        "moderation_notes": moderation_notes[:2],
        "highlight_comment": highlight_comment,
    }
