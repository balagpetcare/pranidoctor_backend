/**
 * Creates an extra ADMIN account (email + password) with an admin profile. Never touches existing users.
 *
 *   npx tsx scripts/create-admin-user.ts <email> <password> [displayName]
 *
 * Use this for e.g. a separate "submitter" account for the deworming verification maker-checker flow.
 */
import bcrypt from 'bcryptjs';

import { loadEnvironment } from '../src/shared/config/load-env.js';
import { BCRYPT_COST, validateEmail, validatePassword } from './bootstrap-super-admin-lib.js';

loadEnvironment();

async function main() {
  const [rawEmail, password, displayName] = process.argv.slice(2);
  if (!rawEmail || !password) {
    console.error('Usage: npx tsx scripts/create-admin-user.ts <email> <password> [displayName]');
    process.exit(1);
  }
  const email = validateEmail(rawEmail);
  validatePassword(password);
  const { loadConfig, resetConfigCache } = await import('../src/shared/config/config.loader.js');
  const { createLogger } = await import('../src/shared/logger/logger.js');
  const { createPrismaClient, getPrisma, disconnectPrisma } = await import('../src/shared/database/prisma.js');
  resetConfigCache();
  const config = loadConfig();
  createLogger(config);
  createPrismaClient({ config });
  const prisma = getPrisma();
  const taken = await prisma.user.findUnique({ where: { email }, select: { id: true } });
  if (taken) {
    console.error(`Email ${email} is already registered. Nothing changed.`);
    process.exit(1);
  }
  const user = await prisma.user.create({
    data: { email, passwordHash: bcrypt.hashSync(password, BCRYPT_COST), role: 'ADMIN', status: 'ACTIVE' },
    select: { id: true, email: true },
  });
  await prisma.adminProfile.create({ data: { userId: user.id, ...(displayName ? { displayName } : {}) } });
  console.log(`OK: ADMIN account created for ${user.email}`);
  await disconnectPrisma();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
