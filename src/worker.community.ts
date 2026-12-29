/**
 * Community-only worker: `tsx src/worker.community.ts`.
 *
 * Optional. The API server already runs the same sweeper; start this process when posting, counters and
 * payment checks should not depend on it (then set COMMUNITY_SWEEPER=off for the API server).
 */
import { config as loadEnv } from 'dotenv';

loadEnv();

import { createRedisClient, disconnectRedis } from './infra/redis/redis.client.js';
import { startCommunitySweeper } from './modules/community/sweeper.js';
import { loadConfig } from './shared/config/index.js';
import { isRedisEnabled } from './shared/config/infra.flags.js';
import { createPrismaClient, disconnectPrisma } from './shared/database/prisma.js';
import { createLogger } from './shared/logger/logger.js';

const config = loadConfig();
const logger = createLogger(config);
createPrismaClient({ config });
if (isRedisEnabled(config)) createRedisClient({ config });
const stop = startCommunitySweeper((name, error) => logger.error({ msg: `[community] ${name} failed`, error: error instanceof Error ? error.message : String(error) }));
// The sweeper's timer does not hold the process open by itself.
const keepAlive = setInterval(() => undefined, 60_000);
logger.info({ msg: '[community] worker ready' });

const shutdown = async (): Promise<void> => {
  stop();
  clearInterval(keepAlive);
  await disconnectRedis().catch(() => undefined);
  await disconnectPrisma().catch(() => undefined);
  process.exit(0);
};
process.on('SIGTERM', () => void shutdown());
process.on('SIGINT', () => void shutdown());
