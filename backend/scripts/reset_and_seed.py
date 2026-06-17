import asyncio
import sys
from pathlib import Path

from pymongo import MongoClient


ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from app.config import DB_NAME, MONGO_URL  # noqa: E402
from app.db import close_client  # noqa: E402
from app.services.startup import run_startup  # noqa: E402


def drop_all_collections() -> list[str]:
    client = MongoClient(MONGO_URL)
    db = client[DB_NAME]
    names = db.list_collection_names()
    for name in names:
        db.drop_collection(name)
    client.close()
    return names


async def main() -> None:
    dropped = drop_all_collections()
    print(f"Dropped collections: {', '.join(sorted(dropped)) or '(none)'}")
    await run_startup()
    close_client()
    print("Reseeded database with admin and demo accounts.")


if __name__ == "__main__":
    asyncio.run(main())
