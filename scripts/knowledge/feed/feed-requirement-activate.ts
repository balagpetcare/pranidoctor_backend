/**
 * Creates the requirement-coefficient set from DRAFT_COEFFICIENTS (DRAFT-2026-11-B), validates it and moves it
 * DRAFT -> IN_REVIEW -> ACTIVE (previous ACTIVE set becomes SUPERSEDED). Activation was done on the owner's explicit instruction.
 * Run: npx tsx scripts/knowledge/feed/feed-requirement-activate.ts
 * Idempotent: if a set with the same version label is already ACTIVE, nothing happens.
 */
import { loadEnvironment } from '../../../src/shared/config/load-env.js';

loadEnvironment();

import { DRAFT_COEFFICIENTS } from '../../../src/modules/feed-formulation/core/index.js';
import { createRequirementSet, moveRequirementSet } from '../../../src/modules/feed-formulation/service/feed-store.prisma.js';

async function initPrisma() {
  const { loadConfig, resetConfigCache } = await import('../../../src/shared/config/config.loader.js');
  const { createLogger } = await import('../../../src/shared/logger/logger.js');
  const { createPrismaClient, getPrisma, disconnectPrisma } = await import('../../../src/shared/database/prisma.js');
  resetConfigCache();
  const config = loadConfig();
  createLogger(config);
  createPrismaClient({ config });
  return { prisma: getPrisma(), disconnectPrisma };
}

async function main(): Promise<void> {
  const { prisma, disconnectPrisma } = await initPrisma();
  try {
    await run(prisma);
  } finally {
    await disconnectPrisma();
  }
}

async function run(prisma: Awaited<ReturnType<typeof initPrisma>>['prisma']): Promise<void> {
  const active = await prisma.feedRequirementSet.findFirst({ where: { status: 'ACTIVE' } });
  if (active && (active.coefficients as { version?: string }).version === DRAFT_COEFFICIENTS.version) {
    console.log(`[feed-activate] ${DRAFT_COEFFICIENTS.version} is already ACTIVE (set ${active.id}). Nothing to do.`);
    return;
  }
  const adminId = process.env.FEED_ADMIN_USER_ID
    ?? (await prisma.user.findFirst({ where: { role: { in: ['SUPER_ADMIN', 'ADMIN'] }, status: 'ACTIVE' }, orderBy: { createdAt: 'asc' }, select: { id: true } }))?.id;
  if (!adminId) throw new Error('No active ADMIN/SUPER_ADMIN user found. Set FEED_ADMIN_USER_ID.');

  const created = await createRequirementSet(
    adminId,
    DRAFT_COEFFICIENTS,
    `${DRAFT_COEFFICIENTS.version}: NRC/ICAR-based coefficients; activated by owner instruction on ${new Date().toISOString().slice(0, 10)}`,
  );
  if (!created.ok) throw new Error(`${created.code}: ${created.message}`);
  for (const to of ['IN_REVIEW', 'ACTIVE'] as const) {
    const r = await moveRequirementSet(created.data.id, to, adminId);
    if (!r.ok) throw new Error(`${r.code}: ${r.message}`);
  }
  console.log(`[feed-activate] ${DRAFT_COEFFICIENTS.version} is now ACTIVE (set ${created.data.id}).`);
}

main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
