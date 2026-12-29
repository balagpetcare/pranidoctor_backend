/**
 * Rebuild the AI technician coverage index from approved partner coverage (dev database only).
 *
 *   npx tsx scripts/backfill-technician-coverage-index.ts          # report only
 *   npx tsx scripts/backfill-technician-coverage-index.ts --apply  # write
 *
 * `AiTechnicianProfileArea` is the coverage the app saved and an admin approved; `AiTechnicianDivisionServiceArea`
 * is what request matching reads. They were never written together, so every technician approved before this change
 * matches nothing. The rebuild is idempotent: each profile's index rows are deleted and rebuilt from the approved
 * selection, so running it twice leaves the same rows. Take a database backup first.
 */
import { loadEnvironment } from '../src/shared/config/load-env.js';

loadEnvironment();

async function main() {
  const apply = process.argv.includes('--apply');
  const { loadConfig, resetConfigCache } = await import('../src/shared/config/config.loader.js');
  const { createLogger } = await import('../src/shared/logger/logger.js');
  const { createPrismaClient, getPrisma, disconnectPrisma } = await import('../src/shared/database/prisma.js');
  resetConfigCache();
  const config = loadConfig();
  createLogger(config);
  createPrismaClient({ config });
  const prisma = getPrisma();

  const profiles = await prisma.aiTechnicianProfile.findMany({
    select: {
      id: true,
      displayName: true,
      status: true,
      _count: { select: { aiTechnicianProfileAreas: true, divisionCoverageAreas: true } },
    },
    orderBy: { createdAt: 'asc' },
  });

  console.log(`technician profiles: ${profiles.length}`);
  for (const profile of profiles) {
    console.log(
      `  ${profile.id} status=${profile.status} approvedAreas=${profile._count.aiTechnicianProfileAreas} indexedRows=${profile._count.divisionCoverageAreas}`,
    );
  }
  if (!apply) {
    console.log('report only — re-run with --apply to write');
    await disconnectPrisma();
    return;
  }

  const { backfillTechnicianCoverageIndex } = await import('../src/modules/partner-auth/partner-coverage-index.js');
  const result = await backfillTechnicianCoverageIndex(prisma);
  console.log(`rebuilt ${result.rows} index rows across ${result.profiles} profiles`);
  await disconnectPrisma();
}

void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
