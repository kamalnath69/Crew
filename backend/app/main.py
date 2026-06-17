import logging

from fastapi import APIRouter, FastAPI
from starlette.middleware.cors import CORSMiddleware
from starlette.middleware.trustedhost import TrustedHostMiddleware

from app.config import CORS_ALLOW_ORIGINS, TRUSTED_HOSTS
from app.db import close_client
from app.middleware.security_headers import SecurityHeadersMiddleware
from app.routers import auth, chat, communities, fitness, health, integrations, live, social, stage
from app.services.startup import run_startup


logging.basicConfig(level=logging.INFO)

app = FastAPI(title="Crew API")
api = APIRouter(prefix="/api")

for router in (
    auth.router,
    social.router,
    fitness.router,
    stage.router,
    live.router,
    chat.router,
    communities.router,
    integrations.router,
    health.router,
):
    api.include_router(router)

app.include_router(api)

app.add_middleware(SecurityHeadersMiddleware)
app.add_middleware(TrustedHostMiddleware, allowed_hosts=TRUSTED_HOSTS or ["*"])

app.add_middleware(
    CORSMiddleware,
    allow_credentials=True,
    allow_origins=CORS_ALLOW_ORIGINS,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.on_event("startup")
async def startup() -> None:
    await run_startup()


@app.on_event("shutdown")
async def shutdown() -> None:
    close_client()
