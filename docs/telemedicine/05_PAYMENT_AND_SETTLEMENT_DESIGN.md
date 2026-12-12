# 05 — Payment and Settlement Design (Module C)

## 1. Gateway: EPS — what is and is not known

Owner statement: current gateway is **EPS (Easy Payment System, eps.com.bd)**; the owner has a **sandbox** account. No EPS code exists in the repo yet.

Public evidence found (third-party SDKs, **not** official docs; official merchant documentation must be obtained from EPS):
- Flow: get token -> initialise payment -> customer redirected to EPS hosted page -> EPS redirects back to success/fail/cancel URLs -> merchant verifies by `merchantTransactionId`.
- Request signing with an HMAC (SHA-512) using a merchant hash key; credentials are merchant id, store id, username, password, hash key.
- Sandbox API base reported as `sandboxpgapi.eps.com.bd`, live as `pgapi.eps.com.bd`.
- EPS markets gross settlement / disbursement products for salary and stipend payments, but that is a separate product — **not** evidence of marketplace split payouts.

NOT established (must be confirmed in writing with EPS before production; do not assume):
1. Server-to-server webhook/IPN with signature (public SDKs show redirect + verify-API only).
2. Refund API (automatic gateway refund) vs. manual refund through the merchant portal.
3. Delayed/escrow-style settlement, split settlement, sub-merchant/marketplace payouts.
4. Settlement cycle (T+N), settlement report/API for reconciliation, chargeback/dispute process, fees (MDR), minimums.
5. Whether collecting funds on behalf of independent veterinarians is permitted under EPS terms and Bangladeshi payment regulation (see §9).

Design consequence: the integration is built behind a `PaymentGatewayAdapter` interface (`initialize`, `verify`, `refund?`, `fetchSettlementReport?`). Optional capabilities are feature-flagged by what EPS actually confirms. A `FakeGatewayAdapter` backs all development and tests; **no real transaction is made during development** — sandbox only, and only after the owner supplies sandbox credentials via server-side env.

## 2. Terminology: no "escrow" claims
The internal ledger tracks **funds held for an unfinished consultation** as an accounting liability. This is a bookkeeping control, **not** legal escrow or a regulated trust account. The UI, terms of service and admin docs must not use the word "escrow" unless counsel confirms a compliant structure. Money physically sits in the platform's EPS-settled bank account until the platform pays the doctor.

## 3. Entities (detail in doc 09)
`ConsultationPayment` (one per consultation), `PaymentTransaction` (each gateway attempt/event, raw payload hash), `PaymentLedgerEntry` (double-entry lines grouped by `journalId`), `PaymentRefund`, `DoctorSettlement` (+ items), `PlatformCommission` (versioned commission rules). Existing `WalletTransaction` is reused only as a customer-credit instrument for refund-to-wallet, with a mirrored journal.

## 4. Double-entry ledger
Accounts (seeded, immutable codes):
| Code | Type | Meaning |
|---|---|---|
| `GATEWAY_CLEARING` | asset | amounts EPS has collected but not yet settled to our bank |
| `BANK` | asset | platform bank/MFS balance (recorded at settlement reconciliation) |
| `CONSULT_HOLD` | liability | customer money held for consultations not yet completed |
| `DOCTOR_PAYABLE:<doctorId>` | liability | earned, not yet paid out |
| `CUSTOMER_REFUND_PAYABLE` | liability | approved refunds not yet returned |
| `CUSTOMER_WALLET` | liability | wallet credits (existing wallet) |
| `PLATFORM_REVENUE` | income | commission |
| `GATEWAY_FEE_EXPENSE` | expense | EPS fees (when charged to platform) |

