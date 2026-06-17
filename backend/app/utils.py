import random
import string
from datetime import datetime, timezone
import re


REACTION_KEYS = ("thumbs_up", "heart", "fire", "beast_mode")
HASHTAG_RE = re.compile(r"(?:^|\s)#([A-Za-z0-9_]{2,32})")
MENTION_RE = re.compile(r"(?:^|\s)@([A-Za-z0-9_]{2,32})")


TIERS = [
    ("Beginner", 0),
    ("Intermediate", 500),
    ("Advanced", 2000),
    ("Elite", 5000),
]


def now_utc() -> datetime:
    return datetime.now(timezone.utc)


def ensure_utc(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value


def clean_doc(doc: dict) -> dict:
    doc.pop("_id", None)
    doc.pop("password_hash", None)
    return doc


def compute_tier(points: int) -> str:
    current = "Beginner"
    for name, threshold in TIERS:
        if points >= threshold:
            current = name
    return current


def gen_code(n: int = 6) -> str:
    return "".join(random.choices(string.ascii_uppercase + string.digits, k=n))


def extract_hashtags(text: str) -> list[str]:
    seen: set[str] = set()
    tags: list[str] = []
    for match in HASHTAG_RE.findall(text or ""):
        tag = match.lower()
        if tag in seen:
            continue
        seen.add(tag)
        tags.append(tag)
    return tags


def extract_mentions(text: str) -> list[str]:
    seen: set[str] = set()
    mentions: list[str] = []
    for match in MENTION_RE.findall(text or ""):
        username = match.lower()
        if username in seen:
            continue
        seen.add(username)
        mentions.append(username)
    return mentions
