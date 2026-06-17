import base64
import hashlib
from functools import lru_cache

from cryptography.fernet import Fernet, InvalidToken

from app.config import DATA_ENCRYPTION_KEY, JWT_SECRET

ENCRYPTED_PREFIX = "enc::"


def _derive_key(secret: str) -> bytes:
    digest = hashlib.sha256(secret.encode()).digest()
    return base64.urlsafe_b64encode(digest)


@lru_cache(maxsize=1)
def get_fernet() -> Fernet:
    key = (DATA_ENCRYPTION_KEY or "").strip()
    raw_key = key.encode() if key else _derive_key(JWT_SECRET)
    return Fernet(raw_key)


def encrypt_text(value: str | None) -> str | None:
    if value is None:
        return None
    if not value or value.startswith(ENCRYPTED_PREFIX):
        return value
    token = get_fernet().encrypt(value.encode()).decode()
    return f"{ENCRYPTED_PREFIX}{token}"


def decrypt_text(value: str | None) -> str | None:
    if value is None:
        return None
    if not value.startswith(ENCRYPTED_PREFIX):
        return value
    token = value[len(ENCRYPTED_PREFIX):]
    try:
        return get_fernet().decrypt(token.encode()).decode()
    except (InvalidToken, ValueError, TypeError):
        return "[Encrypted content unavailable]"
