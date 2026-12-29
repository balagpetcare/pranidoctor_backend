// Apply the presence-log migration to the LOCAL dev database only.
import { readFileSync } from 'node:fs';
import { config as loadDotenv } from 'dotenv';
import { Client } from 'pg';

loadDotenv({ path: '.env', override: false });
const client = new Client({ connectionString: process.env['DATABASE_URL'] });
await client.connect();

const sql = readFileSync('prisma/migrations/20270104090000_presence_log_ranking/migration.sql', 'utf8');
await client.query(sql);
console.log('MIGRATION_APPLIED');

const chk = await client.query(
  `SELECT column_name FROM information_schema.columns
   WHERE table_name = 'ProviderPresence' AND column_name LIKE 'presenceSegment%'`,
);
console.log('SEGMENT_COLUMNS', JSON.stringify(chk.rows));

const tbl = await client.query(
  `SELECT to_regclass('public."ProviderPresenceLog"') AS t`,
);
console.log('LOG_TABLE', JSON.stringify(tbl.rows));

await client.end();
