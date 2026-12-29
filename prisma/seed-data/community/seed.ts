/**
 * Optional: the API creates the default home sections by itself the first time they are read.
 * Safe to repeat. Run with: npx tsx prisma/seed-data/community/seed.ts
 */
import { config as loadEnv } from 'dotenv';

loadEnv();

import { db } from '../../../src/modules/community/community.shared.js';
import { ensureSections } from '../../../src/modules/community/home.service.js';
import { loadConfig } from '../../../src/shared/config/index.js';
import { createPrismaClient, disconnectPrisma } from '../../../src/shared/database/prisma.js';
import { createLogger } from '../../../src/shared/logger/logger.js';

const config = loadConfig();
createLogger(config);
createPrismaClient({ config });
await ensureSections();
if ((await db().communityRevenueSetting.count()) === 0) {
  await db().communityRevenueSetting.create({ data: { doctorPercent: 60, platformPercent: 40, reason: 'Initial default' } });
}
console.log('community defaults ready');
await disconnectPrisma();
