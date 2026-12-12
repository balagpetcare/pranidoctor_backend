# 04 — LiveKit Architecture (Module B)

## 1. Non-negotiables
- LiveKit is **never** installed in or proxied through the main API process or its host.
- LiveKit API key/secret exist only on the LiveKit host and in the main API's server-side environment. Never in Flutter, never in web bundles, never in git.
- Initial scope: 1-to-1 audio/video, recording disabled, 480p adaptive. Design must allow multi-node later with no rewrite.

## 2. Topology

```mermaid
flowchart TB
  subgraph Phone
    APP[Flutter app<br/>livekit_client]
  end
  subgraph MainHost[Main API host]
    API[API: tokens, room control, webhook receiver]
  end
  subgraph LKHost[LiveKit host - separate]
    LK[livekit-server]
    LKR[(Redis for LiveKit)]
    PROXY[TLS front: Caddy or nginx<br/>wss on 443]
  end
  APP -- 1. POST /telemed/calls/:id/join --> API
  API -- 2. check consultation + payment + role --> API
  API -- 3. CreateRoom (maxParticipants=2) via server SDK --> LK
  API -- 4. short-lived JWT --> APP
  APP -- 5. WSS signalling + WebRTC UDP/TCP/TURN --> LK
  LK -- 6. signed webhooks --> API
  LK --- LKR
```

## 3. Local development on the owner's PC (decided approach)
Everything is developed and tested on the PC first.
- Docker Desktop runs `livekit/livekit-server` and a dedicated `redis` container (do **not** share the app Redis, so behaviour matches production).
- Dev credentials (`devkey` / a long dev secret) are acceptable locally only; production keys are generated separately with `livekit-server generate-keys` on the production host.
- Ports published locally: signalling 7880 (TCP), RTC TCP 7881, one UDP port (e.g. 7882, UDP-mux) for dev. The container must advertise an IP the phone can reach: set `--node-ip=<PC LAN IP>` (documented LiveKit requirement for Docker) or `rtc.node_ip` in config; `use_external_ip: false` locally. Note: a reported issue exists where `--node-ip` is ignored if `use_external_ip: true` is also set in the YAML — keep it `false` in dev.
- Real Android phone on the same Wi-Fi: `LIVEKIT_URL=ws://<PC-LAN-IP>:7880`, Windows Firewall rule for those ports. Android emulator: signalling can use `10.0.2.2`, but media needs the advertised node IP to be reachable from the emulator — to be verified during Phase 6; a real device is the reference test.
- Cleartext `ws://` is allowed in dev only; Android needs `usesCleartextTraffic` limited to debug builds.
- `.env` keys already exist: `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`. Additional (proposed): `LIVEKIT_WEBHOOK_URL` (informational), `LIVEKIT_TOKEN_TTL_SECONDS`, `LIVEKIT_ROOM_EMPTY_TIMEOUT_SECONDS`.

## 4. Production topology
- Separate VPS (or two: SFU and, later, Egress). Docker Compose with: `livekit-server`, `redis` (LiveKit-only), TLS front (Caddy auto-TLS or nginx + certbot).
- DNS (owner has confirmed subdomains are possible): `rtc.<domain>` -> signalling over WSS 443; `turn.<domain>` -> TURN/TLS.
- Firewall (confirm against LiveKit "Ports and firewall" doc at implementation time): 443/TCP (WSS + TURN/TLS), 7881/TCP (RTC over TCP), UDP for RTC (single mux port such as 7882 **or** a range such as 50000–60000), 3478/UDP (TURN/UDP). Everything else closed; Redis bound to localhost/private network only.
- TURN: LiveKit's built-in TURN first (needed for restrictive Bangladesh mobile NATs). Standalone coturn only if benchmarking shows need.
- Multi-node (future): add nodes pointing to the **same Redis**; LiveKit's node selector places rooms; API unchanged because it talks to one signalling URL (load balancer/DNS) — see doc 12.
- Egress (future recording): separate host(s), same Redis, never on the SFU box.

## 5. Server-side API contract (new)
All routes are authenticated app routes; ids are consultation ids, never raw room names from the client.

| Route | Purpose |
|---|---|
| `POST /api/telemed/consultations/:id/calls` | caller (doctor or patient, per policy) starts a call `{mode: AUDIO|VIDEO}`; creates `VideoCall` RINGING; sends WS `call_incoming` + push to callee |
| `POST /api/telemed/calls/:callId/accept` / `reject` / `cancel` / `end` | state transitions (guarded state machine) |
| `POST /api/telemed/calls/:callId/token` | returns `{url, token, room, expiresAt}` for an authorised participant of an ACCEPTED/ACTIVE call |
| `POST /api/telemed/livekit/webhook` | LiveKit webhook receiver (public, signature-verified) |
| `GET  /api/telemed/calls/:callId` | status/history for participants; admin variants in doc 08 |

