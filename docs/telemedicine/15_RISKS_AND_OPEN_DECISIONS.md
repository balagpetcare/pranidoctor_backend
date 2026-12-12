# 15 — Risks and Open Decisions

## 1. Decisions already made by the owner (2026-12-12)
- Develop and test fully on the owner's PC first; deploy to production afterwards.
- Subdomains of the main domain can be created (DNS access available).
- Payment gateway is EPS; sandbox account exists; credentials to be supplied by the owner (server-side only).
- FCM/Firebase not used yet; to be created if needed. Apple Developer account to be created later; credentials added later.
- Flutter UI/call packages may be added where they speed development.
- Regulatory path for telemedicine through the Prani Doctor apps: the owner reports this is settled and has been applied for; it is not a planning input here.

## 2. Open decisions (need owner answer, proposed default in bold)
| ID | Decision | Default proposal |
|---|---|---|
| D-01 | Which process serves `/api/mobile/*` in production (Next.js legacy vs Express)? Where new routes mount | **Express modules; web proxy files for admin**; confirm production reality |
| D-02 | Realtime transport | **`ws` separate process + Redis pub/sub** |
| D-03 | Branch name and permission to snapshot/commit the dirty backend tree before Phase 1 | **`feat/telemedicine`, patch backup first** |
| D-04 | Telemedicine entity: new `TelemedConsultation` vs extend `ServiceRequest` | **new entity with optional link** |
| D-05 | Who may start a call (either party vs doctor only), allowed in which states | **either party once IN_PROGRESS; doctor-only reminders for scheduled** |
| D-06 | Admin silent monitoring of live calls | **CONFIRMED by owner 2026-12-12: admin may view chat but must not listen to calls** |
| D-07 | Refund destination when gateway refund API is unavailable | **wallet credit or manual bank/MFS via queue; patient chooses if allowed** |
| D-08 | Doctor payout channel and cycle | **RESOLVED 2026-12-12: monthly, via EPS gateway.** Open sub-question: EPS disbursement API availability (see doc 05 §13) |
| D-09 | Antivirus scanning of attachments | **size/MIME/magic-byte checks first; ClamAV container optional** |
| D-10 | Shared Dart package between the two apps | **not in first pass** |
| D-11 | Local message store (drift vs sqflite) | **drift** |
| D-12 | Message retention periods per data class | owner/legal |
| D-13 | Refund-approval thresholds and second approver | owner |

## 3. Top risks
| # | Risk | Impact | Mitigation |
|---|---|---|---|
| R1 | EPS lacks refund API / webhook / delayed settlement | manual refunds/payouts; reconciliation by polling | adapter + capability flags; written EPS answers before Phase 5 go-live |
| R2 | Collecting and holding funds for vets may need licensing/tax handling | legal exposure | legal/accountant review before production (doc 05 §10); avoid "escrow" language |
| R3 | Production API location unclear (Next vs Express) | wrong integration point | resolve D-01 in Phase 1 day 1 |
| R4 | Dirty backend git tree and edited applied migrations | schema drift, bad merges | snapshot, `db:preflight`, branch from a known commit, never edit applied migrations |
| R5 | Bangladesh mobile networks (NAT, packet loss) hurt calls | poor quality | built-in TURN over 443/TLS, adaptive streams, 480p cap, audio-only fallback, benchmark on real networks |
| R6 | Incoming calls do not ring when app killed (no FCM/CallKit yet) | limited background UX | WS foreground ringing first; FCM/Apple setup scheduled; document limitation until done |
| R7 | Moderation false positives block legitimate numbers/emergencies | patient harm, support load | context scoring, HOLD for ambiguous, emergency lexicon, appeal path, measured thresholds |
| R8 | Moderation bypass via images/voice | contact leakage | OCR/STT hooks designed in; later phases |
| R9 | Hot-path load from message moderation | latency | cheap sync checks + async deep scan |
| R10 | Single LiveKit node outage | calls fail | health checks, fast restart, second node later (design already allows) |
| R11 | Admin over-access to private conversations | privacy/legal | reason-gated, time-boxed, audited, least-privilege RBAC, consent text |
| R12 | Float/rounding or double-pay bugs | financial loss | Decimal money, idempotency keys, ledger balance triggers, property tests |
| R13 | Two Flutter apps with different Riverpod majors | duplicated effort | per-app implementation, shared protocol docs |
| R14 | Scope size | delays | phase gates, calling track first |

## 4. Assumptions explicitly NOT made
No server capacity, no EPS capabilities beyond what is evidenced, no legal conclusions, no FCM availability, no production topology.

## 5. Information requested from the owner
EPS: official API/merchant docs, sandbox credentials (server env only), written answers to doc 05 §1 items 1–5, fee/MDR and settlement cycle. Infra: LiveKit VPS provider/region/budget and the root domain name. Business: default fees/commission/policy matrices (all editable later), retention periods. Accounts: Firebase project (free) and Apple Developer account when ready.
