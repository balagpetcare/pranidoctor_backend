# 01 — Project Audit (Phase 0)

Status: DRAFT for approval. Read-only audit performed 2026-12-12. No production code, database, container or credential was modified. Items marked **UNVERIFIED** were not confirmed from the repository and must be checked before the phase that depends on them.

## 1. Workspace layout (verified)

| Directory | Role | Stack |
|---|---|---|
| `pranidoctor-backend/` | API + canonical Prisma schema | Node >=20, TypeScript, Express 5, Prisma 7.8, PostgreSQL 16, ioredis, BullMQ, `jose`, `@aws-sdk/client-s3`, zod, vitest |
| `pranidoctor-web/` | Admin panel + doctor web | Next.js 16, React 19, Tailwind v4, shadcn base-nova (Base UI), Larkon-style admin shell |
| `pranidoctor_mobile/` | **Partner app** (vets, AI technicians) | Flutter, Riverpod 3.x, dio, go_router, `livekit_client ^2.3.0` |
| `pranidoctor_user/` | **Patient / farmer app** | Flutter, Riverpod 2.6, dio, `firebase_messaging`, `permission_handler`; no `livekit_client` |
| `packages/design-tokens/` | Shared design tokens | JSON -> CSS/TS/Dart |

Each app is its own git repo. Important correction to the brief: the brief names only `pranidoctor_mobile`, but the **patient side lives in `pranidoctor_user`**. Telemedicine needs work in both Flutter apps.

## 2. Backend architecture (verified)

- `pranidoctor-backend/ARCHITECTURE.md` describes a "BACKEND-FIRST (Prisma)" model: this repo owns `schema.prisma`/migrations; the web repo mirrors the schema for client generation. It also states API production is interim on the Next.js route handlers until an Express cutover. **UNVERIFIED:** which process serves `/api/mobile/*` in production today. Local dev docs (`pranidoctor-web/LOCAL_DEV_PORTS.md`) show backend on :3000 and web on :3001, and mobile `app_config.dart` points `API_BASE_URL` at :3000 locally. Open decision D-01.
- Express modular monolith in `src/modules/*` (auth, doctor, doctors, doctor-queue, payments, push, notifications, contact-guard, media, partner-auth, service-flow, ...). Mobile-facing handlers are exposed via adapters in `src/modules/auth/compat/*.adapter.ts`.
- `src/server.ts` bootstraps config, Prisma, optional Redis (`REDIS_ENABLED`), BullMQ queues, storage, modules. `src/worker.ts` exists as a separate worker entrypoint (`npm run worker`).
- Health/metrics endpoints exist (`/health`, `/ready`, `/live`, `/metrics`), Sentry bootstrap, JSON logging, rate limiting middleware, audit service (`src/shared/security/audit`), RBAC scaffolding (`src/shared/security/rbac/permissions.ts`).
- **No WebSocket/Socket.IO dependency** is installed (`ws`, `socket.io` absent). `jose`, `bullmq` present. `livekit-server-sdk` absent.
- Prisma: 58+ migrations, latest `20261211100000_feed_oversight_event`. `Setting` key/value table (`key`, `valueJson`) exists and is the natural home for admin-editable business rules.
- Roles (`enum UserRole`): `ADMIN, CUSTOMER, DOCTOR, AI_TECHNICIAN, SUPPORT, SUPER_ADMIN, HEALTH_WORKER`. Fine-grained admin permission model: partially present (`rbac/permissions.ts`, co-admin concept for vaccination) — **UNVERIFIED** how far it extends; audit in Phase 1.

## 3. Existing pieces relevant to telemedicine

### 3.1 Calling (partially exists — reuse and harden)
- `src/modules/partner-auth/partner-call.service.ts`: reads `LIVEKIT_URL/KEY/SECRET`, mints a LiveKit access token by hand with `jose` (HS256), room name `sr_<serviceRequestId>`, identity `partner_<userId>`, default TTL 3600 s, grants publish/subscribe/publishData.
- `partner-jobs.service.ts#createJobCall` + route `POST /api/mobile/partner/jobs/:id/call`: only the **partner** can obtain credentials, only when job status is ACCEPTED/IN_PROGRESS. Returns `{url, token, room}`.
- `pranidoctor_mobile/.../partner_call_screen.dart`: joins the room with `livekit_client`, mic/cam toggles. Basic.
- `pranidoctor_user/lib/features/calls/` exists but is **empty**; the patient app cannot join a call.
- `.env.example` already defines `LIVEKIT_URL/KEY/SECRET` with a note about `livekit-server --dev`.
- Gaps vs. brief: no patient token endpoint, no ringing/accept/reject/cancel, no webhook receiver, no call history/events, no duration tracking, no reconnection UX, no incoming-call notification, 1 h token TTL, no room-level participant cap, no server-side room control.

