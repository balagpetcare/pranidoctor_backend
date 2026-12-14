# 09 — Database Schema (proposal, not applied)

Rules: Prisma schema in `pranidoctor-backend/prisma/schema.prisma` (canonical). New migrations sorted after `20261211100000_feed_oversight_event`. Additive only — no change to existing tables except nullable FK additions where unavoidable (none planned). Follow neighbouring-model conventions (cuid ids, `createdAt/updatedAt`, `Decimal(14,2)` money). **No migration is run during planning.** Before Phase 1: preserve the dirty working tree and run `npm run db:preflight`.

## 1. Existing models reused (not duplicated)
`User`, `DoctorProfile` (fees, flags), `CustomerProfile`, `UserDevice` (push tokens), `Notification`, `Setting` (admin-editable rules), `WalletAccount`/`WalletTransaction` (refund-to-wallet), `ContactViolation` (strike history), media/upload models (attachments), `ServiceDispute` (evaluate), `ProviderPresence`/`PartnerScheduleSlot` (evaluate for availability), audit service.

## 2. Name conflicts
Checked against the current schema: none of the 21 proposed names exist. `TreatmentConsultation` exists with a different meaning, so the proposed `Consultation` is named **`TelemedConsultation`** in Prisma.

## 3. Enums
`ConversationStatus(PENDING, ACTIVE, CLOSED, REJECTED, BLOCKED)`; `ParticipantRole(PATIENT, DOCTOR)`; `MessageType(TEXT, IMAGE, FILE, SYSTEM, CALL_EVENT)`; `MessageState(SENT, HELD, REJECTED, MASKED)`; `ModerationAction(ALLOW, MASK, REJECT, WARN, RESTRICT, HOLD, ESCALATE)`; `ConsultationMode(INSTANT, SCHEDULED)`; `ConsultationStatus(...doc 06 states)`; `CallMode(AUDIO, VIDEO)`; `CallStatus(RINGING, ACCEPTED, ACTIVE, ENDED, REJECTED, CANCELLED, MISSED, FAILED)`; `LedgerAccountType`; `RefundMethod`; `RefundStatus`; `SettlementStatus`; `DisputeStatus`.

## 4. Tables

### Messaging
**Conversation**: id, patientUserId, doctorUserId, status, lastSeq (int), lastMessageAt, requestedAt, respondedAt, closedAt, closedReason, consultationId?, createdAt. Unique(patientUserId, doctorUserId, activeFlag) via partial unique index for one open conversation per pair. Indexes: (patientUserId, lastMessageAt desc), (doctorUserId, lastMessageAt desc), (status, requestedAt).
**ConversationParticipant**: id, conversationId, userId, role, lastReadSeq, lastDeliveredSeq, mutedUntil?, restrictedUntil?, joinedAt, leftAt?. Unique(conversationId, userId).
**Message**: id, conversationId, seq, senderId, clientMsgId, type, state, bodyText (delivered/masked text), createdAt, editedAt?, deletedAt?. Unique(conversationId, seq), Unique(conversationId, senderId, clientMsgId). Index (conversationId, seq desc).
**MessageAttachment**: id, messageId, fileId (media module), mime, sizeBytes, width?, height?, scanStatus, createdAt.
**MessageReceipt** (only if per-message receipts are needed; default uses participant high-water marks): messageId, userId, deliveredAt, readAt.
**MessageModeration**: id, messageId, decision (ModerationAction), categories[], scores (json), ruleIds[], redactedSample, originalTextRef (restricted, encrypted), reviewStatus, reviewedById?, reviewedAt?, createdAt. Index (reviewStatus, createdAt).

### Consultation and availability
**DoctorAvailability** (extends/maps existing presence; final shape decided in Phase 2): doctorUserId (unique), instantStatus, acceptsInstant, acceptsScheduled, lastHeartbeatAt, busyUntil?, updatedAt; plus **DoctorAvailabilityRule/Exception** if existing `PartnerScheduleSlot` is insufficient.
**ConsultationRequest**: id, consultationId, doctorUserId, requestedAt, respondBy, respondedAt?, outcome (ACCEPTED/DECLINED/EXPIRED), responseSeconds. Indexes (doctorUserId, respondBy), (outcome).
**TelemedConsultation**: id, mode, status, patientUserId, doctorUserId, serviceRequestId?, conversationId?, animalId?, feeBdt (snapshot), currency, windowSeconds (snapshot), respondBy?, scheduledStart?, scheduledEnd?, acceptedAt?, startedAt?, completedAt?, cancelledAt?, cancelledBy?, cancelReason?, completionNote?, disputeWindowEndsAt?, createdAt. Indexes on (doctorUserId,status), (patientUserId,status), (status,respondBy), (scheduledStart).
**ConsultationSession**: id, consultationId, kind (CHAT/CALL), startedAt, endedAt, durationSeconds — wall-clock activity record; also holds status-transition events (append-only `ConsultationEvent` rows are an alternative; decided in Phase 1).

