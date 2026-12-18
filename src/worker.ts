import { config as loadEnv } from 'dotenv';

loadEnv();

import { createRedisClient, disconnectRedis } from './infra/redis/redis.client.js';
import { initializeQueueConnection, closeAllQueues } from './infra/queue/queue.service.js';
import { loadConfig, type AppConfig } from './shared/config/index.js';
import { isRedisEnabled } from './shared/config/infra.flags.js';
import { createPrismaClient, disconnectPrisma } from './shared/database/prisma.js';
import { createLogger, getLogger } from './shared/logger/logger.js';
import { captureException } from './shared/monitoring/error-tracking.js';
import { bootstrapSentryMonitoring } from './shared/monitoring/sentry-bootstrap.js';

let isShuttingDown = false;

async function bootstrap(): Promise<void> {
  let config: AppConfig;

  try {
    config = loadConfig();
  } catch (error) {
    console.error('Failed to load configuration:', error);
    process.exit(1);
  }

  const logger = createLogger(config);
  await bootstrapSentryMonitoring();
  logger.info({ msg: 'Starting worker', env: config.nodeEnv });

  try {
    createPrismaClient({ config });
    logger.info({ msg: 'Database client initialized' });
  } catch (error) {
    logger.error({ msg: 'Failed to initialize database', error });
    process.exit(1);
  }

  if (!isRedisEnabled(config)) {
    logger.error({
      msg: 'Worker requires Redis — set REDIS_ENABLED=true',
      env: config.nodeEnv,
    });
    process.exit(1);
  }

  try {
    createRedisClient({ config });
    logger.info({ msg: 'Redis client initialized' });
  } catch (error) {
    logger.error({ msg: 'Failed to initialize Redis', error });
    process.exit(1);
  }

  try {
    const { bootstrapAiGovernance } = await import('./modules/ai/governance/ai-governance.service.js');
    await bootstrapAiGovernance(config);
    logger.info({ msg: 'AI governance kill switch initialized (worker)' });
  } catch (error) {
    logger.warn({
      msg: 'AI governance bootstrap failed in worker — LLM paths fail-closed until hydrated',
      error: error instanceof Error ? error.message : String(error),
    });
  }

  try {
    initializeQueueConnection(config);
    logger.info({ msg: 'Queue connection initialized' });
  } catch (error) {
    logger.error({ msg: 'Failed to initialize queue connection', error });
    process.exit(1);
  }

  const { bootstrapInboxPushWorker } = await import('./modules/push/inbox-push.worker.js');
  bootstrapInboxPushWorker();

  try {
    const { bootstrapAiAnalyticsWorkers } = await import(
      './modules/ai/analytics/jobs/ai-analytics-worker.bootstrap.js'
    );
    await bootstrapAiAnalyticsWorkers(config);
  } catch (error) {
    logger.error({ msg: 'Failed to bootstrap AI analytics workers', error });
    process.exit(1);
  }

  try {
    const { bootstrapPortalAggregateWorker } = await import('./modules/portal/aggregate-worker.bootstrap.js');
    await bootstrapPortalAggregateWorker(config);
  } catch (error) {
    logger.error({ msg: 'Failed to bootstrap portal aggregate worker', error });
    process.exit(1);
  }

  try {
    const { bootstrapSupportLockWorker } = await import('./modules/support/support-lock-worker.bootstrap.js');
    await bootstrapSupportLockWorker(config);
  } catch (error) {
    logger.error({ msg: 'Failed to bootstrap support lock worker', error });
    process.exit(1);
  }

  try {
    const { bootstrapKnowledgeEmbeddingWorkers } = await import(
      './modules/ai/knowledge-retrieval/embedding/knowledge-embedding-worker.bootstrap.js'
    );
    await bootstrapKnowledgeEmbeddingWorkers(config);
  } catch (error) {
    logger.error({ msg: 'Failed to bootstrap knowledge embedding workers', error });
    process.exit(1);
  }

  try {
    const { bootstrapMediaVideoWorker } = await import('./modules/media/video/media.worker.bootstrap.js');
    await bootstrapMediaVideoWorker(config);
  } catch (error) {
    logger.error({ msg: 'Failed to start media video worker', error });
    process.exit(1);
  }

  try {
    const { startSweeper } = await import('./modules/service-flow/sweeper.js');
    startSweeper(30_000, (error) => logger.error({ msg: 'Service sweeper failed', error }));
    logger.info({ msg: 'Service sweeper started (unanswered-request refunds, unpaid holds, location trail cleanup)' });
  } catch (error) {
    logger.error({ msg: 'Failed to start service sweeper', error });
  }

  try {
    const { startVaccinationSweeper } = await import('./modules/vaccination/reminder.service.js');
    startVaccinationSweeper(5 * 60_000, (error) => logger.error({ msg: 'Vaccination sweeper failed', error }));
    logger.info({ msg: 'Vaccination reminder sweeper started' });
  } catch (error) {
    logger.error({ msg: 'Failed to start vaccination sweeper', error });
  }

  try {
    const { startDewormSweeper } = await import('./modules/deworming/reminder.service.js');
    startDewormSweeper(5 * 60_000, (error) => logger.error({ msg: 'Deworming sweeper failed', error }));
    logger.info({ msg: 'Deworming reminder sweeper started' });
  } catch (error) {
    logger.error({ msg: 'Failed to start deworming sweeper', error });
  }

  const { startFarmAgeSweeper } = await import('./modules/farm-ops/age-sweeper.js');
  const stopFarmAgeSweeper = startFarmAgeSweeper(undefined, (error) => logger.error({ msg: 'Farm age reconciliation failed', error }));

  logger.info({ msg: 'Worker ready' });

  const shutdown = async (signal: string): Promise<void> => {
    if (isShuttingDown) {
      logger.warn({ msg: 'Shutdown already in progress' });
      return;
    }

    isShuttingDown = true;
    stopFarmAgeSweeper();
    logger.info({ msg: 'Shutting down worker', signal });

    const shutdownTimeout = setTimeout(() => {
      logger.error({ msg: 'Shutdown timeout exceeded, forcing exit' });
      process.exit(1);
    }, 30000);

    try {
      await closeAllQueues();
      logger.info({ msg: 'Queues closed' });
    } catch (error) {
      logger.error({ msg: 'Error closing queues', error });
    }

    try {
      await disconnectRedis();
      logger.info({ msg: 'Redis disconnected' });
    } catch (error) {
      logger.error({ msg: 'Error disconnecting Redis', error });
    }

    try {
      await disconnectPrisma();
      logger.info({ msg: 'Database disconnected' });
    } catch (error) {
      logger.error({ msg: 'Error disconnecting database', error });
    }

    clearTimeout(shutdownTimeout);
    logger.info({ msg: 'Worker shutdown complete' });
    process.exit(0);
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));

  process.on('uncaughtException', (error) => {
    const logger = getLogger();
    logger.fatal({ msg: 'Uncaught exception', error: error.message, stack: error.stack });
    captureException(error, { source: 'uncaughtException' });
    void shutdown('uncaughtException');
  });

  process.on('unhandledRejection', (reason) => {
    const logger = getLogger();
    const error = reason instanceof Error ? reason : new Error(String(reason));
    logger.fatal({ msg: 'Unhandled rejection', reason });
    captureException(error, { source: 'unhandledRejection' });
    void shutdown('unhandledRejection');
  });
}

bootstrap().catch((error) => {
  console.error('Failed to start worker:', error);
  process.exit(1);
});
