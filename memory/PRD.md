# StageMode — Mobile Fitness Social App

## Vision
A mobile fitness social platform that fuses personal training, progress tracking, and gym-focused social media. Users build a fitness identity, post wins, react with fitness-themed emotions, climb tier ranks, and battle each other live in **Stage Mode** competitions for win counts.

## Core Concepts
- **Crew** (instead of "followers") — your fitness connections
- **4 Reactions** — Thumbs Up, Heart, Fire, Beast Mode (each contributes weighted points)
- **Tiers** — Beginner (0+) → Intermediate (500+) → Advanced (2000+) → Elite (5000+) auto-computed from reaction points
- **Stage Mode** — Live head-to-head competitions: invite opponent, schedule, go live, viewers rate via separate scoring (1-10), winner gets a 🏆 win

## Features
1. **Auth** — Email/Password (JWT) + Emergent Google sign-in
2. **Social Feed** — posts (image/video URL), 4 reactions with tier impact, recommendation feed (crew + popularity + recency)
3. **Reels** — vertical snap-scroll short-form videos with reactions
4. **Stage Mode** — invite/accept flow, scheduled live, real-time scoring, winner declared, win count + 100 points to winner. Discoverable via live feed, code, or profile.
5. **Profile** — tier badge, wins, crew count, points, posts grid, stage history
6. **Body Metrics** — weight/body fat/muscle log with progress chart
7. **Workouts** — log + history with totals
8. **Chat** — 1:1 DMs and group chats (WhatsApp/Instagram-style)
9. **Communities** — Facebook-style groups with cover, members, community feed (4 reactions)
10. **Crew/Discover** — search & follow users

## Tech Stack
- **Frontend**: Expo Router (TypeScript), `axios`, `expo-secure-store`, `@expo/vector-icons`
- **Backend**: FastAPI (Python), `motor` (async MongoDB), `bcrypt`, `PyJWT`, `httpx`
- **DB**: MongoDB
- **Theme**: Dark (#0A0A0A) + Red primary (#FF3B30) + tier colors. UFC broadcast aesthetic.

## Demo Accounts (seeded on startup)
| Email | Password | Tier / Role |
|---|---|---|
| `max@demo.app` | `Demo@12345` | Elite, 12 wins |
| `luna@demo.app` | `Demo@12345` | Trainer |
| `kai@demo.app` | `Demo@12345` | Advanced |
| `sam@demo.app` | `Demo@12345` | Beginner |
| `admin@stagemode.app` | `Admin@12345` | Admin |

## Mocked / Future Work
- 🎭 **Live video streaming via Agora.io** — backend token endpoint (`/api/agora/token`) ready and returns 503 with placeholder keys; frontend Stage Live screen probes & shows "📹 VIDEO" badge when keys are configured. Drop in `AGORA_APP_ID` + `AGORA_APP_CERTIFICATE` in `/app/backend/.env` to enable. Mobile dev build will need `react-native-agora` for actual video rendering.
- 🎭 **Cloudinary uploads** — backend signs upload params (`/api/cloudinary/sign`); frontend Create Post has full image picker → Cloudinary upload pipeline. Drop in `CLOUDINARY_CLOUD_NAME` + `CLOUDINARY_API_KEY` + `CLOUDINARY_API_SECRET` to enable; falls back to URL picker / demo media when not set.
- 💼 **Razorpay trainer subscriptions** — backend create-order + signature-verify wired (`/api/payments/order`, `/api/payments/verify`); frontend `/trainer/[id]` screen creates plans, opens Razorpay Checkout (web injection or mobile native module). Drop in `RAZORPAY_KEY_ID` + `RAZORPAY_KEY_SECRET` to enable.
- 🔔 **Expo Push Notifications** — backend stores tokens (`/api/notifications/register-token`) and fans out on chat-message / stage-invite / stage-live / stage-won events. Frontend auto-registers on login (Expo Go push limited in SDK 53; works on EAS development build).

## Smart Business Enhancement
**Win-count auto-shareable cards**: every Stage win prominently bumps `wins` on the profile + adds 100 points (compound climbs to Elite tier). This creates a **viral leaderboard loop** — Elite members are the most-invited rivals, driving daily session creation, daily session rating engagement, and daily DM/community traffic.

## Backend API (key endpoints, all under `/api`)
- Auth: `POST /auth/register`, `POST /auth/login`, `POST /auth/google`, `GET /auth/me`, `PUT /auth/profile`
- Users: `GET /users/search?q=`, `GET /users/{id}`
- Crew: `POST /crew/follow`, `POST /crew/unfollow`, `GET /crew`
- Posts: `POST /posts`, `GET /posts/feed?type=`, `GET /posts/user/{id}`, `POST /posts/{id}/react`
- Metrics: `POST/GET /metrics`
- Workouts: `POST/GET /workouts`
- Stage: `POST /stage/invite`, `POST /stage/{id}/respond`, `POST /stage/{id}/start-now`, `POST /stage/{id}/rate`, `POST /stage/{id}/end`, `GET /stage/live`, `GET /stage/my`, `GET /stage/code/{code}`, `GET /stage/{id}`, `GET /stage/user/{id}`
- Chat: `POST /chats`, `GET /chats`, `GET /chats/{id}`, `GET /chats/{id}/messages`, `POST /chats/{id}/messages`
- Communities: `POST /communities`, `GET /communities`, `GET /communities/mine`, `GET /communities/{id}`, `POST /communities/{id}/join`, `POST /communities/{id}/leave`, `GET /communities/{id}/posts`, `POST /communities/{id}/posts`

## Frontend Routes (expo-router)
- `/login`, `/register`
- `(tabs)/home`, `/reels`, `/stage`, `/chat`, `/profile`
- `/discover` (Crew search via header)
- `/stage/[id]`, `/stage/invite`
- `/profile/[id]`, `/post/create`, `/metrics`, `/workouts`
- `/chat/[id]`, `/chat/new`
- `/communities/[id]`, `/communities/new`
