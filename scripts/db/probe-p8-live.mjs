// Live P8 probe: find a doctor with group-code offerings and any active customer.
import { config as loadDotenv } from 'dotenv';
import { Client } from 'pg';

loadDotenv({ path: '.env', override: false });
const client = new Client({ connectionString: process.env['DATABASE_URL'] });
await client.connect();

const doctors = await client.query(
  `SELECT id, "userId" AS "userId", "displayName" AS "displayName",
     "acceptsOnlineConsultation" AS "acceptsOnlineConsultation", "providerStatus" AS "providerStatus"
   FROM "DoctorProfile" WHERE "providerStatus" = 'ACTIVE' LIMIT 5`,
);
console.log('DOCTORS', JSON.stringify(doctors.rows, null, 1));

const offerings = await client.query(
  `SELECT id, "providerId" AS "providerId", mode, "priceBdt" AS "priceBdt",
     species, "bookingModes" AS "bookingModes", title
   FROM "ProviderServiceOffering"
   WHERE kind = 'DOCTOR' AND approval = 'APPROVED' AND "isActive" = true AND "adminHidden" = false
   ORDER BY title LIMIT 10`,
);
console.log('OFFERINGS', JSON.stringify(offerings.rows, null, 1));

const customers = await client.query(
  `SELECT id, phone FROM "User" WHERE status = 'ACTIVE' AND role = 'CUSTOMER' LIMIT 3`,
);
console.log('CUSTOMERS', JSON.stringify(customers.rows, null, 1));

await client.end();