Journals (each balances to zero; amounts in integer **poisha**/Decimal(14,2) never floats):
- Payment captured (verified): Dr `GATEWAY_CLEARING` gross / Cr `CONSULT_HOLD` gross.
- Consultation completed: Dr `CONSULT_HOLD` gross / Cr `DOCTOR_PAYABLE` doctorShare, Cr `PLATFORM_REVENUE` commission, (Cr `GATEWAY_FEE_EXPENSE` contra or Dr expense per fee policy — see below).
- Refund approved: Dr `CONSULT_HOLD` (or reverse of earned lines if already completed) / Cr `CUSTOMER_REFUND_PAYABLE`; refund executed: Dr `CUSTOMER_REFUND_PAYABLE` / Cr `GATEWAY_CLEARING` (gateway refund) or Cr `CUSTOMER_WALLET` (wallet credit).
- Doctor payout: Dr `DOCTOR_PAYABLE` / Cr `BANK`.
- Settlement reconciliation: Dr `BANK` / Cr `GATEWAY_CLEARING` (net of gateway fee, with fee expense line).

Fee policy: the existing `fee-engine` deducts gateway fee + platform fee **from the provider's share** with a minimum charge. That is retained as the default policy; it is data (admin-editable), and the gateway rate for EPS must be supplied by the owner (the current default text references bKash and 5%).

Immutability: `PaymentLedgerEntry` and `PaymentTransaction` are append-only. Enforced by (a) no update/delete code paths, (b) a PostgreSQL trigger raising on UPDATE/DELETE, (c) corrections are new reversing journals referencing the original (`reversesJournalId`). A deferred constraint/trigger asserts each journal sums to zero.

## 5. Idempotency and duplicate prevention
- Client payment initiation carries `Idempotency-Key`; unique `(consultationId, purpose)` and `ConsultationPayment.idempotencyKey` unique.
- EPS `merchantTransactionId` is generated by us (unique) and stored before redirect.
- Verification is idempotent: `verify(merchantTransactionId)` result is applied inside a transaction guarded by `SELECT … FOR UPDATE` on the payment row and a state check; replays are no-ops. Capture journal unique on `(consultationPaymentId, kind='CAPTURE')`.
- Settlement to doctor unique on `(consultationId)` for `kind='EARNING'`; a consultation can become payable only once.
- Webhook (if EPS provides one) and the return-URL handler and the reconciliation job all call the same `applyVerifiedPayment()`.

## 6. Payment states
`CREATED -> INITIATED -> PENDING -> CAPTURED | FAILED | EXPIRED | CANCELLED`; after capture: `HELD -> EARNED -> SETTLED` or `REFUND_PENDING -> REFUNDED | PARTIALLY_REFUNDED`; `REVERSED`/`DISPUTED` for gateway chargebacks. The return redirect is **never** trusted; only server-side `verify` moves a payment to CAPTURED. Amount, currency and merchant transaction id from the verify response must equal what we stored, else the payment is flagged for review.

## 7. Lifecycles

### 7.1 Instant consultation
```mermaid
sequenceDiagram
  participant P as Patient app
  participant API
  participant EPS
  participant D as Doctor app
  participant W as Worker
  P->>API: create instant consultation (doctorId)
  API-->>P: fee (from DoctorProfile.emergencyFeeBdt or online fee, snapshot) + merchantTxnId
  P->>EPS: pay (hosted page)
  EPS-->>P: redirect success
  P->>API: payment return
  API->>EPS: verify (server side)
  API->>API: ledger: CAPTURE journal, consultation -> AWAITING_DOCTOR
  API->>W: schedule expiry job (window from settings, 10-15 min)
  API-->>D: ws + push: consultation request
  alt doctor accepts in window
    D->>API: accept -> IN_PROGRESS (chat/call allowed)
    API->>API: on completion -> EARN journal -> payable
  else window elapses
    W->>API: expire -> EXPIRED + refund workflow
  end
```
Race handling: accept vs. expiry decided by a single conditional update (`WHERE status='AWAITING_DOCTOR' AND expiresAt > now()`); whoever commits first wins.

### 7.2 Scheduled consultation
Patient picks doctor + slot -> slot **soft-reserved** (short TTL) -> pay -> verify -> booking `CONFIRMED`, slot consumed, both notified, reminders queued -> consultation at time -> completion confirmation -> earn journal. Cancellations/no-shows follow doc 06 policy matrix.

