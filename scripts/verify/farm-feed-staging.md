# Farm and feed staging smoke test

Use a dedicated staging customer and a staging API backed by an isolated test database. Confirm the database target independently before running. A loopback address alone does not establish isolation.

Copy the example JSON to a private fixture and replace the IDs, animal parameters and feed codes with valid staging values. Supply `PD_STAGING_IDENTIFIER` and `PD_STAGING_PASSWORD` through your approved secret mechanism. The script never prints them.

From the backend directory:

```powershell
node scripts/verify/farm-feed-staging.mjs --url https://staging.example.com --confirm-staging --fixture <private-fixture.json>
```

This logs in and checks ownership, analysis, formula preview, daily feeding and inventory. Login creates a session, and legacy library reads can materialize a saved list. Use a dedicated account even for this mode.

Add `--allow-test-writes` to save individual and section rations, confirm an unconfirmed feeding slot, and record a one-kilogram purchase. The purchase is retried with the same idempotency key. Changes persist, including the farm expense. No automatic cleanup is performed.

For registration coverage, also add `--create-fixture`. The private fixture must then include `farm` and `animalRegistration` payloads accepted by the mobile APIs, a positive `knownWeightKg`, and `feedLibrary` with valid `codes`. The library is replaced for the test account. Existing farm and animal IDs are unnecessary in this mode. Provide a valid staging photo URL in the animal registration payload.

Run the local harness tests with `node --test scripts/verify/farm-feed-staging.test.mjs`. These use simulated responses and do not establish live database correctness.
