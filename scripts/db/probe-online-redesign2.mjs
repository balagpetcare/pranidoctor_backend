// Live probe (Step F): fine-grained online offerings + presence segments in dev DB.
import { config as loadDotenv } from 'dotenv';
import { Client } from 'pg';

loadDotenv({ path: '.env', override: false });
const client = new Client({ connectionString: process.env['DATABASE_URL'] });
await client.connect();

const off = await client.query(
  `SELECT id, "providerId", mode, "priceBdt", species, "bookingModes", approval, "isActive", "adminHidden"
   FROM "ProviderServiceOffering"
   WHERE mode = 'ONLINE_CONSULTATION'
     AND (species::text ILIKE '%cockatiel%' OR species::text ILIKE '%budgerigar%')
   ORDER BY "priceBdt" ASC NULLS LAST LIMIT 25`,
);
console.log('COCKATIEL_ONLINE', JSON.stringify(off.rows, null, 1));

const all = await client.query(
  `SELECT id, "providerId", mode, "priceBdt", species, "bookingModes", approval, "isActive", "adminHidden"
   FROM "ProviderServiceOffering"
   WHERE mode = 'ONLINE_CONSULTATION'
     AND approval = 'APPROVED' AND "isActive" = true AND "adminHidden" = false
   ORDER BY "priceBdt" ASC NULLS LAST LIMIT 40`,
);
console.log('ALL_ONLINE_APPROVED', JSON.stringify(all.rows, null, 1));

const pres = await client.query(
  `SELECT "providerId", kind, "isOnline", "adminOnlineAllowed", "lastSeenAt"
   FROM "ProviderPresence"
   WHERE "adminOnlineAllowed" = true
   ORDER BY "lastSeenAt" DESC NULLS LAST LIMIT 15`,
);
console.log('PRESENCE_ALLOWED', JSON.stringify(pres.rows, null, 1));

let log;
try {
  log = await client.query(
    `SELECT "providerId", kind, "onlineAt", "offlineAt"
     FROM "ProviderPresenceLog"
     ORDER BY "onlineAt" DESC LIMIT 15`,
  );
  console.log('PRESENCE_LOG', JSON.stringify(log.rows, null, 1));
} catch (e) {
  console.log('PRESENCE_LOG_MISSING', e.message);
}

const birds = await client.query(
  `SELECT code, "labelBn", "labelEn", "bookingSpecies", "group"
   FROM "DoctorDiscoveryAnimal"
   WHERE "isActive" = true AND (code ILIKE '%bird_%' OR "bookingSpecies" ILIKE '%bird_%')
   ORDER BY code LIMIT 40`,
);
console.log('BIRD_CATALOG', JSON.stringify(birds.rows, null, 1));

await client.end();
