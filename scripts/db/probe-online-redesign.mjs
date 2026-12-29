// Read-only probe (Step F): what fine-grained online offerings exist in the dev DB,
// and which discovery species codes/group exist for cockatiel.
import { config as loadDotenv } from 'dotenv';
import { Client } from 'pg';

loadDotenv({ path: '.env', override: false });
const client = new Client({ connectionString: process.env['DATABASE_URL'] });
await client.connect();

const rows = await client.query(
  `SELECT id, "providerId", mode, "priceBdt", species, "bookingModes", title, approval, "isActive", "adminHidden"
   FROM "ProviderServiceOffering"
   WHERE kind = 'DOCTOR'
   ORDER BY "priceBdt" ASC NULLS LAST LIMIT 40`,
);
console.log('OFFERINGS', JSON.stringify(rows.rows, null, 1));

const animals = await client.query(
  `SELECT code, "labelBn", "labelEn", "bookingSpecies", "group", "isActive"
   FROM "DoctorDiscoveryAnimal"
   WHERE "isActive" = true AND (code ILIKE '%cockatiel%' OR "labelEn" ILIKE '%cockatiel%' OR "bookingSpecies" ILIKE '%cockatiel%' OR "group" ILIKE '%cockatiel%')
   ORDER BY code`,
);
console.log('COCKATIEL_CATALOG', JSON.stringify(animals.rows, null, 1));

const birdChoices = await client.query(
  `SELECT code, "labelBn", "labelEn", "bookingSpecies", "group" FROM "DoctorDiscoveryAnimal"
   WHERE "isActive" = true AND (code IN ('pet_bird','bird','cockatiel','budgerigar','parrot') OR "bookingSpecies" IN ('pet_bird','bird'))
   ORDER BY code`,
);
console.log('BIRD_CATALOG', JSON.stringify(birdChoices.rows, null, 1));

const net = await client.query(
  `SELECT COUNT(*)::int AS total,
     COUNT(*) FILTER (WHERE "approval" = 'APPROVED' AND "isActive" = true AND "adminHidden" = false) AS live
   FROM "ProviderServiceOffering" WHERE kind = 'DOCTOR'`,
);
console.log('COUNTS', JSON.stringify(net.rows[0]));

await client.end();
