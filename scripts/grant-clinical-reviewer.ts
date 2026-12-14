/**
 * Bootstrap: give a user a clinical verification role (first FINAL_APPROVER when nobody can grant roles yet).
 *
 *   npx tsx scripts/grant-clinical-reviewer.ts <email> <VET_REVIEWER|FINAL_APPROVER> <vet-licence-no>
 *
 * Re-runnable (re-activates the role). Normal day-to-day role changes are done in the admin
 * "ভেরিফিকেশন সেন্টার" page by a super admin or a final approver.
 */
import { loadEnvironment } from '../src/shared/config/load-env.js';

loadEnvironment();

async function main() {
  const [email, role, licence] = process.argv.slice(2);
  if (!email || (role !== 'VET_REVIEWER' && role !== 'FINAL_APPROVER') || !licence) {
    console.error('Usage: npx tsx scripts/grant-clinical-reviewer.ts <email> <VET_REVIEWER|FINAL_APPROVER> <vet-licence-no>');
    process.exit(1);
  }
  const { loadConfig, resetConfigCache } = await import('../src/shared/config/config.loader.js');
  const { createLogger } = await import('../src/shared/logger/logger.js');
  const { createPrismaClient, getPrisma, disconnectPrisma } = await import('../src/shared/database/prisma.js');
  resetConfigCache();
  const config = loadConfig();
  createLogger(config);
  createPrismaClient({ config });
  const prisma = getPrisma();
  const user = await prisma.user.findUnique({ where: { email: email.trim().toLowerCase() }, select: { id: true } });
  if (!user) {
    console.error(`No user with email ${email}`);
    process.exit(1);
  }
  const row = await prisma.clinicalReviewer.upsert({
    where: { userId_domain_role: { userId: user.id, domain: 'DEWORMING', role } },
    create: { userId: user.id, domain: 'DEWORMING', role, vetLicenseNo: licence },
    update: { isActive: true, vetLicenseNo: licence },
  });
  console.log(`OK: ${email} is now ${role} (id ${row.id})`);
  await disconnectPrisma();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
