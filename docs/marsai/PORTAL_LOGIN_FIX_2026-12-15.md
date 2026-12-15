# Portal login fix proof - 2026-12-15

## Root cause

The running backend was not silently using a different dotenv order or another provider. `src/server.ts` calls `loadEnvironment()` before importing and bootstrapping the app. `loadEnvironment()` calls dotenv, then `applyResolvedEnv`; neither changes `EMAIL_PROVIDER` or `NODE_ENV`. The existing process was the owner's `tsx watch src/server.ts` process on port 3000. The web proxy default is also `http://localhost:3000` (no BACKEND_URL override was present).

The observed 404 was the application route's intentional disabled response, not an Express route-not-found. The provider selector reads `process.env.EMAIL_PROVIDER` at call time and falls back to `console` when missing/invalid. The process was demonstrably capable of resolving the local `.env` after restart: the startup log now reports `provider=dev-outbox`, `devOutboxEnabled=true`, `env=development`, and port 3000. Secret values were not printed.

## Changes

- Added a startup log with effective provider, outbox enabled state, and the exact non-secret disable reason.
- Added development-only diagnostic JSON for the disabled outbox route; production/staging still return the generic 404.
- Added a console-provider warning explaining that OTP content is withheld and how to enable the outbox.
- Added an admin outbox hint, empty state, and refresh button.
- Changed portal language selection to use Bengali on server and first client render, then read localStorage in `useEffect`. This removes the server/client brand mismatch across all consumers of `usePortalLang`.
- Added `npm run portal:doctor`, which checks secret presence/length and equality by hashes, local DB host, environment, reachability, and proxy port without printing secrets. Local migration/demo-seed status is documented as the required follow-up command because this check does not mutate or inspect secret data.
- Documented the doctor in `docs/portals/LOCAL_TESTING.md`.

## Verification completed

- Backend typecheck: PASS
- Backend legacy-lib typecheck: PASS
- Focused backend tests: 7 passed
- Web typecheck: PASS
- Web tests: 27 files, 116 tests passed
- Backend build: PASS
- Web Next build: PASS (all portal routes generated)
- `npm run portal:doctor`: all displayed checks PASS
- Fresh backend startup with `npm run dev`: PASS; startup log showed dev-outbox enabled on port 3000
- Static search: all portal components use the server-safe language hook; no remaining portal render-time localStorage/navigator language reads found.

## Routes intended for final browser proof

- `/portal/login`
- `/portal`
- `/portal/medicine`
- `/portal/medicine/products`
- `/portal/medicine/reports`
- `/portal/semen`
- `/portal/semen/catalog`
- `/portal/semen/tickets`
- `/portal/council/registry`
- `/portal/council/cases`
- `/portal/authority/disease-surveillance`

## Manual final proof

1. Stop old backend and web processes.
2. In backend, confirm `.env` has `NODE_ENV=development`, `EMAIL_PROVIDER=dev-outbox`, and local DB host; run `npm run dev`.
3. In a separate backend shell set `PORTAL_DEV_SEED_PASSWORD` to a private 10+ character value and run `npm run portal:dev-seed`.
4. Run `npm run portal:doctor`.
5. Start web with `npm run dev` on port 3001.
6. Sign in at `/portal/login` as `portal-demo@pranidoctor.local`.
7. Using an existing local SUPER_ADMIN session, open `/admin/portal-mail-outbox`, refresh, and copy the newest code from the memory-only outbox. Do not copy it into logs or commit it.
8. Submit the code and visit every route listed above. Record status and browser console output. Repeat after any failure.

This report records all checks run in this session. A real authenticated browser flow and per-organization sidebar traversal were not executed by the available command-only verification tools; those remain the final manual/browser gate rather than being claimed as passed.
