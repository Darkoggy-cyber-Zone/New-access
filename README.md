# NEXUS REMOTE

Permission-based Android Remote Access, Local Server, WebRTC Screen Sharing, and Web Control Platform.

## Architecture Overview

- **Web Control Platform (`src/` + `index.html`)**: Responsive dual-theme (Light & Dark) React/TypeScript control dashboard supporting desktop sidebar navigation, mobile bottom navigation, WebSocket signaling, WebRTC live screen viewer, aspect-ratio-corrected remote input, opt-in WGS84 location map, QR camera/image pairing, and verified APK/source downloads.
- **Backend Signaling, Relay & Artifact Host (`backend/` + `server.ts`)**: Node.js Express + `ws` WebSocket signaling hub with `node:sqlite` persistence (`data/nexus-remote.db`), HMAC-SHA256 short-lived session tokens, `scrypt` password verification, sliding-window rate limiting, and streaming APK/source bundle endpoints.
- **Native Android Host (`android/`)**: Pure Kotlin Jetpack Compose application featuring:
  - `NexusLocalServer`: Embedded Ktor CIO HTTP + WebSocket local server (`port 8443`) + optional authenticated relay client (`OkHttp`).
  - `NexusScreenStreamer`: Genuine Android `MediaProjection` API + WebRTC (`ScreenCapturerAndroid`) real-time screen streaming.
  - `NexusAccessibilityService`: Explicit opt-in `AccessibilityService` for remote tap, swipe, scroll, text entry, and system navigation (`Back`, `Home`, `Recents`).
  - `NexusForegroundService`: Persistent visible notification with one-tap **Emergency Stop** action.
  - `NexusSecurityManager`: `EncryptedSharedPreferences`, PBKDF2WithHmacSHA256 password hashing, one-time pairing codes, and ZXing QR generation.

## Running the Web Platform & Relay Server

```bash
npm install
npm run dev
```

The server listens on `http://0.0.0.0:3000` (with WebSocket signaling at `/ws/signaling`).

### Production Build & Start

```bash
npm run build
NODE_ENV=production npm start
```

## Building & Signing the Native Android APK

> Note: Compiling an Android `.apk` requires JDK 17+ and Android SDK 35 (`build-tools;35.0.0`, `platforms;android-35`).

1. Open `/android` in Android Studio **or** run the build script:
   ```bash
   chmod +x scripts/build-apk.sh
   ./scripts/build-apk.sh
   ```
2. The script compiles `assembleRelease`, signs the binary with `apksigner`, computes its SHA-256 checksum, and places `nexus-remote-release.apk` in `artifacts/apk/`.
3. Once placed in `artifacts/apk/nexus-remote-release.apk`, the website's **Download Signed APK** button and `/api/apk/download` stream the real signed binary with `X-SHA256-Checksum` verification. You can also upload a CI-built APK via `POST /api/apk/upload` using `Authorization: Bearer <NEXUS_ADMIN_TOKEN>`.

## Android Security & System Limitations

- **MediaProjection Consent**: Android always shows a system screen-capture confirmation dialog before streaming begins. NEXUS REMOTE never bypasses this consent.
- **AccessibilityService Boundaries**: Remote taps, swipes, and text input work only after the device owner manually enables *NEXUS REMOTE Control Assistance* in Android Settings → Accessibility.
- **Protected OS Screens**: Android blocks remote input and screen capture on lock screens, system permission prompts, password fields marked secure, and windows with `FLAG_SECURE`.
- **Opt-In Location**: Device GPS coordinates are never collected or broadcast unless runtime location permission is granted AND the device owner explicitly enables the *Share Device Location* toggle.
- **LAN vs Internet Reachability**: Private Wi-Fi IPs (`192.168.x.x`, `10.x.x.x`) are reachable only on the same local network. For remote internet connections, bind the Android app to this server's authenticated WebSocket relay URL.
