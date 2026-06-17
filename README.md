# Crew

Crew is a full-stack mobile fitness social platform built around training, competition, and community. The app combines social content, workout and body-metric tracking, live sessions, real-time chat, and AI-assisted product features into a single mobile experience for athletes, coaches, and fitness-focused communities.

## Overview

Crew is designed as a fitness-first social network where users can:

- build athlete or coach profiles
- share posts and short-form content
- track body metrics and workouts
- discover people, challenges, and communities
- chat in direct messages and groups
- join livestreams and live stage battles
- receive AI-style insights for coaching, discovery, and live audience engagement

The product uses a gamified social model with fitness-themed reactions, competitive progression, recommendation systems, and live interaction loops to increase engagement beyond a traditional tracker or social feed.

## Core Features

- Authentication with email/password, secure token storage, session handling, and Google sign-in support
- Social feed with posts, reactions, saved content, comments, and recommendation-based ranking
- Reels and discovery surfaces for short-form and mixed content exploration
- Stage Mode for live head-to-head fitness battles with audience scoring and winner tracking
- Livestream rooms with live chat, pinned comments, viewer presence, reactions, and guest requests
- Workout logging with summaries, history, and challenge participation
- Body metrics tracking for weight, body fat, and muscle mass with timeline summaries
- Direct and group messaging with modern chat flows and media support
- Communities for niche fitness groups and shared discussion spaces
- AI-enhanced features including coaching insights, recommendation reasoning, and live room analytics

## AI Features

Crew includes an internal intelligence layer built on top of product activity and engagement data. Current capabilities include:

- AI coaching summaries for body metrics and tracking consistency
- momentum and consistency scoring for progress review
- recommendation reasoning for people, communities, and challenges
- live audience analytics for chat sentiment, engagement, and topic detection
- host suggestions for improving live room participation

These features are currently implemented as app-native intelligence and heuristics over user and engagement data, with the architecture ready for deeper model-backed AI integrations later.

## Tech Stack

### Frontend

- React Native
- Expo Router
- TypeScript
- Redux Toolkit Query
- Axios
- Expo Secure Store

### Backend

- FastAPI
- Python
- Motor
- MongoDB
- JWT-based authentication
- WebSockets for realtime communication

### Integrations

- Google authentication
- Cloudinary-ready media upload flow
- Agora-ready live streaming support
- Expo push notification support
- Razorpay-ready payments flow

## Architecture

The project is split into two main applications:

- `frontend/`: Expo + React Native mobile client
- `backend/`: FastAPI service layer and realtime backend

High-level system responsibilities:

- the frontend handles navigation, UI, local auth state, caching, and realtime room/chat UX
- the backend handles authentication, domain logic, recommendations, metrics aggregation, live room events, and persistence
- MongoDB stores user, content, social graph, metrics, workout, chat, and live session data
- WebSockets power live chat, room presence, reaction bursts, and guest-state updates

## Project Structure

```text
Crew/
├─ backend/
│  ├─ app/
│  │  ├─ routers/
│  │  ├─ services/
│  │  ├─ middleware/
│  │  ├─ main.py
│  │  └─ schemas.py
│  ├─ requirements.txt
│  └─ scripts/
├─ frontend/
│  ├─ app/
│  ├─ src/
│  │  ├─ components/
│  │  ├─ lib/
│  │  ├─ store/
│  │  └─ config/
│  ├─ package.json
│  └─ assets/
└─ README.md
```

## Local Setup

### Prerequisites

- Node.js 18+
- Python 3.11+
- MongoDB
- Expo CLI or `npx expo`

### Backend

Install dependencies:

```bash
cd backend
pip install -r requirements.txt
```

Run the API:

```bash
uvicorn app.main:app --reload
```

### Frontend

Install dependencies:

```bash
cd frontend
npm install
```

Start the Expo app:

```bash
npx expo start
```

## Environment Configuration

The frontend expects a backend URL through Expo environment variables:

```env
EXPO_PUBLIC_BACKEND_URL=http://localhost:8000
```

Optional integrations can be enabled with environment variables on the backend, including:

- `AGORA_APP_ID`
- `AGORA_APP_CERTIFICATE`
- `CLOUDINARY_CLOUD_NAME`
- `CLOUDINARY_API_KEY`
- `CLOUDINARY_API_SECRET`
- `RAZORPAY_KEY_ID`
- `RAZORPAY_KEY_SECRET`
- Google authentication credentials
- MongoDB connection settings
- JWT/auth configuration

## Realtime and Live Systems

Crew includes multiple realtime interaction layers:

- live chat for livestreams and stage rooms
- viewer presence tracking
- reaction bursts
- pinned live comments
- guest request and guest approval flow
- chat messaging and read state updates

This makes the app closer to a production-style social platform than a simple CRUD fitness tracker.

## Product Highlights

- Fitness-specific social graph built around `Crew` relationships rather than generic follow mechanics
- Competitive `Stage Mode` designed for live audience interaction and profile progression
- Multiple engagement loops across content, discovery, live rooms, messaging, and metrics
- AI-assisted UX layered into discovery, analytics, and coaching surfaces
- Strong separation between frontend experience and backend domain logic

## Current Status

The repository already includes a broad product surface across:

- auth and profile systems
- feed and discovery
- workout and metric tracking
- chat and communities
- livestream and stage experiences
- recommendation and analytics logic

Some platform integrations are scaffolded and ready to be activated with credentials and deployment setup.

## Future Enhancements

- deeper model-backed AI assistants for training, moderation, and recommendations
- richer streaming production controls
- stronger analytics dashboards for creators and coaches
- improved notifications and retention flows
- subscription and monetization expansion for trainers and premium communities

## License

This project currently does not define a license in the repository. Add one before public distribution if needed.
