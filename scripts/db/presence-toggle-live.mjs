// DoD 5 live proof: drive the REAL presence service (setToggle) against the
// local dev DB and show the segment log + ProviderPresence flip.
// Usage: tsx presence-toggle-live.mjs <userId> <on|off>
import { config as loadDotenv } from 'dotenv';
import { Client } from 'pg';

loadDotenv({ path: '.env', override: false });

const userId = process.argv[2];
const mode = process.argv[3];
if (!userId || (mode !== 'on' && mode !== 'off')) {
  console.error('usage: tsx presence-toggle-live.mjs <userId> <on|off>');
  process.exit(2);
}

const { loadConfig } = await import('../../src/shared/config/config.loader.js');
const config = loadConfig();
const { createLogger } = await import('../../src/shared/logger/logger.js');
createLogger(config);
const { createPrismaClient } = await import('../../src/shared/database/prisma.js');
await createPrismaClient({ config });

const { setToggle } = await import('../../src/modules/service-flow/presence.service.js');
const result = await setToggle(userId, mode === 'on');
console.log('SETTOGGLE', JSON.stringify(result, null, 1));

const client = new Client({ connectionString: process.env['DATABASE_URL'] });
await client.connect();
const rows = await client.query(
  `SELECT "providerId", kind, "onlineAt", "offlineAt"
   FROM "ProviderPresenceLog"
   ORDER BY "onlineAt" DESC LIMIT 10`,
);
console.log('SEGMENT_LOG_TAIL', JSON.stringify(rows.rows, null, 1));
const pres = await client.query(
  `SELECT "providerId", kind, "isOnline", "adminOnlineAllowed", "lastSeenAt", "presenceSegmentOpenedAt", "presenceSegmentClosedAt"
   FROM "ProviderPresence" WHERE "providerId" = $1`,
  [result?.data?.providerId ?? ''],
);
console.log('PRESENCE_ROW', JSON.stringify(pres.rows, null, 1));
await client.end();
const { disconnectPrisma } = await import('../../src/shared/database/prisma.js');
await disconnectPrisma();
process.exit(0);
