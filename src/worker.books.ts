/**
 * Books-only worker: `npm run worker:books`.
 *
 * Prepares uploaded book PDFs (the `books` queue) and nothing else. The full worker (`src/worker.ts`)
 * starts every background job in one process and exits if any of them fails to start, so a problem in
 * an unrelated job (for example AI analytics) used to leave a PDF stuck on PREPARING. This entry point
 * needs only the database, Redis and the queue, and never touches the other workers.
 */
import { config as loadEnv } from 'dotenv';

loadEnv();

import { createRedisClient, disconnectRedis } from './infra/redis/redis.client.js';
import { initializeQueueConnection, closeAllQueues } from './infra/queue/queue.service.js';
import { loadConfig, type AppConfig } from './shared/config/index.js';
import { isRedisEnabled } from './shared/config/infra.flags.js';
import { createPrismaClient, disconnectPrisma } from './shared/database/prisma.js';
import { createLogger } from './shared/logger/logger.js';

export function errorDetail(error: unknown): { message: string; stack?: string } {
  if (error instanceof Error) return { message: error.message, ...(error.stack ? { stack: error.stack } : {}) };
  return { message: String(error) };
}

let isShuttingDown = false;

async function bootstrap(): Promise<void> {
  let config: AppConfig;
  try {
    config = loadConfig();
  } catch (error) {
    console.error('Failed to load configuration:', errorDetail(error));
    process.exit(1);
  }

  const logger = createLogger(config);
  logger.info({ msg: '[books] starting books-only worker', env: config.nodeEnv });

  try {
    createPrismaClient({ config });
  } catch (error) {
    logger.error({ msg: 'Failed to initialize database', error: errorDetail(error) });
    process.exit(1);
  }

  if (!isRedisEnabled(config)) {
    logger.error({ msg: 'The books worker needs Redis: set REDIS_ENABLED=true', env: config.nodeEnv });
    process.exit(1);
  }

  try {
    createRedisClient({ config });
    initializeQueueConnection(config);
  } catch (error) {
    logger.error({ msg: 'Failed to initialize Redis or the queue', error: errorDetail(error) });
    process.exit(1);
  }

  try {
    const { bootstrapBooksWorker } = await import('./modules/books/books.worker.bootstrap.js');
    bootstrapBooksWorker(config);
  } catch (error) {
    logger.error({ msg: 'Failed to start books worker', error: errorDetail(error) });
    process.exit(1);
  }

  logger.info({ msg: '[books] worker ready, waiting for PDFs to prepare' });

  const shutdown = async (signal: string): Promise<void> => {
    if (isShuttingDown) return;
    isShuttingDown = true;
    logger.info({ msg: 'Shutting down books worker', signal });
    const forced = setTimeout(() => process.exit(1), 30_000);
    await closeAllQueues().catch((error) => logger.error({ msg: 'Error closing queues', error: errorDetail(error) }));
    await disconnectRedis().catch((error) => logger.error({ msg: 'Error disconnecting Redis', error: errorDetail(error) }));
    await disconnectPrisma().catch((error) => logger.error({ msg: 'Error disconnecting database', error: errorDetail(error) }));
    clearTimeout(forced);
    process.exit(0);
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('unhandledRejection', (reason) => {
    logger.error({ msg: 'Unhandled rejection in books worker', error: errorDetail(reason) });
  });
}

void bootstrap();
