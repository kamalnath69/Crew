from motor.motor_asyncio import AsyncIOMotorClient

from app.config import DB_NAME, MONGO_URL


client = AsyncIOMotorClient(MONGO_URL)
db = client[DB_NAME]


def close_client() -> None:
    client.close()