### 3.2 Payments (EPS not integrated)
- No EPS (or any gateway) integration in code. `service-flow.adapter.ts` has `payWith: WALLET | GATEWAY` but a comment states wallet top-up is manual "while no gateway exists".
- `ServicePayment` (status string PENDING|CAPTURED|SETTLED|REFUNDED|FAILED, `idempotencyKey` unique, fee snapshots) is tied to `ServiceRequest` via a required FK — not reusable for consultations without coupling.
- `WalletAccount` / `WalletTransaction`: append-only **single-entry** wallet ledger with unique `idempotencyKey` (reasons REFUND, TOPUP, ADMIN_ADJUST, PAYMENT). Good pattern; not a double-entry ledger.
- `modules/payments/fee-engine`: pure fee calculator (gateway rate + platform rate + minimum charge, inputs injectable; `DEFAULT_FEE_RATES` 5% / 20% / 50 BDT; comments mention bKash). Reusable; EPS rate must be supplied from admin settings.
- Legacy `PaymentRecord`, `BillingRecord` exist for invoices.

### 3.3 Moderation (strong head start)
- `modules/contact-guard/detect.ts`: pure detector with Bengali-digit normalisation, `(at)/(dot)` de-obfuscation, spelled-out digits (English + Bengali), wa.me/messenger hints, redacted samples; test suite shows legitimate numbers (weights, doses, fees, addresses) are allowed. `service.ts`, `http.ts`, `ocr.ts` present.
- `ContactViolation` model: strike counting, review status OPEN|PENDING_REVIEW|CONFIRMED|DISMISSED, reviewer. Admin page `contact-violations` exists.
- Missing: profanity/abuse/threat/spam detection, message-pipeline integration, configurable action ladder.

### 3.4 Push / notifications
- `modules/push/fcm.service.ts`: FCM HTTP v1 sender (service-account JWT via `jose`), **no-op when FCM env is missing**, sends to `UserDevice.pushToken`. `android.priority = HIGH`.
- `modules/notifications` + `Notification`, `NotificationSettings` models.
- `pranidoctor_user` depends on `firebase_core/firebase_messaging` but no `google-services.json` was found in either Android project — FCM is not configured (consistent with the owner's statement).

### 3.5 Doctors, availability, fees
- `DoctorProfile` has `acceptsOnlineConsultation`, `onlineFeeBdt`, `emergencyFeeBdt` (instant), `visitFeeBdt`, `providerStatus`, `acceptsEmergency`.
- `ProviderPresence`, `PartnerScheduleSlot`, `PartnerFreeSlot`, `FreeSlotBooking` exist — **UNVERIFIED** exact semantics; must be audited in Phase 2 to avoid duplicating availability tables. `modules/doctor-queue` exists.
- `TreatmentConsultation` is a clinical-notes record per service request — **not** an equivalent of the proposed consultation entity (name clash handled in doc 09).
- `ServiceDispute` exists (home-service disputes) — evaluate for reuse vs. new `ConsultationDispute`.

### 3.6 Storage
- MinIO/S3 via `@aws-sdk/client-s3`, `modules/media`, `MediaAccessPermission`, `MediaAuditLog`, presigned URLs. Local containers `pranidoctor-postgres`, `pranidoctor-redis`, `pranidoctor-minio` run in Docker. Earlier project notes record that a LAN MinIO host with default credentials must not be used for production.

### 3.7 Admin panel
- `pranidoctor-web/src/app/admin/(dashboard)/` already has sections: `contact-violations`, `service-disputes`, `service-wallet`, `audit`, `settings`, `appointments`, `billing`, `users`, `notifications` and more. Navigation defined in `src/components/admin-ui/admin-nav-sections.ts`. Web proxies mobile API calls with one proxy route per backend route (per earlier project notes).

### 3.8 Infrastructure
- `docker-compose.yml` + `docker-compose.prod.yml` (postgres, redis, minio, api; prod binds API to 127.0.0.1), `deploy/nginx/pranidoctor.conf.example`, `deploy/monitoring` (Prometheus). No LiveKit, TURN or WebSocket proxy config yet.

## 4. Repository hygiene risks (verified)
- Backend working tree is on branch `feat/single-farm-per-type` with ~406 modified/untracked entries, including edits to three already-applied migration files. New telemedicine work must start from a preserved snapshot and a dedicated branch, and `npm run db:preflight` must be understood before any new migration.

## 5. Not verified
Production VPS specification and what actually runs there; whether production mobile traffic goes to Next.js or Express; exact RBAC coverage; typecheck/test status of the backend; EPS merchant contract terms.
