# রেশন সিস্টেম যাচাই প্রতিবেদন

তারিখ: 2026-12-20
স্কোপ: backend ration/feed formulation + app-user readiness

## রায়

- Backend ration core ও compat adapters code/test স্তরে উপস্থিত।
- Database migration state up to date।
- Database-এ ACTIVE requirement set 1টি, published ingredient version 0টি, main price 43টি, PD product 3টি।
- App-এ নতুন `lib/features/ration/` module নেই; ration work এখনও শুরু হয়নি। Existing `feed_management.dart` partial legacy implementation।
- End-to-end live API verification সম্পূর্ণ হয়নি: backend server, authenticated test user, route calls চালানো হয়নি।
- Production/staging readiness PASS নয়। প্রধান blocker: ingredient PUBLISHED count 0; app implementation absent; live route evidence absent।

## কমান্ড প্রমাণ

### Migration / Prisma

- `npx prisma migrate deploy`: pass; `20261224120000_animal_identifiers` applied during verification.
- `npx prisma generate`: pass.
- `npx prisma migrate status`: `Database schema is up to date!`; 190 migrations found.
- Inspected target migrations:
  - `20261114090000_feed_formulation_engine_core/migration.sql`: additive create enums/tables/indexes/foreign key; no existing table alteration.
  - `20261130090000_pd_catalog_products/migration.sql`: additive product and audit tables/indexes; no existing table alteration.
  - `20261211100000_feed_oversight_event/migration.sql`: additive oversight table/indexes; no existing table alteration.

### Backend static/test

- `npx tsc --noEmit`: FAIL, 10 errors; none captured in `src/modules/feed-formulation`.
- Errors are existing/outside ration core:
  - `src/legacy/web/lib/admin-doctors/doctor-admin-service.ts`: 8 errors.
  - `src/modules/auth/compat/doctor-location-sync.adapter.ts`: 1 error.
  - `src/modules/telemed/service-care/service-care.ts`: 1 unused variable error.
- `npx vitest run src/modules/feed-formulation`: PASS; 34 files, 410 tests.

### App static/test

- `flutter pub get`: pass; package updates available.
- `flutter analyze`: FAIL exit 1 because 4 `info` issues in `test/farm_planning_test.dart` (curly braces lint); no ration module exists.
- `flutter test`: PASS; 561 tests passed.
- Required emulator/golden screenshots were not captured. Therefore 320dp, 360dp, 393dp, larger width, light/dark, Bengali 1.3x visual gates remain unverified.

## Database read-only inventory

Read-only PostgreSQL queries returned:

| Item | Count |
|---|---:|
| `FeedRequirementSet` ACTIVE | 1 |
| `FeedRequirementSet` SUPERSEDED | 2 |
| published ingredient versions | 0; no `FeedIngredientVersion` table exists in current schema; current ingredient spec table is `FeedIngredientSpec` |
| `FeedPriceMain` | 43 |
| `PdCatalogProduct` | 3 |

No activation, publication, price update, product update, or other write was performed by verification.

## Backend route / adapter inventory

Mobile route exports found:

- `POST /api/mobile/feed/rations` → `handleRations`
- `POST /api/mobile/feed/analyze` → `handleAnalyzeRation`
- `POST /api/mobile/feed/plan` → `handleSavePlan`
- `GET /api/mobile/feed/plan/:id` → `handleGetPlan`
- `GET /api/mobile/feed/plan/:id/nutrition` → `handleGetPlanNutrition`
- `GET /api/mobile/feed/ingredients` → `handleIngredients`
- `GET,PUT /api/mobile/feed/farm-list` → farm library handlers
- `POST /api/mobile/feed/farm-list/add` → library add handler
- `GET,POST /api/mobile/feed/section-formula` → section formula handlers
- `GET,POST /api/mobile/feed/today` → today handlers
- `GET,POST /api/mobile/feed/mix` → mix handlers
- `GET,POST /api/mobile/feed/shopping` → shopping handlers
- `GET,POST /api/mobile/feed/milk-calves` → milk calf handlers
- `POST /api/mobile/feed/pre-weaning` → pre-weaning handler
- `GET,PUT /api/mobile/feed/store` and ledger routes → farm store handlers
- `GET,POST /api/mobile/animals/:id/weight` → dedicated weight flow

Observed backend behavior from code:

