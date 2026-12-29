/**
 * Backfill for the R10 columns (dev database only).
 *
 *   npx tsx scripts/backfill-prescription-verify.ts          # report only
 *   npx tsx scripts/backfill-prescription-verify.ts --apply  # write
 *
 * Gives every doctor profile a public doctor ID ("PD-D-7K3M9Q") and every non-draft prescription a
 * verification token, so a sheet printed before R10 can still be scanned. Re-runnable: rows that
 * already carry a value are left alone. Take a database backup first (the round-3 rule).
 */
import { loadEnvironment } from '../src/shared/config/load-env.js';

loadEnvironment();

async function main() {
  const apply = process.argv.includes('--apply');
  const { loadConfig, resetConfigCache } = await import('../src/shared/config/config.loader.js');
  const { createLogger } = await import('../src/shared/logger/logger.js');
  const { createPrismaClient, getPrisma, disconnectPrisma } = await import('../src/shared/database/prisma.js');
  const { newDoctorPublicId, newVerifyToken } = await import('../src/modules/telemed/service-care/prescription-verify.js');
  resetConfigCache();
  const config = loadConfig();
  createLogger(config);
  createPrismaClient({ config });
  const prisma = getPrisma();

  const doctors = await prisma.doctorProfile.findMany({ where: { publicId: null }, select: { id: true } });
  const prescriptions = await prisma.telemedPrescription.findMany({
    where: { verifyToken: null, status: { not: 'DRAFT' } },
    select: { id: true },
  });
  console.log(`doctors without a public ID: ${doctors.length}`);
  console.log(`prescriptions without a verify token: ${prescriptions.length}`);
  if (!apply) {
    console.log('report only — re-run with --apply to write');
    await disconnectPrisma();
    return;
  }

  let doctorWrites = 0;
  for (const doctor of doctors) {
    // Retry a unique clash rather than aborting the whole backfill on one unlucky code.
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        await prisma.doctorProfile.update({ where: { id: doctor.id }, data: { publicId: newDoctorPublicId() } });
        doctorWrites++;
        break;
      } catch (err) {
        if (attempt === 2) throw err;
      }
    }
  }
  let tokenWrites = 0;
  for (const prescription of prescriptions) {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        await prisma.telemedPrescription.update({ where: { id: prescription.id }, data: { verifyToken: newVerifyToken() } });
        tokenWrites++;
        break;
      } catch (err) {
        if (attempt === 2) throw err;
      }
    }
  }
  console.log(`wrote ${doctorWrites} doctor public IDs and ${tokenWrites} verify tokens`);
  await disconnectPrisma();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
