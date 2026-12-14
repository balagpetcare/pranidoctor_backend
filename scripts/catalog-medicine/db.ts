import { loadEnvironment } from '../../src/shared/config/load-env.js';

/** Same bootstrap the staging importer uses (config → logger → Prisma). */
export async function openDb() {
  loadEnvironment();
  const { loadConfig, resetConfigCache } = await import('../../src/shared/config/config.loader.js');
  const { createLogger } = await import('../../src/shared/logger/logger.js');
  const { createPrismaClient, getPrisma, disconnectPrisma } = await import('../../src/shared/database/prisma.js');
  resetConfigCache();
  const config = loadConfig();
  createLogger(config);
  createPrismaClient({ config });
  return { prisma: getPrisma(), close: disconnectPrisma };
}
