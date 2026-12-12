# 06 — Consultation Workflow (Modules C and D)

## 1. Entities and naming
New `Consultation` (name proposed as `TelemedConsultation` in Prisma to avoid confusion with the existing clinical-notes model `TreatmentConsultation`), optionally linked to an existing `ServiceRequest` (nullable). Decision D-05 in doc 15.

## 2. Doctor availability (Module D)
Persisted per doctor (not inferred from socket presence):
- `instantStatus`: `AVAILABLE | BUSY | UNAVAILABLE` (BUSY auto-set while in an active consultation/call).
- `acceptsInstant`, `acceptsScheduled` flags (reuse `DoctorProfile.acceptsOnlineConsultation` / `acceptsEmergency` where they mean the same; extend instead of duplicating).
- Scheduled availability: weekly rules + exceptions + slot duration/buffer, generating bookable slots. Existing `PartnerScheduleSlot`/`ProviderPresence` to be audited in Phase 2 and extended if they fit.
- Auto-away: no app heartbeat for a configurable period -> not listed as instant-available.
- A doctor must be `providerStatus` verified/active to be listed.

## 3. Consultation state machine
```mermaid
stateDiagram-v2
  [*] --> PENDING_PAYMENT
  PENDING_PAYMENT --> PAYMENT_FAILED: verify failed / expired
  PENDING_PAYMENT --> AWAITING_DOCTOR: instant, payment verified
  PENDING_PAYMENT --> SCHEDULED: scheduled, payment verified
  AWAITING_DOCTOR --> IN_PROGRESS: doctor accepts
  AWAITING_DOCTOR --> DOCTOR_DECLINED: doctor rejects
  AWAITING_DOCTOR --> EXPIRED: window elapsed
  DOCTOR_DECLINED --> REFUND_PENDING
  EXPIRED --> REFUND_PENDING
  SCHEDULED --> IN_PROGRESS: start time, both ready
  SCHEDULED --> CANCELLED_BY_PATIENT
  SCHEDULED --> CANCELLED_BY_DOCTOR
  SCHEDULED --> NO_SHOW_PATIENT
  SCHEDULED --> NO_SHOW_DOCTOR
  IN_PROGRESS --> COMPLETED: doctor completes (+ optional patient confirm)
  IN_PROGRESS --> DISPUTED
  COMPLETED --> DISPUTED
  COMPLETED --> SETTLEMENT_ELIGIBLE: dispute window passed
  CANCELLED_BY_DOCTOR --> REFUND_PENDING
  NO_SHOW_DOCTOR --> REFUND_PENDING
  NO_SHOW_PATIENT --> SETTLEMENT_ELIGIBLE: per policy
  REFUND_PENDING --> REFUNDED
  SETTLEMENT_ELIGIBLE --> SETTLED
  DISPUTED --> REFUND_PENDING
  DISPUTED --> SETTLEMENT_ELIGIBLE
```
All transitions are performed by one service function with a guarded conditional update and an append-only `ConsultationEvent`-style audit trail (stored as `ConsultationSession`/event rows).

## 4. Instant consultation timeline
1. Patient browses doctors with `acceptsInstant && instantStatus=AVAILABLE`; fee displayed from the doctor's configured instant fee (snapshot).
2. Payment (doc 05). On verified capture the consultation becomes `AWAITING_DOCTOR`, `respondBy = now + window` where `window` is read from admin settings (bounded 10–15 min) **at creation and stored on the row** (later setting changes don't move existing deadlines).
3. Doctor gets WS event + push (when available); doctor app shows countdown; accept/reject within window.
4. Accept -> conversation activated, doctor `BUSY`, patient may start chat/call (either party can start a call; policy configurable).
5. Expiry -> `EXPIRED` -> `REFUND_PENDING` automatically; patient notified; repeat expiries lower the doctor's instant-availability ranking and are visible in analytics.
6. Completion by doctor (summary note optional) -> state `COMPLETED`; earnings journal posted; dispute window starts.

## 5. Scheduled consultation timeline
Select doctor and slot -> slot reservation (TTL) -> pay -> `SCHEDULED` -> notifications to both -> reminders (configurable offsets) -> at start time call/chat opens (window opens N min early) -> completion -> settlement eligibility. Reschedule allowed by policy (limited times, fee/penalty rules).

## 6. Policies (all configurable; defaults proposed only for discussion)
- **Patient cancellation:** matrix by time-before-start -> refund percent (e.g., full / partial / none). Instant: cancel after doctor accepted = no refund unless dispute.
- **Doctor cancellation:** always full refund; counted against the doctor; repeated cancellations trigger admin review/penalty.
- **No-show:** grace period; doctor no-show -> full refund + strike; patient no-show -> doctor paid (percent configurable); evidence = call events/webhook logs/messages.
- **Technical failure:** if the call fails for platform reasons, patient may request refund/re-consult; evidence from webhook events.
- **Disputes:** raised by patient within window; admin queue with full evidence view (messages, call timeline, payments); outcomes in doc 05 §8.

## 7. Analytics
Doctor response-time: `acceptedAt - requestedAt` per instant request; metrics: median/p90 response time, acceptance rate, expiry rate, cancellation rate, average rating link, calls completed, earnings. Aggregated nightly into a summary table to keep admin queries cheap.

## 8. Notifications matrix
Request received, accepted/declined/expired, payment verified/failed, schedule confirmed/reminder/changed/cancelled, call incoming/missed, refund status, settlement paid, dispute updates. Channels: WebSocket in-app, push (FCM later), in-app notification list (existing `Notification`).

## 9. Edge cases to test
Double tap pay; payment verified after the user left the app; payment verified after consultation already expired (auto refund); doctor accepts at the last second; two patients target the same doctor simultaneously (doctor goes BUSY after the first accept; second request waits or is refused per setting); clock skew (server time only); worker down during expiry (sweeper catches); doctor offline mid-consultation.