- Missing active requirement set returns `NO_ACTIVE_REQUIREMENT_SET` / HTTP 503.
- Invalid active requirement set returns `REQUIREMENT_SET_INVALID` / HTTP 503 in mobile ration flows.
- Ration input validates with strict Zod schemas.
- Ration save uses active plan history and superseding behavior.
- Concentrate lock is `LOCK_DAYS = 15`.
- Saved ration engine revision is `FEED_ENGINE_REV = 11`.
- Tier margins are sourced from `DEFAULT_RATION_POLICY`; tests assert `ECONOMY: 1.0`, `BALANCED: 1.15`, `HIGH: 1.3`. This differs from `01-final-decisions.md` stated 1.00/1.08/1.16 and needs decision reconciliation.
- `AuthApi.feedRequest` allowlist currently covers only legacy subset:
  - GET: `/feed/farm-list`, `/feed/ingredients`, `/feed/today`, `/feed/section-formula`, `/feed/store`
  - PUT: `/feed/farm-list`, `/feed/store/item`
  - POST: `/feed/analyze`, `/feed/section-formula`, `/feed/today`, `/feed/store/ledger`, `/feed/plan`
- Allowlist lacks `/feed/rations`, `/feed/mix`, `/feed/shopping`, `/feed/milk-calves`, `/feed/pre-weaning`, and plan GET routes needed by planned ration UX.

## Final decisions verification

- LP/simplex core exists: verified in `src/modules/feed-formulation/core/simplex.ts`, `formulate.ts`.
- Active requirement-set gate exists: verified in `feed-formulation.service.ts`.
- Versioned requirement-set workflow exists: `DRAFT → IN_REVIEW → ACTIVE → SUPERSEDED`; admin routes exist.
- 15-day lock exists: `core/ration-lock.ts`.
- Engine revision/review exists: `core/ration-review.ts`.
- Fibre/concentrate safety gate exists: `core/meals.ts` and ration tests.
- Farm library single-source functions/routes exist.
- PD catalogue table/service/routes exist; database has 3 rows.
- Oversight service/routes and migration exist.
- Claims requiring live response, real user authentication, or admin UI action remain unverified.

## App plan steps 0–9

| Step | Result | Evidence |
|---|---|---|
| 0 | PARTIAL / BLOCKED | Backend migration, Prisma generate, ration Vitest pass; TypeScript fails elsewhere; DB has active set and prices but 0 published ingredient versions; no live `POST /feed/rations` evidence. |
| 1 | NOT STARTED | No `lib/features/ration/`; no typed `RationApi`, error map, 503 screen, or ration fixtures found. |
| 2 | PARTIAL LEGACY | `feed_management.dart` calls farm-list, ingredients, store; no new module or complete planned flow. |
| 3 | PARTIAL BACKEND / APP UNVERIFIED | Weight routes and gate exist; app integration into ration wizard absent. |
| 4 | NOT STARTED | No ration wizard/result module; existing legacy screen is not equivalent to planned 9-step flow. |
| 5 | BACKEND PRESENT / APP NOT STARTED | Plan, review, lock, changeover, suspension logic exists in backend; no app presentation/integration. |
| 6 | BACKEND PRESENT / APP NOT STARTED | Milk calf/pre-weaning adapters and core exist; no ration app module. |
| 7 | BACKEND PRESENT / APP LEGACY | Section formula, today, mix/store integration exists; new app flow absent. |
| 8 | BACKEND PRESENT / APP NOT STARTED | Qurbani core/routes exist; no new app implementation or live verification. |
| 9 | NOT COMPLETE | Mix/shopping/backend routes exist, but app allowlist is incomplete; visual/accessibility/E2E gates not run. |

## Safety / policy findings

- No feature code added.
- No branch change, commit, push, deletion, or requirement-set activation performed.
- Existing dirty working tree preserved.
- No ingredient publication, product publication, or price modification performed.
- Verification report is only new file created by this task.

## Required next actions

1. Resolve or separately baseline 10 TypeScript errors.
2. Confirm current ingredient model/status table; publish only through authorized admin workflow after vet approval.
3. Expand app API boundary only with planned ration implementation; do not bypass authentication or server validation.
4. Build `lib/features/ration/` in steps 1–5 after prerequisites pass.
5. Run authenticated staging E2E for all requested routes and record status/body, including expected 503 with no active set.
6. Capture required emulator screenshots and perform Bengali/English, light/dark, width, and text-scale review.
7. Reconcile documented tier margins (1.00/1.08/1.16) against code/test values (1.00/1.15/1.30) before activation.
