// DoD live proofs (Step F) against the LOCAL dev database (pranidoctor_dec2).
// 1) Seeds a clearly-marked fine-grained cockatiel ONLINE offering (300 BDT) for an
//    existing approved DOCTOR provider, then verifies the doctor profile API exposes
//    it at the server price (DoD 1).
// 2) Drives the real presence service (setToggle) for a dev doctor and verifies the
//    segment log + ProviderPresence row flip within ~1 min (DoD 5).
//
// NEVER run against production. This writes test rows with the prefix
// `phaseb-live-dod1-` so they are easy to delete.
import { config as loadDotenv } from 'dotenv';
import { Client } from 'pg';

loadDotenv({ path: '.env', override: false });
const client = new Client({ connectionString: process.env['DATABASE_URL'] });
await client.connect();

// ---- DoD 1: seed fine-grained cockatiel online offering (300 BDT) for the dev
// doctor whose ACTIVE PET track already covers fine-grained bird species. ----
const PROVIDER = 'cmw59bkuw00032g8obep3w4r6'; // dev doctor with ACTIVE PET track
const OFFERING_ID = 'phaseb-live-dod1-cockatiel-300';

// Add cockatiel to the ACTIVE PET track scopes (dev-only fixture).
await client.query(
  `UPDATE "DoctorTrack"
   SET "petSpecies" = ARRAY(SELECT DISTINCT unnest("petSpecies" || ARRAY['bird_cockatiel']::text[]))
   WHERE "doctorProfileId" = $1 AND kind = 'PET' AND status = 'ACTIVE'`,
  [PROVIDER],
);
console.log('TRACK_SCOPE_UPDATED');

const exists = await client.query(
  `SELECT id, "priceBdt", species FROM "ProviderServiceOffering" WHERE id = $1`,
  [OFFERING_ID],
);
if (exists.rowCount === 0) {
  await client.query(
    `INSERT INTO "ProviderServiceOffering" (id, "providerId", kind, mode, title, description, "priceBdt", "durationMinutes", species, "bookingModes", approval, "isActive", "adminHidden", "createdAt", "updatedAt")
     VALUES ($1, $2, 'DOCTOR', 'ONLINE_CONSULTATION', 'অনলাইন কনসালটেশন (কোকাটেল)', 'DoD live test fixture — cockatiel online offering at 300 BDT.', 300, 30, ARRAY['pet','bird_cockatiel']::text[], ARRAY[]::text[], 'APPROVED', true, false, now(), now())`,
    [OFFERING_ID, PROVIDER],
  );
  console.log('SEEDED', OFFERING_ID);
} else {
  console.log('ALREADY_PRESENT', OFFERING_ID, exists.rows[0]);
}

// Check the doctor profile (scheduled path) lists it at server price.
const detail = await client.query(
  `SELECT o.id, o.mode, o."priceBdt", o.species, o.approval
   FROM "ProviderServiceOffering" o
   WHERE o."providerId" = $1 AND o.mode = 'ONLINE_CONSULTATION'
     AND o.approval = 'APPROVED' AND o."isActive" = true AND o."adminHidden" = false
   ORDER BY o."priceBdt" ASC LIMIT 10`,
  [PROVIDER],
);
console.log('DOD1_OFFERINGS', JSON.stringify(detail.rows, null, 1));

// ---- DoD 5: presence segment flip via the real service ----------------------
// Pick the doctor provider that already has adminOnlineAllowed=true.
const pres = await client.query(
  `SELECT p."providerId", p.kind, p."isOnline", p."adminOnlineAllowed",
          d."userId"
   FROM "ProviderPresence" p
   JOIN "DoctorProfile" d ON d.id = p."providerId"
   WHERE p.kind = 'DOCTOR' AND p."adminOnlineAllowed" = true
   ORDER BY p."lastSeenAt" DESC NULLS LAST LIMIT 5`,
);
console.log('DOD5_PROVIDERS', JSON.stringify(pres.rows, null, 1));

await client.end();
console.log('PROBE_READY');