## 6. Token rules
- Use the official `livekit-server-sdk` (new backend dependency; replaces the hand-rolled `jose` token in new code and gives `RoomServiceClient` + `WebhookReceiver`). The existing partner route keeps working during migration.
- Identity `u_<userId>` (stable, unique); display name in token `name`; metadata carries role only.
- Grants: `roomJoin` for exactly one room; `canPublish`, `canSubscribe`; `canPublishData=false` (no arbitrary data channel unless a feature needs it); `room` = unguessable name `tc_<callId>` (cuid/uuid, not sequential).
- TTL short (default 10 min, admin-configurable): only needs to cover joining/reconnecting; an established connection is not cut when the token expires. A fresh token is requested for each (re)join and re-authorised against current call state.
- Room created server-side with `maxParticipants=2`, `emptyTimeout` and `departureTimeout` small, so stray rooms vanish.
- Server can `removeParticipant` / `deleteRoom` (admin intervention, payment dispute, suspended user).

## 7. Webhooks
- Endpoint reads the **raw body**, validates the LiveKit signature with `WebhookReceiver` (API secret), rejects stale/invalid, de-duplicates by event id (unique constraint on `VideoCallEvent.externalEventId`), then updates `VideoCall`/`VideoCallParticipant`.
- Used for: `room_started`, `participant_joined` (-> ACTIVE, `connectedAt`), `participant_left`, `room_finished` (-> ENDED if API has not already), track/quality events if useful. Duration is computed from server timestamps (first both-connected to end), not trusted from clients.
- LiveKit must be able to reach the API webhook URL: in local dev the container reaches `http://host.docker.internal:3000/...`; in production use HTTPS to the API host with firewall allow-list if feasible.

## 8. Call state machine
```mermaid
stateDiagram-v2
  [*] --> RINGING: start call
  RINGING --> ACCEPTED: callee accepts
  RINGING --> REJECTED: callee rejects
  RINGING --> CANCELLED: caller cancels
  RINGING --> MISSED: ring timeout
  ACCEPTED --> ACTIVE: both participants joined (webhook)
  ACCEPTED --> FAILED: nobody joins within join timeout
  ACTIVE --> ENDED: either ends / room finished
  ACTIVE --> FAILED: media failure, reconnect exhausted
```
Ring timeout, join timeout, max call duration come from admin settings.

## 9. Incoming call delivery
1. Foreground / socket connected: WS `call_incoming` frame -> in-app full-screen ringing UI. Works with **no Firebase** — enough for all local development and foreground testing.
2. App backgrounded/killed: high-priority data push (FCM on Android, APNs VoIP via PushKit on iOS) + native call UI (CallKit / ConnectionService). Requires Firebase project (free; this is FCM, **not** Google Play Console) and an Apple Developer account; both deferred until after local development, with credentials added later (owner decision). Proposed Flutter package: `flutter_callkit_incoming` (approved by owner to add UI packages) plus `firebase_messaging` already present in the user app.
3. Android permissions to add where missing: `POST_NOTIFICATIONS`, `USE_FULL_SCREEN_INTENT`, foreground-service types for microphone/camera during calls, Bluetooth connect (already present in partner app). iOS: camera/microphone usage strings, background modes (voip, audio).

## 10. Client behaviour (Flutter, both apps)
`livekit_client` Room with adaptive stream + dynacast, simulcast layers capped to 480p by publish options and admin-configurable preset, audio-only mode that never publishes video, mic/camera toggles, camera flip, speaker/bluetooth routing, connection-quality indicator from `ParticipantConnectionQualityUpdatedEvent`, automatic reconnect states (reconnecting/resumed/failed) surfaced in the UI, wakelock during call, graceful end on app termination. Shared call UI built once in the design system of each app (patient app must get its own copy; apps do not share packages today).

## 11. Capacity planning (no assumptions)
Target: 100 concurrent 1-to-1 calls = 200 participants, 480p. No server size is assumed. Phase 6/9 run `lk load-test` style benchmarks plus real-device soak tests on the candidate host and record CPU, bandwidth (calls are bandwidth-bound for an SFU), packet loss and join latency before choosing the production size. Server region (Singapore / India / Bangladesh-hosted) is chosen from measured latency from Bangladeshi networks.

## 12. Security checklist
Secrets only server-side; HTTPS/WSS only in production; webhook signature verification; short TTL; unguessable rooms; per-call authorisation on every token; participant cap; admin can eject; no recording; rate-limit token and call-start endpoints; log call events (no media); LiveKit ports other than the listed ones closed; Redis not publicly reachable.
