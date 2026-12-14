# 10 — API Specification (proposal)

Conventions: prefix `/api/telemed` (mobile + web users), `/api/admin/telemed` (admin). JSON, zod-validated, errors `{error:{code,message}}` (Bengali messages with stable codes, like the existing call route). Auth: existing access token; `Idempotency-Key` header on every money/creation POST. Cursor pagination `?cursor=&limit=`. All routes need an entry in `openapi.json`. Web proxy files added per route for the admin web. Mobile apps call the API host directly (WebSocket must too).

## 1. Availability and discovery (patient/doctor)
| Method | Path | Notes |
|---|---|---|
| GET | `/doctors?mode=instant|scheduled` | listing with availability, fee, response-time stats |
| GET | `/doctors/:id/slots?from=&to=` | scheduled slots |
| PUT | `/doctor/availability` | doctor sets status/flags (DOCTOR) |
| POST | `/doctor/availability/heartbeat` | optional REST heartbeat |

## 2. Consultations
| POST | `/consultations` | `{doctorId, mode, slotId?, animalId?, note?}` -> creates PENDING_PAYMENT, returns fee snapshot + payment init |
| GET | `/consultations/:id` | participant view |
| GET | `/consultations` | my list |
| POST | `/consultations/:id/accept` · `/reject` | DOCTOR, within window |
| POST | `/consultations/:id/complete` | DOCTOR |
| POST | `/consultations/:id/cancel` | per policy |
| POST | `/consultations/:id/dispute` | participant |

## 3. Payments (EPS)
| POST | `/payments/consultations/:id/initiate` | returns EPS redirect URL; server stores merchantTransactionId |
| GET/POST | `/payments/eps/return` | success/fail/cancel redirect landing; **only triggers server verify**, never marks paid by itself |
| POST | `/payments/eps/webhook` | only if EPS confirms a webhook; signature verified |
| GET | `/payments/consultations/:id` | status polling for the app |
Admin: `GET /payments`, `GET /payments/:id`, `GET /ledger`, `POST /refunds/:id/approve|reject|execute`, `GET /refunds`, `GET /settlements`, `POST /settlements` (build batch), `POST /settlements/:id/mark-paid`, `GET /reconciliation/latest`, `POST /reconciliation/run`.

## 4. Messaging
| POST | `/ws-ticket` | single-use WS ticket |
| POST | `/conversations` | patient requests conversation `{doctorId}` |
| POST | `/conversations/:id/accept` · `/reject` | doctor |
| GET | `/conversations` · `/conversations/:id` | list/detail with unread |
| GET | `/conversations/:id/messages?beforeSeq=&limit=` | history |
| GET | `/sync?since={id:seq,...}` | gap fill |
| POST | `/conversations/:id/messages` | REST send `{clientMsgId,type,text,attachmentIds}` (WS preferred) |
| POST | `/conversations/:id/read` | `{upToSeq}` |
| POST | `/attachments/upload-url` · `/attachments/:id/download-url` | presigned |
| POST | `/conversations/:id/report` | report user/content |
WebSocket endpoint: `wss://<api>/realtime` (frames in doc 03 §4).

## 5. Calls
Per doc 04 §5: `POST /consultations/:id/calls`, `/calls/:id/accept|reject|cancel|end|token`, `GET /calls/:id`, `POST /livekit/webhook`. Existing `POST /api/mobile/partner/jobs/:id/call` remains for backward compatibility and is migrated internally in a later step.

## 6. Admin (all permission-gated, all audited)
Dashboard: `GET /admin/telemed/dashboard`. Conversations: `GET /conversations`, `POST /conversations/:id/access` (reason -> access session), `GET /conversations/:id/messages` (requires active access session), `GET /attachments/:id` (same). Moderation: `GET /moderation/blocked`, `/suspicious`, `POST /moderation/:id/review`, `GET|POST|PATCH /moderation/rules`, `POST /moderation/rules/test`. Calls: `GET /calls`, `POST /calls/:id/eject`. Doctors: `GET /doctors/availability`, `POST /doctors/:id/force-offline`. Disputes: `GET /disputes`, `POST /disputes/:id/decide`. Settings: `GET|PUT /settings` (bounds-checked). Audit: `GET /audit`. Reports: `GET /reports`, `POST /reports/:id/resolve`.

## 7. Error codes (initial)
`CONSULTATION_NOT_PAYABLE`, `PAYMENT_NOT_VERIFIED`, `WINDOW_EXPIRED`, `DOCTOR_UNAVAILABLE`, `CALL_NOT_ALLOWED`, `CALL_UNAVAILABLE`, `MESSAGE_REJECTED_CONTACT`, `MESSAGE_REJECTED_ABUSE`, `MESSAGING_RESTRICTED`, `RATE_LIMITED`, `ACCESS_REASON_REQUIRED`, `PERMISSION_DENIED`, `IDEMPOTENCY_CONFLICT`.

## 8. Versioning and compatibility
New namespace avoids touching existing routes. Contract tests (OpenAPI) in CI. Breaking changes require a new version prefix.
