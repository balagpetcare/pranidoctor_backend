# Phase 2 portal progress
Last updated: 2026-12-15.

## Portal OTP and hydration fix
- [x] Root cause verified: dotenv loads before config, the local backend process is on port 3000, web proxy defaults to port 3000, and a fresh `npm run dev` reports `provider=dev-outbox`, `devOutboxEnabled=true`.
- [x] Added startup provider diagnostics, safe disabled-route hint, console-provider warning, outbox refresh/empty state, and `npm run portal:doctor`.
- [x] Fixed portal language hydration by deferring localStorage selection until `useEffect`.
- [x] Backend full gate: 327 test files passed (2,577 tests; 1 skipped), build/typechecks passed.
- [x] Web gate: 27 test files passed (116 tests), typecheck and Next build passed.
- [ ] Authenticated browser traversal across all four demo organizations remains owner/manual proof; command-only tools cannot create or operate the owner's SUPER_ADMIN browser session.
- Report: `docs/marsai/PORTAL_LOGIN_FIX_2026-12-15.md`.

## Portal UI redesign - English-only Larkon shell
- [x] Added scoped Larkon-style portal sidebar, responsive mobile drawer, topbar organization/role menu, page content shell, and footer.
- [x] Applied the shell/auth styling to every existing portal route, including login, OTP, accept-invite, reset-password, Medicine, Semen, Council, and Authority pages.
- [x] Removed portal language hook, localStorage language logic, Bengali portal strings, and obsolete portal messages.
- [x] Added `npm run check:portal-english` source scan.
- [x] Web typecheck, tests (27 files/116 tests), build, and English-only scan passed.
- [ ] Browser screenshots and console/hydration verification were not available in this command session.
- Report: web `docs/marsai/PORTAL_UI_REDESIGN_2026-12-15.md`.

## Completed in this session
- Reopened the existing backend progress and portal reports.
- Confirmed backend and web repositories are on feat/external-portals-phase2.
- Ran focused portal tests: 9 files, 62 tests passed before the new change.
- Added a 90-day validity-window rejection to grantCovers and a regression test.
- Re-ran the focused grant test: 1 file, 4 tests passed.
- Re-ran backend typecheck and typecheck:legacy-lib: passed.
- No production database was touched and no secrets were printed.

## Checklist status
- [x] 1. P3 dedicated identified-access tests: `council-identified.service.test.ts` has 6 passing tests; grant policy test covers >90 days; focused portal gate passed (10 files, 69 tests). Commit: see backend history.
- [x] 2. P3 enforcement tests: `council-admin.service.test.ts` has 5 passing tests covering SUPPORT/non-admin denial, reason requirement, WARNING, DISMISS, SUSPEND, notification/audit and terminal enforcement. Focused typecheck passed. Commit: `8db58d3`.
- [x] 3. P3 compliance aggregate: `listComplianceAggregate` now uses minimum-5 complementary suppression via `applyMinCell`; privacy tests pass (17 tests across aggregate/security files). Commit: `ca2e3ae`.
- [x] 4. P4 stock correction: transactional audited admin route at `/api/admin/portal/semen/inventory/[id]/correction`, reason required, role denial and missing inventory tests pass (3 tests); backend typecheck and legacy typecheck pass. Commit: `12a82bd`.

- [x] 5. P4 availability/pricing maker-checker: additive pending-change fields and migration, hash guard, different-admin review, rejection reason, audited route and 2 passing service tests. Backend and legacy typechecks pass. Commit: `d06ee20`.

- [x] 6. P4 semen-company ticket workflow: company-scoped create/list/reply service and portal route; org type isolation, audit, and SLA fields reused from SupportTicket. Backend and legacy typechecks pass. Commits: `893d5bd`, `4241c96`, web `5bcfdd2`.

- [ ] 7. P5 coverage report: not completed.
- [ ] 8. P5 DGDA and ADR reporting: not completed.
- [ ] 9. P5 alert dispatch approval workflow: not completed.
- [x] 10. UI completeness pass: Phase 3 portal admin foundation started with the dedicated External Portals group, overview route/page, and native prompt replacements in portal admin surfaces.
- [x] 11. Full final gate and local-only Prisma validation/deploy: backend typecheck, legacy typecheck, full tests, Prisma validate/generate, web typecheck/build, and local migrate deploy passed. No pending migrations. Development portal seed now exists and was run successfully against the local database.
- [x] 12. Final ASCII report: `docs/marsai/PHASE3_2026-12-15_FINAL.md` records the incomplete state and actual gates.

## Phase 3 continuation
- [x] 13. Development portal seed and memory-only mail outbox foundation: seed command, local demo organizations/member/grants, bounded outbox, SUPER_ADMIN-only backend route, and production/staging-off tests added.
- [ ] 14. Portal user lifecycle administration.
- [x] 14a. Portal user listing, member updates, session listing/revocation, organization session revocation, and force-reset orchestration added with organization-scoped lookups, reason validation, session revocation, and audit events. Invitation resend/cancel, login-history UI, and full admin pages remain.
- [x] 14c. Reproduced and fixed runtime route-module failures in portal administration routes. Added dynamic import regression coverage for all portal and portal-admin route.ts modules, plus dev mail outbox 404/403/200 behavior tests. Full backend gates passed after correcting additional broken relative imports and a latent syntax error in the portal user adapter.

## Owner confirmation needed
- Existing progress records suspension semantics as needing confirmation. The safest implementation must preserve least authority and full auditability.
- Previous checklist items 7-12 are still open: P5 coverage, DGDA/ADR, alert approval, UI completeness, final local Prisma gates, and final report.
- Bengali UI copy approval is now explicit in Decision 4; the earlier conflict note is superseded.
- Local database host verification passed without printing credentials. Prisma validate and generate passed. Migration deploy passed against the local host and reported no pending migrations. No development portal seed exists in the current repository, so no seed was run.
- Diagnostic follow-up: commands run in Windows 10/MSYS Git Bash with Node `win32` at `E:/PraniDoctor`; Vitest uses no `DATABASE_URL` override and `vitest.setup.ts` does not load or mutate it. The earlier P1000 was caused by my command substituting `REDACTED` literally for the password rather than loading `.env`. Added `npm run db:check-test-connection`; it loads only backend `.env`, masks credentials, and reported `user=bala_app host=127.0.0.1 port=55465 database=pranidoctor_dec2`, `OK`.
- Root-level npm commands were attempted from E:/PraniDoctor and failed because the monorepo parent has no package.json. The same gates were then run from the backend repository successfully.
- The prior Phase 2 report identifies missing P5 authority coverage, DGDA/ADR linkage, and approved alert dispatch foundations. Implementing those would require additive schema/migration decisions and a verified local database before code can be safely gated.

## Next step
- Continue with item 1 dedicated identified-access tests, then commit each checklist item separately after its focused gate.

## Last commit hashes
- Backend commits made in this session: `64b0351` (90-day grant window guard), `5c7cfb1` (identified-access tests and enforcement reason audit).
- Web current prior commit: `2c78f42`.

## Session stop note
This session could not safely complete checklist items 4-12. They remain open and must not be reported as complete. No production database was touched.
