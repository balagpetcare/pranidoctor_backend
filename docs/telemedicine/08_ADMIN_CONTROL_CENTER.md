# 08 — Admin Telemedicine Control Center (Module F)

## 1. Placement
New section in the existing admin panel (`pranidoctor-web`, `src/app/admin/(dashboard)/telemedicine/…`), a new navigation group in `src/components/admin-ui/admin-nav-sections.ts`. Follow the Premium UI Design System rules in the repo CLAUDE.md: reuse `components/admin-ui` and `components/ui`, shared design tokens, Larkon-style shell, Bengali-first typography, consult the `premium-ui-engineer` skill before each screen. Backend admin routes live under `/api/admin/telemed/*` with web proxy files per route (existing pattern).

## 2. Screens
| # | Screen | Route (proposed) | Purpose / key data |
|---|---|---|---|
| 1 | Dashboard | `/admin/telemedicine` | live counts: active conversations/calls, pending requests, expiry rate, avg doctor response time, payments today, open disputes, moderation queue size, system health (LiveKit/WS/EPS) |
| 2 | All Conversations | `/conversations` | search/filter; opening a conversation requires a reason (access flow §4) |
| 3 | Active Conversations | `/conversations/active` | live view metadata; message content only through audited access |
| 4 | Pending Requests | `/requests` | conversation/consultation requests awaiting doctor, countdown, manual expire/reassign |
| 5 | Completed Consultations | `/consultations` | outcomes, duration, rating, payment/settlement status |
| 6 | Reported Conversations | `/reports` | user reports, triage, link to evidence |
| 7 | Blocked Messages | `/moderation/blocked` | rejected/masked messages; evidence restricted |
| 8 | Suspicious Activities | `/moderation/suspicious` | repeated contact-sharing, flooding, bypass attempts; ties to existing `contact-violations` |
| 9 | Doctor Availability | `/doctors/availability` | who is available/busy, response-time analytics, forced offline |
| 10 | Call History | `/calls` | call events timeline, durations, quality stats, failures |
| 11 | Payment History | `/payments` | payments, ledger view, EPS references (restricted) |
| 12 | Refund Management | `/refunds` | queue, approve/reject, second approval above threshold |
| 13 | Settlement Management | `/settlements` | eligible earnings, batches, payout records, reconciliation report |
| 14 | Dispute Management | `/disputes` | evidence bundle, decision, effect on ledger |
| 15 | Moderation Rules | `/moderation/rules` | lexicons, thresholds, action ladder, test console, versioning |
| 16 | Admin Audit Logs | `/audit` | all telemed admin actions and conversation accesses (read-only, filterable, exportable) |
Also a **Telemedicine Settings** page (response window 10–15 min, fees/commission, policies, retention, token TTLs, ring timeout) writing to the existing `Setting` store with validation bounds and an audit entry per change.

## 3. Roles and permissions (RBAC)
Roles stay in `UserRole` (`SUPER_ADMIN`, `ADMIN`, `SUPPORT`). Fine-grained permissions (extend `src/shared/security/rbac/permissions.ts`; model of grants to be confirmed in Phase 1):
`telemed.dashboard.view`, `telemed.conversation.list` (metadata only), `telemed.conversation.read` (content), `telemed.attachment.view`, `telemed.moderation.review`, `telemed.moderation.rules.edit`, `telemed.moderation.evidence.view`, `telemed.call.view`, `telemed.call.intervene`, `telemed.payment.view`, `telemed.refund.request/approve`, `telemed.settlement.view/execute`, `telemed.dispute.manage`, `telemed.settings.edit`, `telemed.audit.view`, `telemed.access.grant`.
No default "all staff see everything": a new staff account has **none**; `SUPER_ADMIN` grants per person, optionally with expiry; revocation takes effect immediately (checked per request, not cached in the JWT). Financial data is a separate permission family; support staff never get ledger access by default. Doctors see only their own consultations/conversations/earnings via the doctor app/web, enforced by participant checks.

## 4. Conversation access flow (auditable)
1. Admin with `conversation.read` opens a conversation -> modal requires **reason code + free-text** (+ optional ticket/report/dispute id).
2. Backend creates `AdminConversationAccessLog(adminId, conversationId, reason, scope, startedAt, expiresAt, ip, userAgent)`; grants a time-boxed read session (configurable, e.g. 30 min).
3. Each message page/attachment fetched during the session is logged (counts + ids), exports require extra permission and are logged.
4. Sensitive masking by default: phone/email/payment references masked even for staff unless `moderation.evidence.view`; financial amounts hidden without payment permission.
5. Access can be revoked by a super admin mid-session; users are not notified in real time but the consent text covers review (doc 07 §8). Optional policy: notify the doctor/patient after dispute reviews.

## 5. Audit requirements
Immutable tables: `AdminConversationAccessLog`, `ModerationAuditLog` (rule changes, review decisions, evidence views, overrides), plus a generic admin action log reusing `src/shared/security/audit`. Must be recorded: every conversation review, moderation action, refund approval/rejection, settlement execution, dispute decision, settings change, permission grant/revoke, forced availability change, call intervention. Logs include actor, role, target, before/after (diff), reason, IP, timestamp, request id. Audit rows can only be appended; export is allowed with permission; retention per policy with legal-hold.

## 6. Realtime in admin
Dashboard/pending screens poll with short intervals first; upgrade to a read-only admin WebSocket channel later (same ticket auth).

## 7. Retention controls
Settings page for retention periods per data class, legal-hold toggle per conversation/consultation, and a purge preview/dry-run before any purge job is enabled.
