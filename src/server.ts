import { loadEnvironment } from './shared/config/load-env.js';

loadEnvironment();

import { createApp, finalizeApp } from './app.js';
import { createDocsRouter } from './api/docs/docs.routes.js';
import { createAllModules } from './modules/index.js';
// COMMUNITY BEGIN
import { createCommunityAdminRouter, startCommunitySweeper } from './modules/community/index.js';
// COMMUNITY END
import { createDocsAuthMiddleware } from './shared/security/middleware/docs-auth.middleware.js';
import { captureException } from './shared/monitoring/error-tracking.js';
import { alertUncaughtProcessError } from './shared/monitoring/alerting/health-alerts.js';
import { bootstrapSentryMonitoring } from './shared/monitoring/sentry-bootstrap.js';
import { createCompatWebRouter } from './modules/compat-web/index.js';
import { semenStockRouter } from './modules/semen-stock/semen-stock.routes.js';
import { shopRouter } from './modules/shop/shop.routes.js';
import { booksRouter } from './modules/books/books.routes.js';
import { createTelemedRouter } from './modules/telemed/calls/telemed.mount.js';
import { initializeStorage, isStorageEnabled } from './modules/media/storage/index.js';
import { bootstrapMinioStorage } from './legacy/web/lib/storage/minio-bootstrap.js';
import { getStorageEnv } from './legacy/web/lib/storage/storage-env.js';
import { createOnboardingRouter, createPartnerOnboardingRouter } from './modules/onboarding/onboarding.routes.js';
import { shouldMountStubFoundationModules } from './shared/config/foundation-modules.config.js';
import { loadModules, unloadModules } from './shared/module/module-loader.js';
import { moduleRegistry } from './shared/module/module-registry.js';
import { initializeCacheService } from './infra/cache/cache.service.js';
import { createRedisClient, disconnectRedis } from './infra/redis/redis.client.js';
import { initializeQueueConnection, closeAllQueues } from './infra/queue/queue.service.js';
import { loadConfig, type AppConfig } from './shared/config/index.js';
import { getMailProviderStatus } from './modules/partner-auth/partner-mailer.js';
import {
  formatMobileProfileModuleFailure,
  validateMobileProfileModules,
} from './shared/config/mobile-profile-startup.js';
import {
  formatStartupValidation,
  validateStartup,
} from './shared/config/startup-validation.js';
import {
  isRedisEnabled,
  isMediaStorageRequired,
  shouldSkipStartupValidation,
} from './shared/config/infra.flags.js';
import { createPrismaClient, disconnectPrisma } from './shared/database/prisma.js';
import { warnIfProdDevOtpMode } from './legacy/web/lib/mobile-auth/otp-env.js';
import { createLogger, logInfo, logError, logFatal, logWarn } from './shared/logger/logger.js';
import {
  startEscalationMonitoring,
  stopEscalationMonitoring,
} from './shared/monitoring/escalation/index.js';
import {
  bootstrapAiGovernance,
  shutdownAiGovernance,
} from './modules/ai/governance/ai-governance.service.js';
import {
  bootstrapAiPlatform,
  shutdownAiPlatform,
} from './modules/ai/bootstrap/ai-platform.bootstrap.js';

let isShuttingDown = false;

