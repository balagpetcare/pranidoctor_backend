# 03 — Messaging Architecture (Module A)

## 1. Transport evaluation

| Option | Pros | Cons | Verdict |
|---|---|---|---|
| A. `ws` library, own small protocol | one lightweight dependency, full control, mobile `web_socket_channel` is first-party-ish | we write ack/reconnect logic | **Selected** |
| B. Socket.IO | rooms, auto reconnect | heavier, custom protocol on mobile (extra Dart package), sticky sessions for polling | Rejected |
| C. SSE + REST | simple | one-way, poor on mobile background | Rejected |
| D. Managed chat (Firebase, Stream, etc.) | fast | new third-party service, data leaves our control; brief forbids unnecessary services | Rejected |
| E. Next.js route handlers for WS | — | Next route handlers cannot hold WebSockets | Not possible |

Decision: `ws` in a **separate realtime process** (`src/realtime.ts`) from the same codebase, Redis pub/sub for cross-node fan-out. REST remains a complete fallback (send, sync, history), so the app works even when the socket is down. Mobile connects to the API host directly over `wss://` (it cannot pass through the Next.js proxy). New dependencies: `ws` (backend), `web_socket_channel` (Flutter) — to be approved.

## 2. Authority and ordering
- PostgreSQL is the source of truth. Each conversation has a monotonically increasing `seq` (allocated in the insert transaction via a per-conversation counter row, `SELECT ... FOR UPDATE` or `UPDATE ... RETURNING`).
- Clients send `clientMsgId` (UUID). Unique `(conversationId, senderId, clientMsgId)` makes sends idempotent — retries never duplicate.
- Order everywhere = `seq`.

## 3. Message lifecycle and states
`SENDING (client only) -> SENT (persisted) -> DELIVERED (recipient device acked) -> READ (recipient viewed)`; plus `HELD` (awaiting moderation review), `REJECTED` (blocked, sender sees reason), `MASKED` (delivered with content masked).
Per-recipient state in `MessageReceipt(messageId, userId, deliveredAt, readAt)`; read is tracked as a per-participant high-water mark `lastReadSeq` to avoid one row per message in hot paths. Unread counter = `conversation.lastSeq - participant.lastReadSeq` (visible messages only).

## 4. Protocol (JSON frames over WSS)
Client -> server: `auth`, `send {conversationId, clientMsgId, type, text|attachmentIds}`, `ack {conversationId, seq}`, `read {conversationId, upToSeq}`, `typing`, `presence {status}`, `ping`.
Server -> client: `authed`, `message {…seq…}`, `message_state {clientMsgId, state, reason?}`, `delivered/read` receipts, `conversation_update`, `presence`, `call_incoming` (see doc 04), `consultation_update`, `pong`, `error`.

### WebSocket authorisation
1. Client calls `POST /api/telemed/ws-ticket` with its normal access token; server returns a single-use ticket (random, 60 s TTL, stored in Redis, bound to userId + deviceId).
2. Client opens `wss://…/realtime` and sends `auth {ticket}` as the **first frame** (never in the URL/query string, so it does not land in proxy logs).
3. Server checks session not revoked, user active, and binds the socket. Every `send/read` re-checks conversation membership. Session revocation publishes on Redis and force-closes sockets.
4. Per-user and per-socket rate limits; max frame size; max sockets per user.

## 5. Sync, history and offline recovery
- `GET /conversations?cursor=` — list with unread counts and last message preview.
- `GET /conversations/:id/messages?beforeSeq=&limit=` — history pagination (newest first).
- `GET /sync?conversationId=&afterSeq=` (or one call for all conversations with `{id: afterSeq}` map) — gap fill after reconnect.
- Client keeps a local store (SQLite or in-memory + secure cache; decision in doc 11), reconnects with exponential backoff + jitter, then requests `afterSeq` per active conversation and re-sends pending `clientMsgId`s.
- Server resends undelivered messages when the socket authenticates.

## 6. Presence
Statuses: `ONLINE`, `OFFLINE`, `BUSY`, `UNAVAILABLE`. Heartbeat refreshes a Redis key with TTL (e.g. 45 s, configurable); expiry = offline. Doctors' consultation availability (doc 06) is a separate, persisted setting and is **not** inferred from socket presence alone. Patients only see doctor presence for doctors they may legitimately contact.

## 7. Attachments
Upload through the existing media module: client requests an upload slot (type/size validated against admin-configurable limits), uploads to MinIO via presigned PUT, then references the file id in `send`. Server checks the object (size, magic bytes, allowed MIME), runs moderation (image OCR hook, doc 07), stores `MessageAttachment`. Downloads are only via short-lived presigned GET URLs minted after a membership check (or admin access check with audit). Bucket stays private.

## 8. Push when offline
If no live socket acknowledges within a short window, enqueue a push (existing FCM sender; no-op until FCM configured). Payload carries only conversation id and a generic title; **message text is not placed in the push** unless the user opts in (privacy).

## 9. Conversation rules
- A conversation exists between one patient and one doctor, created as a **request** (`PENDING`); the doctor accepts or rejects; only `ACTIVE` conversations allow free messaging. Paid consultations (doc 06) can open/activate a conversation automatically. Closed conversations become read-only; reopening rules are admin-configurable.
- Doctors see only conversations where they are a participant.

## 10. Reliability checklist
Idempotent sends, server ack with final `seq`, gap detection on the client (`seq` jump -> sync), at-least-once delivery with client de-dupe, DB transaction per message (message + counters + moderation record), Redis loss tolerated (rebuild presence, replay from DB), graceful shutdown notifying clients to reconnect.
