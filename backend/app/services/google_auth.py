from google.auth.transport.requests import Request
from google.oauth2 import id_token

from app.config import GOOGLE_CLIENT_IDS


def verify_google_id_token(token_value: str) -> dict:
    payload = id_token.verify_oauth2_token(token_value, Request(), audience=None)
    issuer = payload.get("iss")
    if issuer not in {"accounts.google.com", "https://accounts.google.com"}:
        raise ValueError("Invalid Google issuer")
    audience = payload.get("aud")
    if GOOGLE_CLIENT_IDS and audience not in GOOGLE_CLIENT_IDS:
        raise ValueError("Google client is not allowed")
    if not payload.get("email"):
        raise ValueError("Google account is missing an email")
    return payload
