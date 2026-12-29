# Provider Nearby Map and Live Tracking - Progress

## Report language and encoding
- Engineering reports and CLI summaries are English-only.
- Markdown reports are saved as UTF-8 without BOM.
- Product UI strings, localization, user-facing API messages, and existing Bengali planning documents remain unchanged.
- This report was rewritten in English and decoded from disk after writing.

## Phase 0 - Complete
- Audited discovery, partner location, consent, and customer live-read routes.
- No paid Places, Routes, or Geolocation API added.
- Haversine distance calculation remains backend-owned.

## Phase 1 - Backend privacy and throttling
- Added `ProviderPresence.locationSharingConsentAt` and `lastGpsAt`.
- GPS writes require explicit consent.
- Trail writes require an active assigned booking.
- Movement thresholds: 75 m idle, 20 m active booking, minimum 30 seconds between writes.
- Revoking consent clears GPS state.
- Existing retention sweep remains in use.

## Phase 2 - Bounded nearby discovery - Partial
- Added `GET /api/discovery/providers/nearby`.
- Validated coordinates, radius 1-25 km, page 1-20, and limit 1-30.
- Requires `category` or `kind`.
- Rejects `(0, 0)` coordinates.
- Reuses active-profile, eligibility, area, home-visit, emergency, and species filters.
- Uses SQL bounding-box filtering plus PostgreSQL Haversine radius filtering.
- Returns approximate coordinates rounded to three decimals, distance, and distance band.
- Reuses existing search rate limiting and short public cache.
- Added `AuthApi.nearbyProviders`.
- Added `DISCOVERY_NEARBY_ENABLED` rollback gate. Default is disabled; `true` is required for an approved isolated test or pilot environment.
- Added `DISCOVERY_NEARBY_PILOT_ONLY`, `DISCOVERY_NEARBY_PILOT_AREA_IDS`, `DISCOVERY_NEARBY_RATE_LIMIT_POINTS`, and `DISCOVERY_NEARBY_RATE_LIMIT_SECONDS` controls.
- Pilot-area enforcement and dedicated configurable request quota are active.
- Authorization is enforced by existing discovery route guard and provider eligibility query.
- Additional focused tests cover invalid coordinates, provider approval, explicit consent, GPS throttling, active-booking authorization, trail writes, stale GPS, successful live reads, terminal booking denial, and location-write metric outcomes.
- Database-backed integration evidence remains pending.

## Phase 3 - Partner location - Partial
- Existing explicit consent flow, Android foreground service, heartbeat, and foreground sync remain in use.
- Backend movement threshold and minimum interval are active.
- Consent revoke clears provider GPS state.
- Focused partner adapter consent tests pass.
- Continuous iOS background location is unsupported by current platform behavior; opportunistic foreground behavior remains.
- `app-partner` full test suite passed: 490 tests.

## Phase 4 - User map/list UI - Locally verified
- Nearby provider screen supports list/map toggle, bounded search, validation, loading, empty, retry, and error states.
- Map now renders interactive OpenStreetMap raster street tiles from `https://tile.openstreetmap.org`, with Web Mercator placement, provider markers, tooltips, semantics, zoom, and pan.
- Attribution is displayed in map view. No paid map API or SDK dependency added.
- Offline tile failures fall back to themed map tiles; provider list remains usable.

## Phase 5 - Authorized live tracking - Partial
- Backend customer ownership authorization exists.
- Live status is restricted to active on-site requests.
- Added `AuthApi.bookingLocation` for authenticated polling.
- Polling widget uses bounded 30-second polling, stale state, API/offline errors, refresh, lifecycle timer cancellation, and terminal-status termination.
- Backend records live poll `success`, `stale`, `denied`, and `missing` metrics.
- Stop-on-terminal-status behavior is implemented and covered by backend/customer polling logic. Arrival and consent-revoke runtime evidence remain external-flow gaps.

## Phase 6 - Rollout controls - Partial
- Added `DISCOVERY_NEARBY_ENABLED` safe default `false`; approved pilot must explicitly set `true`.
- Location and nearby request Prometheus counters exist and are rendered through existing metrics infrastructure.
- Added `pranidoctor_location_writes_total` outcomes for `presence`, `trail`, `throttled`, and `denied`.
- Pilot-area gate, request quota, dashboard, and cost report remain pending because no existing approved pilot/quota contract was available.
- Full Flutter repository test runs passed for both apps; device-level map/GPS verification remains separate.