### Calls
**VideoCall**: id, consultationId, roomName (unique), mode, status, initiatedByUserId, ringStartedAt, acceptedAt?, activeAt?, endedAt?, endReason?, durationSeconds?, livekitRoomSid?. Indexes (consultationId), (status).
**VideoCallParticipant**: id, callId, userId, role, identity, joinedAt?, leftAt?, lastQuality?, reconnectCount, device info. Unique(callId, userId).
**VideoCallEvent**: id, callId, type, actorUserId?, payload (json, no secrets), externalEventId? (unique, webhook idempotency), occurredAt. Index (callId, occurredAt).

### Payments (append-only where noted)
**ConsultationPayment**: id, consultationId (unique), customerUserId, amountBdt, currency, provider='EPS', merchantTransactionId (unique), gatewayTransactionId?, status, idempotencyKey (unique), commissionRateSnapshot, commissionBdt, gatewayFeeBdt?, doctorShareBdt, capturedAt?, expiresAt?, failureReason?, createdAt.
**PaymentTransaction** *(append-only)*: id, paymentId, kind (INIT, RETURN, VERIFY, WEBHOOK, REFUND_CALL, RECONCILE), requestHash, responseRedacted (json), httpStatus?, externalEventId?, createdAt. Unique(paymentId, kind, externalEventId) where not null.
**PaymentLedgerEntry** *(append-only, trigger-protected)*: id, journalId, accountCode, debitBdt, creditBdt, consultationId?, paymentId?, refundId?, settlementId?, memo, reversesJournalId?, createdAt, createdBy. Constraint: debit XOR credit > 0; deferred trigger: sum(debit)=sum(credit) per journal. Indexes (journalId), (accountCode, createdAt), (paymentId).
**PaymentRefund**: id, paymentId, consultationId, amountBdt, reason, method, status, requestedBy, approvedBy?, secondApprovedBy?, gatewayRefundRef?, walletTxnId?, processedAt?, idempotencyKey unique.
**PlatformCommission**: id, scope (GLOBAL/DOCTOR/MODE), doctorUserId?, mode?, percentage, minimumBdt, effectiveFrom, effectiveTo?, createdBy, createdAt. Rows are never edited; new row supersedes.
**DoctorSettlement**: id, doctorUserId, periodStart, periodEnd, totalBdt, status, payoutMethod, payoutRef?, paidAt?, createdBy, createdAt; **DoctorSettlementItem**: settlementId, consultationId (unique across settlements), amountBdt.
**ConsultationDispute**: id, consultationId, openedBy, reason, status, evidence (json refs), decision?, decidedBy?, decidedAt?, refundId?.

### Admin / moderation audit
**AdminConversationAccessLog** *(append-only)*: id, adminUserId, conversationId, reasonCode, reasonText, ticketRef?, startedAt, expiresAt, revokedAt?, itemsViewed, ip, userAgent.
**ModerationAuditLog** *(append-only)*: id, actorUserId?, action, targetType, targetId, before (json), after (json), reason?, createdAt.
**ModerationRule**: id, kind, pattern/lexiconRef, severity, action, enabled, version, createdBy, createdAt. (Needed in addition to the 21 evaluated entities; flagged for approval.)

## 5. Constraints and safety
- Money: `Decimal(14,2)`, no floats; DB checks `amount > 0`.
- All status transitions in services with conditional updates; invalid states prevented by check constraints where feasible.
- Triggers: block UPDATE/DELETE on append-only tables; journal balance check.
- Idempotency keys unique on payments/refunds/ledger-producing operations; webhook event ids unique.
- Foreign keys use `onDelete: Restrict` for financial rows (never cascade-delete money).
- Retention purge never touches financial tables or rows under legal hold.

## 6. Migration plan
Small ordered migrations: (1) enums + messaging, (2) consultation/availability, (3) calls, (4) payments + triggers, (5) moderation/admin audit, (6) seeds (ledger accounts, default `Setting` keys with safe bounds, default permission keys). Each migration rehearsed on a disposable DB, `db:validate` run, rollback = forward-fix migration or restore snapshot (Prisma has no down migrations); nothing touches production without explicit approval.
