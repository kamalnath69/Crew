# Crew Google Sign-In Setup

Use these exact first-party app IDs when creating your Google OAuth clients:

- Android package: `com.crew.app`
- iOS bundle ID: `com.crew.app`
- App scheme: `crew`

## Create OAuth clients in Google Cloud

Create separate clients for:

- Android
- iOS
- Web

## Android client

Use:

- Package name: `com.crew.app`
- SHA-1 certificate fingerprint:
  - use your debug keystore fingerprint for local dev
  - use your release keystore fingerprint for production builds later

After Google creates the client, copy the client ID into:

- `frontend/.env` -> `EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID`
- `backend/.env` -> `GOOGLE_ANDROID_CLIENT_ID`

## iOS client

Use:

- Bundle ID: `com.crew.app`

After Google creates the client, copy the client ID into:

- `frontend/.env` -> `EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID`
- `backend/.env` -> `GOOGLE_IOS_CLIENT_ID`

## Web client

Use your web app origin(s), for example:

- `http://localhost:8081`
- your deployed web origin later

Add the web client ID to:

- `frontend/.env` -> `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID`
- `backend/.env` -> `GOOGLE_WEB_CLIENT_ID`

## Expo/dev client fallback client

If you create a Google client specifically for Expo/dev auth, place it in:

- `frontend/.env` -> `EXPO_PUBLIC_GOOGLE_EXPO_CLIENT_ID`
- `backend/.env` -> `GOOGLE_EXPO_CLIENT_ID`

## How to get Android SHA-1

For the local debug keystore on Windows:

```powershell
keytool -list -v -alias androiddebugkey -keystore "$env:USERPROFILE\\.android\\debug.keystore" -storepass android -keypass android
```

## Restart after editing env

Backend:

```powershell
cd d:\Crew\backend
.\venv\Scripts\Activate.ps1
uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```

Frontend:

```powershell
cd d:\Crew\frontend
npx expo start -c
```

## Notes

- Google sign-in is now first-party and no longer depends on Emergent.
- Native Google auth is most reliable in a development build or production build.
- If Google rejects the token on the backend, make sure the matching client ID is also present in `backend/.env`.
