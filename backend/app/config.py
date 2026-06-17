import os
from pathlib import Path

from dotenv import load_dotenv


ROOT_DIR = Path(__file__).resolve().parent.parent
load_dotenv(ROOT_DIR / ".env")

MONGO_URL = os.environ["MONGO_URL"]
DB_NAME = os.environ["DB_NAME"]
JWT_SECRET = os.environ["JWT_SECRET"]
DATA_ENCRYPTION_KEY = os.getenv("DATA_ENCRYPTION_KEY", "").strip()
JWT_ALG = "HS256"
ACCESS_TOKEN_DAYS = 30


def env_bool(name: str, default: bool = False) -> bool:
    value = os.getenv(name)
    if value is None:
        return default
    return value.strip().lower() in {"1", "true", "yes", "on"}


SMTP_HOST = os.getenv("SMTP_HOST", "").strip()
SMTP_PORT = int(os.getenv("SMTP_PORT", "587"))
SMTP_USER = os.getenv("SMTP_USER", "").strip()
SMTP_PASSWORD = os.getenv("SMTP_PASSWORD", "").strip().strip('"').strip("'")
SMTP_FROM = os.getenv("SMTP_FROM", SMTP_USER).strip()
SMTP_TLS = env_bool("SMTP_TLS", True)

GOOGLE_CLIENT_IDS = [
    value.strip()
    for value in [
        os.getenv("GOOGLE_ANDROID_CLIENT_ID", ""),
        os.getenv("GOOGLE_IOS_CLIENT_ID", ""),
        os.getenv("GOOGLE_WEB_CLIENT_ID", ""),
        os.getenv("GOOGLE_EXPO_CLIENT_ID", ""),
    ]
    if value and value.strip()
]


def env_csv(name: str, default: str = "") -> list[str]:
    value = os.getenv(name, default)
    return [item.strip() for item in value.split(",") if item.strip()]


CORS_ALLOW_ORIGINS = env_csv("CORS_ALLOW_ORIGINS", "*")
TRUSTED_HOSTS = env_csv("TRUSTED_HOSTS", "*")