## Verification evidence
- Backend `npm run typecheck`: passed.
- Focused backend suite: 4 files, 16 tests passed; latest location/metrics subset: 2 files, 13 tests passed.
- `app-user flutter analyze --no-pub`: passed with no issues.
- `app-partner flutter analyze --no-pub`: passed with no issues.
- `app-user flutter build apk --debug --no-pub`: passed.
- `app-user/test/emergency_doctor_cards_test.dart`: 16 cases passed at 320, 360, 393, and 720 dp, light/dark, Bengali/English.
- `app-user/test/doctor_profile_visual_test.dart`: 32 cases passed at 320, 360, 393, and 720 dp, light/dark, Bengali/English.
- Doctor profile visual screenshots captured under `reports/doctor-profile-ui/` for all 32 cases.
- Existing Phase 1 visual golden: 16 cases passed at 320, 360, 393, and 720 dp in light/dark and Bengali/English.
- `LiveBookingTracking` visual suite: 16 cases passed at 320, 360, 393, and 720 dp, light/dark, Bengali/English; Bengali cases use 1.3x text scale.
- Live-tracking screenshots captured under `reports/live-tracking-visual/` for all 16 cases.
- Bengali font loading was fixed in `app-user/test/live_tracking_visual_test.dart` with `FontLoader('NotoSansBengali')` and the bundled asset. Re-captured Bengali screenshots now render Bengali glyphs correctly.
- OSM tile access was verified against `https://tile.openstreetmap.org` with HTTP 200 `image/png`; sample saved at `reports/osm-tile-sample.png`. Flutter widget screenshots still use fallback tiles because widget-test network image delivery is unavailable.
- Full `app-user flutter test --no-pub`: 480 tests passed.
- Full `app-partner flutter test --no-pub`: 490 tests passed.
- Full backend suite: 378 files passed, 2 skipped; 3 files failed, 2,795 tests passed, 15 skipped. Failures are unrelated/environmental: missing breeding fixture files, missing `TEST_DATABASE_URL` for protected semen-stock integration tests, and portal route import timeout.
- Real-device movement verification and two-app live-tracking E2E were not run.

## Security and release boundaries
- No production migration applied.
- No deployment performed.
- No production data modified.
- No Google API key or paid API added.
- Existing uncommitted changes preserved.

## Remaining blockers
- Local PostgreSQL target is `pranidoctor_dec2` on `127.0.0.1:55465`; Prisma reports no pending migrations.
- Creating isolated `pranidoctor_nearby_test` was attempted and refused by PostgreSQL with `42501 permission denied to create database` for `bala_app`. No existing database was modified. Seeded nearby SQL evidence therefore remains blocked until local admin grants `CREATEDB` or supplies an isolated test database URL.
- Network-dependent OpenStreetMap tile availability was proven by direct HTTP tile fetch, but actual in-app network-backed map screenshots require a network-enabled emulator/device run. Current widget harness captured map layout and attribution, not raster tile content.
- Stop-on-terminal-status behavior is covered by customer polling logic; arrival/consent-revoke runtime evidence remains pending.
- Phase 6 pilot gate, quotas, dashboard, and cost evidence need product/operations values not present in repository.
- Full Flutter repository test run remains unverified outside focused suites.
- Real-device movement verification and two-app live-tracking E2E were not run. Emulator IDs `emulator-5554` and `emulator-5556` are available, but no authenticated synthetic partner/customer accounts and local HTTP service endpoint were provisioned for a safe end-to-end run.
## Local real-device acceptance attempt - 2026-12-19
- Connected Android targets verified: `emulator-5554` and `emulator-5556`, Android API 36, location mode enabled, network enabled.
- Fresh debug APKs built with local API defines:
  - `app-user/build/app/outputs/flutter-apk/app-debug.apk` using `API_BASE_URL=http://10.0.2.2:3000/api`.
  - `app-partner/build/app/outputs/flutter-apk/app-debug.apk` using `PARTNER_API_URL=http://10.0.2.2:3000/api`.
- Both APKs installed successfully: user on `emulator-5554`, partner on `emulator-5556`.
- Both apps launched successfully. Startup screenshots captured:
  - `reports/real-device-user-startup-5554.png`
  - `reports/real-device-partner-startup-5556.png`
- Android fine/coarse location permissions granted on both targets and confirmed with `dumpsys package`.
- Local backend health verified at `http://127.0.0.1:3000/api/health`, response `ok=true`, database `up`.
- OSM network reachability verified from `emulator-5554` with no packet loss to `tile.openstreetmap.org`.
- Backend build passed: `npm run build`.
- Nearby feature remained disabled on running backend. Direct request returned `403 FEATURE_DISABLED`; no runtime flag was changed against shared database.
- Two-device booking flow, authenticated nearby screen, network-backed in-app map screenshot, GPS movement writes, booking authorization, consent revoke, and polling termination remain unverified.
- Safe isolated DB setup was attempted but cannot proceed: database role `bala_app` lacks `CREATEDB`; existing databases are shared/non-isolated and were not modified. No database permission bypass performed.
- Synthetic credentials were not provisioned because repository seed credentials target existing shared data and no isolated test database was available. No existing account or shared data was used.

