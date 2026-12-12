# 14 — Implementation Roadmap

Effort figures are rough planning ranges for one experienced engineer working with Claude, **to be re-estimated after approval**; they are not commitments. Local-first: all phases are built and tested on the owner's PC; production hosts are created only at the end of Phase 9 (LiveKit infra scripts are written in Phase 6 and rehearsed locally).

| Phase | Scope | Depends on | Rough effort |
|---|---|---|---|
| 0 | Audit + these 15 docs + approval | — | done (this deliverable) |
| 1 | Branch + snapshot of dirty tree, `db:preflight`, telemed schema migrations, settings keys, permission keys, module skeletons, feature flags, `livekit-server-sdk`/`ws` added | 0 + approval | 4–6 days |
| 2 | Doctor availability, consultation request lifecycle (without payment), expiry worker + sweeper, analytics base | 1 | 5–7 days |
| 3 | Conversations + WS gateway + sync + attachments + push hook; patient/doctor chat UI skeletons | 1, 2 | 8–12 days |
| 4 | Moderation pipeline wrapping contact-guard, profanity/abuse/spam, rules, evidence, review queue backend | 3 | 6–9 days |
| 5 | EPS adapter (fake first, then sandbox), payment states, double-entry ledger, refunds, disputes, settlement batches, reconciliation | 2 | 10–14 days (+ EPS answers) |
| 6 | Local LiveKit stack, call API, webhook, state machine, hardened tokens, production deploy bundle (`deploy/livekit`) | 1, 2 | 5–8 days |
| 7 | Flutter: patient calls, doctor call upgrade, incoming UI via WS, then CallKit/FCM when credentials exist | 6 | 8–12 days |
| 8 | Admin Telemedicine Control Center (16 screens + settings) | 3–6 | 12–18 days |
| 9 | Security tests, load tests, DR drill, production setup of LiveKit host, staging dress rehearsal, go-live checklist | all | 7–10 days |

Phases 3, 4, 5, 6 can overlap after Phase 2 if capacity allows; the order above minimises rework. The calling track (Phases 1 -> 2 -> 6 -> 7) is the fastest path to a working demo call (earliest useful milestone: two phones calling through local LiveKit, authorised by a real consultation record, before payments exist).

## Per-phase gates
Each phase lists: dependencies, deliverables, tests, rollback (see doc 13 §3–4); progress reports in Bengali after each phase with real test output.

## Open prerequisites by phase
Phase 1: approval of D-01..D-04 (doc 15). Phase 5: EPS written answers (doc 05 §1) and sandbox credentials supplied server-side. Phase 7 (background calls): Firebase project and Apple Developer account created by the owner. Phase 9: domain/DNS, LiveKit VPS, legal review of settlement model.
