# 11 — Flutter Implementation Plan

## 1. Two apps, one feature set
| App | Role in telemedicine | Existing relevant code |
|---|---|---|
| `pranidoctor_user` (patient) | browse doctors, pay (EPS), chat, request/answer calls, history | `features/doctors`, `features/inbox`, empty `features/calls`, `firebase_messaging`, `permission_handler`, Riverpod 2.6, dio |
| `pranidoctor_mobile` (doctor) | availability toggle, incoming requests with countdown, chat, calls, earnings | `partner_availability`, `partner_jobs`, `partner_call_screen.dart` (livekit), Riverpod 3.x, dio, go_router |

The apps use different Riverpod majors and do not share a Dart package. Plan: implement each feature natively in each app following its own conventions (CLAUDE.md rule 7: do not port patterns literally); share only the wire protocol (documented in docs 03/04/10) and, if worthwhile later, extract a `packages/telemed_core` Dart package (decision D-10) — not in the first pass.

## 2. Feature folders (per app)
`features/telemed/` with `data` (dio repositories, WS client, local store), `domain`, `presentation`:
- `availability/` (doctor), `discovery/` (patient)
- `consultation/` (request, payment, waiting room with countdown, completion)
- `payment/` (EPS WebView/redirect handling, status polling)
- `chat/` (conversation list, thread, composer, attachments, unread badges)
- `call/` (incoming UI, active call UI, quality indicator)
- `realtime/` (socket manager, reconnect, ticket auth, event bus)

## 3. State management
Riverpod providers per app version: `AsyncNotifier` for lists, a `RealtimeClient` provider exposing a `Stream` of typed events, repositories injected via providers, optimistic UI for sending with `clientMsgId`. Existing networking: dio with the app's interceptors (auth refresh) — reuse the same client; add WS reconnect with backoff+jitter.

## 4. Dependencies (proposed; owner has pre-approved UI packages that speed development)
| Package | App(s) | Purpose |
|---|---|---|
| `web_socket_channel` | both | realtime transport |
| `livekit_client` (already ^2.3.0 in doctor app) | add to patient app | calls |
| `flutter_callkit_incoming` | both | native incoming-call UI (Android full-screen / iOS CallKit) |
| `firebase_messaging` (+`firebase_core`) | patient already; add to doctor app **later** | push wake-up, deferred until FCM project exists |
| `drift` or `sqflite` | both | local message store/offline queue (choice in Phase 3) |
| `image_picker`, `file_picker`, `cached_network_image` | both | attachments (check existing deps first) |
| `wakelock_plus`, `flutter_webrtc` is transitive via livekit | both | keep screen awake during calls |
| `eps_*` Flutter SDKs | **not used** | payment is initiated by our server; app only opens the returned URL in an in-app WebView |
Each addition is checked against `pubspec.lock` for conflicts and justified in the Phase PR.

## 5. UX specifications (Premium UI Design System)
Per repo rules: consult `premium-ui-engineer`, reuse `lib/src/design_system` (doctor) and `lib/shared/widgets` (patient), Bengali-first strings with line-height >= 1.5, test long strings, goldens/screenshots before claiming done. Key screens: doctor list with availability chips and fee; consultation summary + pay; waiting-for-doctor with timer; chat thread (sent/delivered/read ticks, masked/blocked placeholder, report); incoming call (full screen); in-call (video, audio-only, controls, quality, reconnecting banner); call summary; consultation history; doctor request inbox with countdown and accept/reject; earnings view (doctor).

## 6. Calls: client rules
Fetch token from API per join; never persist tokens; room options: adaptive stream, dynacast, 480p publish preset (admin-configurable cap read from `GET /telemed/config`); audio-only never starts camera; handle `RoomDisconnectedEvent`, `RoomReconnectingEvent`, `RoomReconnectedEvent`; request permissions just-in-time with Bengali rationale dialogs; stop everything on call end; release camera on background if audio-only.

## 7. Platform setup checklist
Android: `POST_NOTIFICATIONS`, `USE_FULL_SCREEN_INTENT`, foreground service (microphone/camera types), cleartext only in debug flavor, ProGuard keep rules for webrtc if release minify is on. iOS (when Apple account exists): `NSCameraUsageDescription`, `NSMicrophoneUsageDescription`, background modes (audio, voip), PushKit entitlement; Apple credentials added later by owner.

## 8. Testing
`dart analyze` + `flutter test` per app (repo rule); widget tests for chat states and countdown; fake `RealtimeClient` for deterministic tests; golden screenshots for new screens; manual device matrix for calls (2 real phones on LAN against local LiveKit).

## 9. Build order
Doctor app availability + request inbox -> patient discovery + consultation + payment (fake gateway) -> chat both -> call screens both (foreground ringing via WS) -> native incoming call + push (after FCM/Apple setup) -> polish.