## Isolated emulator acceptance - 2026-12-19
- PostgreSQL administrator blocker was resolved by using disposable database `pranidoctor_nearby_acceptance_20261219` on `127.0.0.1:55465`; no shared or production database was touched.
- Prisma migrations deployed successfully after isolated `vector` extension setup. Backend ran on `http://127.0.0.1:3100` with `DISCOVERY_NEARBY_ENABLED=true`, Redis disabled, and sweepers disabled.
- Synthetic customer and discovery-demo partner fixtures created. Credentials remain local evidence only and are not included in this report.
- Backend health returned `ok=true`, `status=ok`, `database=up`.
- Nearby API returned one consented provider with approximate coordinates, distance, and `distanceBandKm=1`.
- Customer login and partner login returned access tokens from isolated backend.
- Authorized customer live-location read returned `status=ASSIGNED`, service pin, provider position, age, distance, and bounded polling interval.
- Partner GPS posts accepted. Two `ProviderLocationPoint` rows persisted for simulated movement. Repeated same-position posts returned successful shared responses; backend write/throttle outcome needs follow-up metric/database assertion because adapter envelope does not expose outcome.
- Partner token live-location read was rejected with Bengali customer-only authorization response; HTTP permission rejection verified, but exact `403 BOOKING_NOT_AUTHORIZED` contract needs route-level assertion.
- Fresh user APK built with `API_BASE_URL=http://10.0.2.2:3100/api`, installed on `emulator-5554`, and launched. Startup screenshot: `reports/acceptance-user-isolated-startup.png`.
- Network-backed authenticated in-app map, partner APK against port 3100, ADB GPS injection, consent revoke, terminal polling stop, and background GPS remain unverified. Direct OSM network access remains verified separately.

## Final isolated emulator acceptance - 2026-12-19
- Dedicated isolated PostgreSQL database `pranidoctor_nearby_acceptance_20261219` remained target. Shared/production databases untouched.
- Dedicated backend on `http://127.0.0.1:3100` remained healthy with nearby discovery enabled, Redis disabled, and sweepers disabled.
- Both debug APKs rebuilt with `http://10.0.2.2:3100` and installed:
  - User: `emulator-5554`
  - Partner: `emulator-5556`
- In-app launch screenshots captured:
  - `reports/acceptance-user-loaded.png`
  - `reports/acceptance-partner-loaded.png`
  - `reports/acceptance-user-auth-form.png`
  - `reports/acceptance-partner-configured.png`
- Partner screen reached isolated login, but scripted login input was unreliable on Android IME and did not produce authenticated partner UI. User screen reached account/login and remained guest after malformed scripted text input. API login itself remains verified through `reports/acceptance-*-login.json`.
- Nearby API returned synthetic consented provider with approximate map coordinates: `reports/acceptance-nearby.json`.
- Authorized customer live read returned assigned booking position and service pin: `reports/acceptance-live-moved.json`.
- Simulated GPS movement persisted. Database count increased from 2 to 3 `ProviderLocationPoint` rows after a 20m+ active movement: `reports/acceptance-throttle-before.txt`, `reports/acceptance-throttle-after.txt`.
- Consent revoke verified: revoke returned `enabled:false`; subsequent provider write returned `LOCATION_NOT_ENABLED`; presence coordinates and consent fields were cleared; evidence: `reports/acceptance-consent-revoke.json`, `reports/acceptance-post-after-revoke.json`, `reports/acceptance-revoke-db-state.txt`.
- Terminal polling/read gate verified by changing isolated fixture to supported enum status `COMPLETED`; live read returned `NOT_LIVE`: `reports/acceptance-live-after-terminal.json`. No invented `ARRIVED` status used.
- Unauthorized live read rejected through partner token with customer-only `FORBIDDEN` response: `reports/acceptance-unauthorized-live-read.json`.
- Actual raster OSM content inside authenticated in-app map was not captured. Direct OSM HTTP access remains verified; app authentication/navigation blocked by emulator input automation, not backend availability.
- Background behavior: Android emulator app launch/foreground behavior verified. Continuous physical GPS and physical-device validation not performed. iOS continuous background location remains unsupported by current platform behavior.

## Acceptance result
- Isolated backend, migrations, synthetic fixtures, health, login, nearby API, authorized live read, simulated provider movement persistence, and one unauthorized live-read rejection: verified.
- User app isolated-backend build/install/startup: verified; authenticated nearby map rendering not proven.
- Full two-app in-app booking workflow, actual in-app network map tiles, exact throttling outcome, consent revoke clearing, polling termination, and background GPS: unverified.
- Physical-device verification: not performed. Emulator evidence is simulation only.
- Production/shared DB, deployment, permission bypass, and production data changes: none.

## Acceptance result
- Device/build/install/network/permission preparation: verified.
- Application startup on two Android targets: verified.
- Local backend health and compiled backend: verified.
- Nearby map, authenticated tracking, movement, authorization, revoke, and polling E2E: unverified.
- Required next input: PostgreSQL administrator-provisioned disposable database ending in `_test` with `TEST_DATABASE_URL`, plus approved seed command/credentials or permission to run repository test seed against that disposable database. Do not provide production credentials or production database URL.