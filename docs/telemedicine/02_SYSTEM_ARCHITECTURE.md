# 02 — System Architecture

## 1. Principles
1. The main API owns **business state**: auth, authorisation, consultations, payments, tokens, webhooks, moderation, admin.
2. LiveKit owns **media transport only** and runs as an independently deployed service.
3. Extend what exists (contact-guard, fee-engine, FCM sender, WalletTransaction pattern, `Setting`, media module, BullMQ). Add new code as new modules; do not rewrite working modules.
4. Every business rule (timeouts, prices, commissions, moderation thresholds, policies) is data in admin-editable settings, never a constant.
5. Real-time messaging state is authoritative in PostgreSQL; WebSocket and push are delivery accelerators, not sources of truth.

## 2. Logical architecture

```mermaid
flowchart LR
  subgraph Clients
    U[pranidoctor_user<br/>Patient app]
    P[pranidoctor_mobile<br/>Doctor app]
    A[pranidoctor-web<br/>Admin Telemedicine Control Center]
  end
  subgraph Main["Main platform (existing VPS)"]
    API[Express API<br/>modules: telemed-*]
    RT[Realtime gateway<br/>WebSocket, same codebase, separate process]
    W[Worker<br/>BullMQ: expiry, settlement, reconcile, push]
    PG[(PostgreSQL)]
    R[(Redis - app)]
    S[(MinIO / S3)]
  end
  subgraph Media["Independent media plane (separate host(s))"]
    LK[LiveKit SFU node(s)]
    LKR[(Redis - LiveKit only)]
    TURN[TURN/TLS built into LiveKit<br/>coturn later if needed]
  end
  EPS[(EPS gateway)]
  FCM[(FCM / APNs)]
  U & P -- REST --> API
  U & P -- WSS --> RT
  A -- REST via proxy --> API
  API --- PG
  RT --- R
  API --- R
  W --- PG
  W --- R
  API --- S
  API -- server SDK: create room, remove participant --> LK
  LK -- signed webhooks --> API
  U & P -- WebRTC media + signalling WSS (token from API) --> LK
  LK --- LKR
  API -- init/verify/refund --> EPS
  W -- push --> FCM
```

## 3. Responsibility split

| Concern | Owner | Notes |
|---|---|---|
| Who may join which call | Main API | token minted only after consultation + payment + role checks |
| Media routing, adaptive streams, TURN | LiveKit | no API process touches media |
| Call lifecycle truth (ringing/active/ended) | Main API DB | LiveKit webhooks confirm, API state machine decides |
| Message persistence/order/moderation | Main API + Postgres | |
| Message live fan-out, presence | Realtime gateway + Redis pub/sub | |
| Payment truth | Main API ledger + EPS server-side verification | |
| Timers (response window, no-show) | BullMQ delayed jobs + DB sweeper | sweeper is the safety net if a job is lost |

## 4. New backend modules (proposed names, under `src/modules/`)
`telemed-availability`, `telemed-consultation`, `telemed-messaging`, `telemed-moderation` (wraps `contact-guard`), `telemed-calls` (supersedes `partner-call.service.ts` internals while keeping its route working), `telemed-payments` (EPS adapter, ledger, refunds, settlements), `telemed-admin`. Each follows the existing module pattern (routes, controller, service, repository, validator, tests).

## 5. Process model
- `api` (existing): REST.
- `realtime` (new entrypoint `src/realtime.ts`): WebSocket only; scalable horizontally; Redis pub/sub for cross-node delivery. In local dev it may be started inside the API process behind a flag to keep the dev loop simple.
- `worker` (existing entrypoint): add queues `telemed-expiry`, `telemed-settlement`, `telemed-reconcile`, `telemed-moderation-async`, `telemed-push`.
- `livekit` (new, separate compose project / host): LiveKit server + its own Redis.

## 6. Environments
| Env | LiveKit | Notes |
|---|---|---|
| Local PC (development, decided by owner) | Docker Desktop container, own Redis container, LAN IP advertised for real phones | doc 04 §3 |
| Staging | one small separate VPS | optional but recommended before production |
| Production | one or more separate hosts, subdomains `rtc.` and `turn.` of the owner's domain | doc 12 |

## 7. Cross-cutting
- Config via env + `Setting` rows; secrets only server-side.
- Observability: Prometheus metrics for call/message/payment counters, structured logs with `consultationId` correlation, LiveKit `/metrics`.
- All admin reads of conversations and all financial interventions write immutable audit rows.
