// Clean up the DoD live fixtures in the local dev DB (keep scripts for re-run).
import { Client } from 'pg';
import { config } from 'dotenv';

config({ path: '.env', override: false });
const c = new Client({ connectionString: process.env.DATABASE_URL });
await c.connect();

// 1) Remove the seeded offering fixture.
await c.query(
  `DELETE FROM "ProviderServiceOffering" WHERE id = 'phaseb-live-dod1-cockatiel-300'`,
);

// 2) Restore Dr Bala G's PET track species to the original list.
await c.query(
  `UPDATE "DoctorTrack"
   SET "petSpecies" = ARRAY['cat','dog','bird','other_pet','bird_budgerigar','bird_hill_myna']::text[]
   WHERE "doctorProfileId" = 'cmw59bkuw00032g8obep3w4r6' AND kind = 'PET' AND status = 'ACTIVE'`,
);

// 3) Remove the presence-log rows created during the DoD 5 run.
await c.query(
  `DELETE FROM "ProviderPresenceLog"
   WHERE "providerId" = 'cmw59bkuw00032g8obep3w4r6' AND kind = 'DOCTOR'`,
);

const chk = await c.query(
  `SELECT (SELECT COUNT(*)::int FROM "ProviderServiceOffering" WHERE id='phaseb-live-dod1-cockatiel-300') AS offering,
          (SELECT COUNT(*)::int FROM "ProviderPresenceLog" WHERE "providerId"='cmw59bkuw00032g8obep3w4r6') AS log_rows`,
);
console.log('CLEANUP', JSON.stringify(chk.rows[0]));
await c.end();