## 8. Refunds, disputes, settlement
- Refund triggers: instant request expired, doctor cancels/no-show, platform fault, upheld dispute, partial refund by admin. Methods (`PaymentRefund.method`): `GATEWAY_REFUND` (only if EPS confirms API or manual portal process), `WALLET_CREDIT` (existing wallet, idempotent), `MANUAL_BANK` (recorded by finance with reference). Default until EPS confirms a refund API: create a `REFUND_PENDING` item in the admin Refund Management queue; refunds above a configurable threshold need a second approver; every step audited.
- Disputes: `ConsultationDispute` opened by patient/doctor/admin with reason and evidence; while open, the consultation's earnings are **frozen** (not eligible for payout). Outcomes: dismissed, partial refund, full refund, doctor penalty. Decision references ledger reversals.
- Settlement eligibility: consultation `COMPLETED`, no open dispute, dispute window passed (configurable), payment `CAPTURED` and (if EPS settlement report available) matched with an EPS settlement. `DoctorSettlement` batches earnings per doctor/period; payout executed by finance (bank/MFS) outside EPS unless EPS confirms a disbursement API; record payout reference and journal. Minimum payout threshold, payout schedule and holdback are settings.
- Commission: `PlatformCommission` rows (scope: global / doctor / service type, percent, minimum, effective-from/to, createdBy). The commission applied is **snapshotted** into the consultation payment at capture time so later rule changes never alter history.

## 9. Reconciliation
Nightly job (`telemed-reconcile`): (1) every payment in INITIATED/PENDING older than N minutes is re-verified with EPS (covers dropped redirects and missing webhooks); (2) if EPS provides a settlement/transaction report or API, import it and match by `merchantTransactionId`/amount, producing a reconciliation report: matched, missing-at-EPS, missing-internally, amount mismatch; (3) ledger integrity check (all journals balance, totals tie to payment sums). Mismatches create admin alerts, never auto-corrections.

## 10. Compliance — verify before production (not assumed)
- Whether the platform may collect fees on behalf of vets and pay them later under Bangladesh Bank payment-service rules, EPS merchant terms, and applicable VAT/withholding rules for payouts to vets. Requires legal/accountant confirmation.
- Refund timelines and consumer-protection obligations; receipt/invoice requirements; data retention for financial records.
- Platform terms must describe cancellation, refund and dispute rules shown to users before payment.

## 11. Security
Credentials (EPS username/password/hash key/store/merchant ids) only in server env/secret store; HMAC signing server-side; return URLs and callbacks validated and rate-limited; no card or wallet credentials ever touch our servers (hosted EPS page); payment initiation requires authenticated CUSTOMER and a valid consultation; all gateway payloads stored with secrets redacted; admin financial screens require dedicated permissions (doc 08).

## 12. Configurable values (Admin Panel, never hard-coded)
Instant response window (10–15 min bounds), consultation fees per doctor/type, platform commission, gateway fee rate, minimum charge, refund approval thresholds, dispute window, payout threshold/schedule, cancellation policy matrix, slot reservation TTL.

## 13. Owner decision update (2026-12-12): monthly doctor payouts through EPS

- Doctors are paid **once a month**, in a batch, through the **EPS gateway** (owner's stated requirement). Per-consultation instant payouts are not used.
- Earnings accrue per completed consultation (`DOCTOR_PAYABLE`). At month end, `buildMonthlyPayoutPlan` (module `telemed/settlement/monthly-payout.ts`) selects eligible earnings: completed in the period, no open dispute, dispute window over, not already paid. Doctors below the configured minimum are carried forward, not lost.
- Each payout runs through `PaymentGatewayAdapter.disburse` with an idempotency key, and the `DOCTOR_PAYABLE -> BANK` journal is posted only after the gateway confirms.
- **Unverified:** whether EPS offers a disbursement/payout API for merchants. The adapter declares `disbursement: false` until EPS confirms it in writing. If EPS cannot disburse, the monthly batch is produced as a bank-transfer file for finance, and the owner must decide the fallback (see doc 15).
