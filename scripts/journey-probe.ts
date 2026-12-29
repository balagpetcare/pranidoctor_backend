/** Scratch probe: how far the journey script's bootstrap gets. Safe to delete. */
import { loadEnvironment } from '../src/shared/config/load-env.js';

console.log('probe: env loaded');

loadEnvironment();

async function main() {
  console.log('probe: importing config');
  const { loadConfig, resetConfigCache } = await import('../src/shared/config/config.loader.js');
  const { createLogger } = await import('../src/shared/logger/logger.js');
  const { createPrismaClient, getPrisma, disconnectPrisma } = await import(
    '../src/shared/database/prisma.js'
  );
  resetConfigCache();
  console.log('probe: loading config');
  const config = loadConfig();
  createLogger(config);
  console.log('probe: creating client');
  createPrismaClient({ config });
  console.log('probe: querying');
  const count = await getPrisma().user.count();
  console.log(`probe: users ${count}`);
  const { signMobileCustomerToken } = await import('../src/modules/auth/tokens/mobile-jwt.js');
  const token = await signMobileCustomerToken('probe-none');
  console.log(`probe: signed a token of length ${token.length}`);
  await disconnectPrisma();
  console.log('probe: done');
}

void main().catch((error: unknown) => {
  console.error('probe failed', error);
  process.exitCode = 1;
});