async function bootstrap(): Promise<void> {
  let config: AppConfig;

  try {
    config = loadConfig();
  } catch (error) {
    console.error('Failed to load configuration:', error);
    process.exit(1);
  }

  createLogger(config);
  const mailStatus = getMailProviderStatus();
  logInfo('Portal mail provider', {
    provider: mailStatus.provider,
    devOutboxEnabled: mailStatus.enabled,
    ...(mailStatus.reason ? { reason: mailStatus.reason } : {}),
  });
  await bootstrapSentryMonitoring();
  warnIfProdDevOtpMode();
  logInfo('Starting server', { env: config.nodeEnv, port: config.port });

  try {
    createPrismaClient({ config });
    logInfo('Database client initialized');
  } catch (error) {
    logFatal('Failed to initialize database', error);
    process.exit(1);
  }

  if (isRedisEnabled(config)) {
    try {
      createRedisClient({ config });
      logInfo('Redis client initialized');
    } catch (error) {
      if (config.nodeEnv === 'production') {
        logFatal('Failed to initialize Redis', error);
        process.exit(1);
      }
      logWarn('Redis client initialization failed — continuing without Redis', {
        error: String(error),
      });
    }

    try {
      initializeCacheService(config);
      logInfo('Cache service initialized');
    } catch (error) {
      logWarn('Cache service skipped', { error: String(error) });
    }

    try {
      initializeQueueConnection(config);
      logInfo('Queue connection initialized');
    } catch (error) {
      logWarn('Queue connection skipped', { error: String(error) });
    }
  } else {
    logWarn('Redis disabled (REDIS_ENABLED=false) — cache, OTP, and queues unavailable');
  }

  if (isStorageEnabled(config)) {
    try {
      initializeStorage(config);
      const storageEnv = getStorageEnv();
      const boot = await bootstrapMinioStorage(storageEnv);
      if (boot.ok) {
        delete process.env['STORAGE_RUNTIME_DEGRADED'];
      } else {
        if (isMediaStorageRequired()) {
          logFatal('MinIO bootstrap failed — MEDIA_STORAGE=s3 requires storage', {
            error: boot.error,
          });
          process.exit(1);
        }
        logWarn('MinIO bootstrap failed', { error: boot.error });
      }
      logInfo('Storage initialized', {
        driver: config.storage.driver,
        bucket: config.storage.bucket,
        endpoint: config.storage.endpoint,
        bucketCreated: boot.bucketCreated,
      });
    } catch (error) {
      if (config.nodeEnv === 'production') {
        logFatal('Failed to initialize storage', error);
        process.exit(1);
      }
      logWarn('Storage initialization skipped', { error: String(error) });
    }
  } else if (!config.storage.enabled) {
    logWarn('Storage disabled (STORAGE_ENABLED=false) — file uploads unavailable');
  } else {
    logWarn('Storage disabled or not configured', { driver: config.storage.driver });
  }

  if (!shouldSkipStartupValidation(config)) {
    const validation = await validateStartup(config);
    console.log(formatStartupValidation(validation));
    if (!validation.ok) {
      logFatal('Startup validation failed — required services unavailable');
      process.exit(1);
    }
    for (const warning of validation.warnings) {
      logWarn(warning);
    }
    logInfo('Startup validation passed', { checks: validation.checks.length });
  } else {
    logWarn('Startup validation skipped (SKIP_STARTUP_VALIDATION=true)');
  }

  const mobileModules = await validateMobileProfileModules();
  if (!mobileModules.ok) {
    console.error(formatMobileProfileModuleFailure(mobileModules));
    logFatal('Mobile profile module import failed — refusing to start', {
      error: mobileModules.error,
      details: mobileModules.details,
    });
    process.exit(1);
  }
  logInfo('Mobile profile modules verified', mobileModules.details);

  try {
    await bootstrapAiGovernance(config);
    logInfo('AI governance kill switch initialized');
  } catch (error) {
    logWarn('AI governance bootstrap failed — continuing with safe defaults', {
      error: error instanceof Error ? error.message : String(error),
    });
  }

  try {
    await bootstrapAiPlatform(config);
    logInfo('AI platform initialized');
  } catch (error) {
    if (config.nodeEnv === 'production') {
      logFatal('AI platform bootstrap failed', error);
      process.exit(1);
    }
    logWarn('AI platform bootstrap failed — continuing with degraded AI', {
      error: error instanceof Error ? error.message : String(error),
    });
  }

  try {
    const { seedLegalDocuments } = await import('./modules/legal/legal-document-seed.js');
    await seedLegalDocuments();
    logInfo('Legal document registry seeded');
  } catch (error) {
    logWarn('Legal document seed skipped — run migrations if tables are missing', {
      error: error instanceof Error ? error.message : String(error),
    });
  }

  const app = createApp(config);
  app.use('/api/semen-stock', semenStockRouter);
  app.use('/api/mobile/shop', shopRouter);
  app.use('/api/mobile/books', booksRouter);

  app.use('/api/docs', createDocsAuthMiddleware(), createDocsRouter());

  const telemedRouter = createTelemedRouter();
  if (telemedRouter) {
    app.use('/api/telemed', telemedRouter);
  }

  try {
    const compatRouter = await createCompatWebRouter();
    app.use('/api', compatRouter);
    logInfo('Compat web API mounted', {
      routes: 'legacy /api/*',
      stackLayers: compatRouter.stack.length,
    });
  } catch (error) {
    logFatal('Failed to mount compat web API', error);
    process.exit(1);
  }

  try {
    app.use('/api/mobile/onboarding', createOnboardingRouter());
    app.use('/api/mobile/partner/onboarding', createPartnerOnboardingRouter());

    const modules = createAllModules();
    await loadModules(app, modules, { apiPrefix: '/api' });
    app.use('/api/mobile/haat', moduleRegistry.getRouter('haat')!);
    // COMMUNITY BEGIN
    app.use('/api/mobile/community', moduleRegistry.getRouter('community')!);
    app.use('/api/admin/community', createCommunityAdminRouter());
    // COMMUNITY END
    // FREE ZONE LIVE BEGIN
    const { startLiveSweeper } = await import('./modules/free-zone/live/live.service.js');
    startLiveSweeper();
    // FREE ZONE LIVE END
    logInfo('Haat mobile alias mounted', { path: '/api/mobile/haat' });
    logInfo('API modules mounted', {
      count: modules.length,
      stubModulesMounted: shouldMountStubFoundationModules(),
    });
  } catch (error) {
    logFatal('Failed to load modules', error);
    process.exit(1);
  }

  finalizeApp(app);

  const server = app.listen(config.port, () => {
    logInfo('Server started', {
      port: config.port,
      env: config.nodeEnv,
      version: config.appVersion,
      node: process.version,
    });
    startEscalationMonitoring();
    // Refunds for unanswered paid requests must not depend on a separate worker process being up.
    // Every sweep step is a conditional update, so running here and in the worker together is safe.
    if (process.env['SERVICE_SWEEPER'] !== 'off') {
      void import('./modules/service-flow/sweeper.js').then((m) =>
        m.startSweeper(30_000, (e) => logInfo('service sweeper failed', { error: e instanceof Error ? e.message : String(e) })),
      );
    }
    // Vaccination reminders are claimed with a conditional update, so server + worker can both run this.
    if (process.env['VACCINATION_SWEEPER'] !== 'off') {
      void import('./modules/vaccination/reminder.service.js').then((m) =>
        m.startVaccinationSweeper(5 * 60_000, (e) => logInfo('vaccination sweeper failed', { error: e instanceof Error ? e.message : String(e) })),
      );
    }
    // Deworming reminders use the same conditional-claim pattern.
    if (process.env['DEWORMING_SWEEPER'] !== 'off') {
      void import('./modules/deworming/reminder.service.js').then((m) =>
        m.startDewormSweeper(5 * 60_000, (e) => logInfo('deworming sweeper failed', { error: e instanceof Error ? e.message : String(e) })),
      );
    }
    // Technician alerts are de-duplicated on (user, event, subject), so every process may run this sweep.
    if (process.env['TECHNICIAN_ALERT_SWEEPER'] !== 'off') {
      void import('./modules/service-flow/technician-alerts.service.js').then((m) =>
        m.startTechnicianAlertsSweeper(15 * 60_000, (e) => logInfo('technician alert sweeper failed', { error: e instanceof Error ? e.message : String(e) })),
      );
    }
    // COMMUNITY BEGIN
    // Scheduled posts, counters and course payments; every step is a conditional update.
    if (process.env['COMMUNITY_SWEEPER'] !== 'off') {
      startCommunitySweeper((name, e) => logInfo('community sweeper failed', { job: name, error: e instanceof Error ? e.message : String(e) }));
    }
    // COMMUNITY END
    // Partner bills and notices are unique per partner and period, so every process may run this sweep.
    if (process.env['PARTNER_PACKAGE_SWEEPER'] !== 'off') {
      void import('./modules/partner-packages/partner-package.billing.js').then((m) =>
        m.startPartnerPackageSweeper(15 * 60_000, (e) => logInfo('partner package sweeper failed', { error: e instanceof Error ? e.message : String(e) })),
      );
    }
  });

  server.keepAliveTimeout = 65000;
  server.headersTimeout = 66000;

  const shutdown = async (signal: string): Promise<void> => {
    if (isShuttingDown) {
      logInfo('Shutdown already in progress');
      return;
    }

    isShuttingDown = true;
    logInfo('Shutting down', { signal });
    stopEscalationMonitoring();

    try {
      await shutdownAiPlatform();
      await shutdownAiGovernance();
      logInfo('AI platform shutdown complete');
    } catch (error) {
      logWarn('AI platform shutdown error', {
        error: error instanceof Error ? error.message : String(error),
      });
    }

    const shutdownTimeout = setTimeout(() => {
      logError('Shutdown timeout exceeded, forcing exit');
      process.exit(1);
    }, 30000);

    try {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => {
          if (err) reject(err);
          else resolve();
        });
      });
      logInfo('HTTP server closed');
    } catch (error) {
      logError('Error closing HTTP server', error);
    }

    try {
      await closeAllQueues();
      logInfo('Queues closed');
    } catch (error) {
      logError('Error closing queues', error);
    }

    try {
      await disconnectRedis();
      logInfo('Redis disconnected');
    } catch (error) {
      logError('Error disconnecting Redis', error);
    }

    try {
      await unloadModules();
      logInfo('Modules unloaded');
    } catch (error) {
      logError('Error unloading modules', error);
    }

    try {
      await disconnectPrisma();
      logInfo('Database disconnected');
    } catch (error) {
      logError('Error disconnecting database', error);
    }

    clearTimeout(shutdownTimeout);
    logInfo('Graceful shutdown complete');
    process.exit(0);
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));

  process.on('uncaughtException', (error) => {
    logFatal('Uncaught exception', error);
    alertUncaughtProcessError('uncaughtException', error.message);
    captureException(error, { source: 'uncaughtException' });
    void shutdown('uncaughtException');
  });

  process.on('unhandledRejection', (reason) => {
    const error = reason instanceof Error ? reason : new Error(String(reason));
    logFatal('Unhandled rejection', error, {
      reason: reason instanceof Error ? undefined : String(reason),
    });
    alertUncaughtProcessError('unhandledRejection', error.message);
    captureException(error, { source: 'unhandledRejection' });
    void shutdown('unhandledRejection');
  });
}

bootstrap().catch((error) => {
  console.error('Failed to start server:', error);
  process.exit(1);
});
