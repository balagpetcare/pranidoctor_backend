# 13 — Testing and Acceptance Criteria

Rule: a feature is reported "implemented" only when its tests ran and passed; failures/gaps are stated plainly. No real payment is made during development.

## 1. Test layers
| Layer | Tooling | Scope |
|---|---|---|
| Unit | vitest | state machines, fee/commission, ledger journal builders (balance property tests), moderation detectors (Bengali/English corpora), token grant builders |
| Integration | vitest + disposable Postgres/Redis (`pranidoctor-test-*` containers) | consultation lifecycle, idempotent payment apply, expiry/refund, webhook handling, authorisation matrices |
| Contract | OpenAPI validation | request/response shapes vs `openapi.json` |
| Realtime | ws client harness | auth ticket, send/ack, reconnect + sync, duplicate send, ordering, rate limits |
| Calls (local) | real phones + local LiveKit | join, reject/cancel/missed, audio-only, video, reconnect (toggle Wi-Fi), quality indicator, end sync |
| Load | `lk load-test`-style, k6 for API/WS | 100 concurrent 1-to-1 calls at 480p; message fan-out; payment verify burst |
| Security | scripted abuse cases | IDOR on conversations/calls/attachments, token tampering, webhook forgery/replay, WS auth bypass, upload attacks, moderation bypass corpus |
| Flutter | `dart analyze`, `flutter test`, goldens, manual device matrix | per app |
| Admin web | `pnpm typecheck`, `pnpm lint`, `pnpm test`, Playwright visual when available | new screens |

## 2. Acceptance criteria by module
**Messaging** — 99.9% of sends in local soak persisted exactly once; no duplicates after forced reconnect; correct `seq` ordering with 2 devices; sent/delivered/read states correct; unread counters match DB; offline user receives backlog on reconnect; attachments only retrievable by participants/authorised admins; rejected messages never reach the recipient.
**Calls** — only participants of a paid, accepted consultation obtain tokens; token for call A cannot join call B; third user cannot join (cap 2); expired token refused; webhook with bad signature rejected, replay ignored; duration equals server timestamps within tolerance; every state transition produces a `VideoCallEvent`; reconnect after 10 s network loss succeeds; audio-only never publishes video; no API secret appears in any app binary/strings scan.
**Payments** — duplicate initiate/verify/webhook produce one capture journal; every journal balances; ledger rows cannot be updated/deleted (trigger test); amount mismatch is flagged; expired instant request produces a refund workflow exactly once; completed consultation produces exactly one earning; reconciliation reports seeded mismatches; commission changes do not alter past snapshots; sandbox-only enforced by config guard.
**Availability/Consultation** — response window read from settings (bounds 10–15 min enforced); accept-vs-expiry race is deterministic; worker outage recovered by sweeper; cancellation/no-show matrix matches configuration.
**Moderation** — corpus of phone/email/handle variants (Bengali digits, spaced, words, symbols, Banglish) detected at target recall; legitimate numeric corpus (weights, doses, fees) false-positive rate below the agreed threshold (measured, threshold set with the owner); ambiguous cases route to HOLD; emergency phrases never blocked without human review; evidence retained and access-logged; action ladder honours configuration.
**Admin** — each of the 16 screens enforces permissions (403 without grant); conversation read without reason is impossible; all listed admin actions create audit rows; revocation takes effect on the next request; masking verified.
**Security/ops** — rate limits trigger; WS ticket single-use; DB role cannot update ledger; backups restore into a clean DB and totals tie; health/metrics visible.

## 3. Definition of done per phase
Code merged on the feature branch, migrations rehearsed on a disposable DB, tests listed above for that phase green, docs updated, Bengali phase report with test output, rollback steps verified, owner sign-off before the next phase.

## 4. Rollback strategy per phase
Additive migrations + feature flags; disable flag first; DB changes undone by forward-fix migration or snapshot restore on non-prod; production changes only after explicit approval.
