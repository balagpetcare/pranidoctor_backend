# Phase 2 portal progress
Last updated: 2026-12-15. P2 clinical reset and status work verified.
Current step: P2, then P3, P4, P5 in order.

## P0 - complete
- Portal security tests cover organization isolation, role denial, grant denial, audit, privacy, and aggregate suppression.
- Production data was not touched.

## P1 - partial
- Existing API-backed Medicine, Semen, Council, and Authority pages and navigation remain available.
- Full Bengali validation, retry UX, and complete workflow forms remain open.

## P2 - partial
- Additive MedicineBrand and VaccineProduct maker-checker fields are in use.
- ClinicalReviewer domain, maker-checker transitions, self-review denial, content hash guard, admin queue, and quality-report moderation are implemented.
- Clinical hash fields are documented in code: names, generic, strength, form, pack size, route and dose guidance, restrictions, storage, registration, label version, pregnancy/lactation policy, withdrawal periods, and related clinical classification fields.
- Catalog brand edits now reset verification centrally when clinical fields change. Non-clinical image-only changes are excluded from the hash.
- Rejection reason is stored and shown in the company product status panel.
- Focused gate: backend typecheck passed; legacy-lib typecheck passed; 2 files and 20 tests passed; web typecheck passed; web build generated 563 pages.
- Remaining: full P2 company edit form and visual screenshot review.

## P3 - partial
- Council case flow, organization and grant scoping, recommendations, admin audit, identified access route, and decision metadata are implemented.
- Identified grants require a matching case reference and are capped at 90 days. The route is protected by the portal `cases.view` step-up guard (10-minute token window).
- WARNING records a warning notification and does not change doctor status. DISMISS closes the case. SUSPEND changes status only through the Admin enforcement service.
- Focused gate: backend typecheck passed; legacy-lib typecheck passed; 2 files and 18 tests passed.
- Remaining: add dedicated identified route tests and confirm temporary versus permanent suspension semantics with the owner before production rollout.
- Owner confirmation needed: confirm final WARNING, DISMISS, temporary suspension, and permanent suspension semantics.

## P4 - partial
- Semen submission and audited stock correction foundations exist. Availability, pricing, tickets, UI, and final tests remain.

## P5 - planned
- Coverage, DGDA/ADR reporting, and admin-approved alert dispatch remain.

## Production migration note
- All validation used the local database only. The new rejection-reason migration is additive and must be reviewed and deployed by the production migration owner. No production database was changed.

## Open items
- Research grant workflow remains deferred.
- Do not commit generated build metadata, secrets, logs, scratch files, or unrelated parent-repository files.

