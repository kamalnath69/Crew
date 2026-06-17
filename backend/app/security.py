from datetime import timedelta

import bcrypt
import jwt

from app.config import ACCESS_TOKEN_DAYS, JWT_ALG, JWT_SECRET
from app.utils import now_utc


def hash_password(password: str) -> str:
    return bcrypt.hashpw(password.encode(), bcrypt.gensalt()).decode()


def verify_password(password: str, hashed: str) -> bool:
    try:
        return bcrypt.checkpw(password.encode(), hashed.encode())
    except Exception:
        return False


def create_token(user_id: str, email: str, session_version: int = 0, session_id: str | None = None) -> str:
    payload = {
        "sub": user_id,
        "email": email,
        "sv": session_version,
        "exp": now_utc() + timedelta(days=ACCESS_TOKEN_DAYS),
        "iat": now_utc(),
    }
    if session_id:
        payload["sid"] = session_id
    return jwt.encode(payload, JWT_SECRET, algorithm=JWT_ALG)


def decode_token(token: str) -> dict:
    return jwt.decode(token, JWT_SECRET, algorithms=[JWT_ALG])
