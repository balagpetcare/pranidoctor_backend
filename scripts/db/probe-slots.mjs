// Live P8 probe: check schedule slots for the group-code offering doctors.
import { config as loadDotenv } from 'dotenv';
import { Client } from 'pg';

loadDotenv({ path: '.env', override: false });
const client = new Client({ connectionString: process.env['DATABASE_URL'] });
await client.connect();

const rows = await client.query(
  `SELECT s."userId", s.weekday, s."startMinute", s."endMinute",
     d.id AS "doctorId", d."displayName"
   FROM "PartnerScheduleSlot" s
   JOIN "DoctorProfile" d ON d."userId" = s."userId"
   WHERE d."providerStatus" = 'ACTIVE'
   LIMIT 20`,
);
console.log('SLOTS', JSON.stringify(rows.rows, null, 1));
await client.end();
