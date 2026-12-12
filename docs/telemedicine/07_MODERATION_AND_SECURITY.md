# 07 — Moderation and Security (Module E + security evaluation)

## 1. Pipeline (server-side, before delivery)
```mermaid
flowchart LR
  IN[Incoming message / attachment] --> N[Normalise<br/>NFKC, Bengali digits -> ASCII, zero-width strip,<br/>repeat-collapse, leet/homoglyph map, banglish map]
  N --> C[Contact detector<br/>existing contact-guard + extensions]
  N --> X[Abuse detector<br/>profanity, harassment, threat, sexual]
  N --> S[Spam / flood / duplicate]
  C & X & S --> E[Context + emergency check]
  E --> D[Decision engine<br/>rules + user strike history]
  D -->|ALLOW| DEL[Persist + deliver]
  D -->|MASK| M[Persist masked text for recipient, original kept restricted]
  D -->|REJECT| R[Persist as REJECTED, notify sender, not delivered]
  D -->|HOLD| H[Persist HELD -> human review queue]
  D --> W[Warn / restrict user / log]
```
Moderation runs inside the send path with a small latency budget (target tens of milliseconds for text; heavy analysis is async and may retroactively hold/mask).

## 2. Contact-sharing detection
Starting point: existing `contact-guard/detect.ts` (Bengali/English digits, `(at)`/`(dot)`, spelled-out digits in English and Bengali, wa.me/messenger hints, redacted evidence samples). Extensions needed:
- Digit sequences split by words, symbols, emoji or separators ("০১৭ - ১২ ... ৩৪"), mixed Bengali/English digits, `+880`/`880`/`০০৮৮০` prefixes, 11-digit BD mobile patterns with operator prefixes (013–019).
- Platform/handle mentions: "হোয়াটসঅ্যাপ/whatsapp/imo/telegram/messenger/fb.me/t.me/@handle", "inbox me", "আমার নাম্বার", email obfuscations.
- Transliteration lists (Banglish) maintained as **data** (rule table), editable in admin, versioned.
- Context scoring to avoid false positives: legitimate numerics (weight kg, dose ml, age, fee amounts, farm counts, tag numbers) lower the score; sequences that look like phone numbers raise it. Ambiguous (middle score) -> `HOLD` for human review rather than silent block.
- Future inputs share one interface `ModerationInput{kind: TEXT | IMAGE_OCR | AUDIO_TRANSCRIPT}`; existing `contact-guard/ocr.ts` is the first OCR hook; voice transcription (STT) plugs in later without changing the pipeline.

## 3. Profanity and abuse
Lexicons for Bengali (script and Banglish), English, with normalisation to defeat spacing/character-swap/repetition bypasses; severity levels per term; categories: profanity, obscene/sexual, harassment/insult, threat/violence, hate, spam/scam. Lexicons and thresholds live in `ModerationRule` rows (admin-editable, versioned, with test sentences per rule). Spam: rate per user/conversation, duplicate text, link density, repeated rejected attempts. Repeated abuse escalates by strike count.

## 4. Actions (configurable per rule and per severity)
`ALLOW`, `MASK`, `REJECT`, `WARN` (system message to sender), `RESTRICT` (temporary send ban, duration from settings), `HOLD_FOR_REVIEW`, `ESCALATE` (alert to moderators/admins). Action ladder example (configurable): first contact attempt = REJECT + WARN; second = REJECT + RESTRICT short; repeated = ESCALATE and account review. Ties into existing `ContactViolation` strikes (`strikeNo`, review states) so admins see one consistent history.

## 5. Evidence and retention
- Never silently delete: every non-ALLOW decision writes `MessageModeration` (rule ids, scores, matched categories, redacted sample) and the **original text** is kept in a restricted store (column encrypted at rest with an application key, or separate restricted table) visible only to roles with `moderation.evidence.view`; each view writes `ModerationAuditLog`.
- Recipient sees masked/blocked placeholder, never the original.
- Retention windows (messages, moderation evidence, call events, financial records) are configurable, with legal-hold flag preventing purge for disputes/investigations; purge jobs write audit entries.

## 6. Safety and emergencies
- Emergency/safety content (e.g., poisoning, severe bleeding, calving emergency, "মরে যাচ্ছে", requests for urgent help) is detected by a configurable emergency lexicon; such messages are **never rejected for profanity or contact reasons without human review**; stress-language profanity ("hell", expletive in distress) is downgraded; the system may show the sender guidance to call emergency services/doctor via the platform.
- Contact sharing explicitly requested by platform (e.g., official helpline text sent by the system/doctor tools) uses an allow-listed system sender.
- Appeal path: sender can request review of a rejected message; admin override recorded.

## 7. Security evaluation checklist (maps to brief §5)

| Area | Design |
|---|---|
| AuthN/Z | existing session/JWT auth; per-resource membership checks in every telemed route; role + permission checks for admin routes |
| API rate limiting | existing rate-limit middleware + stricter limits on send message, start call, create consultation, ws-ticket, payment initiate, token endpoints |
| WebSocket | single-use ticket, first-frame auth, per-frame validation (zod), size limits, per-user socket cap, force-close on revoke |
| LiveKit tokens | server-only secret, per-call authorisation, 10-min TTL, room cap 2, server-side eject |
| Webhooks | LiveKit signature via SDK; EPS verification via server-to-server verify (and signature if provided); raw-body handling; dedupe by event id; replay window |
| Payment idempotency | doc 05 §5 |
| File uploads | presigned PUT, size/MIME/magic-byte checks, private bucket, antivirus hook (decision D-09), image re-encode optional, filenames never trusted |
| Attachment access | short-lived presigned GET after membership check; admin access audited |
| Moderation bypass | normalisation, Banglish/homoglyph maps, async re-scan, retroactive hold, attachment OCR hook |
| SQL injection | Prisma parameterised queries; no string-built SQL; raw queries only with bound params (lint rule) |
| Audit | immutable audit tables, admin actions, conversation reads, refunds, rule changes |
| Abuse prevention | strikes, restrictions, device/user caps, report-conversation flow |
| Backup/DR | Postgres PITR/dumps (existing `scripts/backup`), MinIO bucket backup, LiveKit is stateless (config in git), RPO/RTO targets recorded in doc 12 |
| Monitoring | health endpoints, Prometheus metrics, alerts on webhook failures, payment verify failures, ws connection drops, call failure rate |
| Privacy | no E2EE (by owner decision, so admin review is possible), but strict RBAC, access logging, masking, retention limits, consent text in app; PII minimised in logs and pushes |
| Secrets | only server-side env/secret manager; none in Flutter or web bundles; rotation procedure documented |

## 8. Conversation privacy statement
Because conversations are not end-to-end encrypted and authorised staff can review them, the apps must tell users clearly (consent screen + terms) that consultations may be reviewed for safety, quality and dispute resolution.
