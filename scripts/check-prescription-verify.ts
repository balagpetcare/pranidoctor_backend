/**
 * Self-check for R10 against the dev database.
 *
 *   npx tsx scripts/check-prescription-verify.ts
 *
 * Proves, on real rows, that a scanned QR token and the printed serial resolve to the same sheet, that
 * the doctor's public ID is present and is not the internal id, that the full record opens only for a
 * participant or an administrator, and that the QR payload round-trips. Exits non-zero on a failure.
 *
 * It reads only — nothing is written — so it is safe to run against the dev database at any time.
 */
import { loadEnvironment } from '../src/shared/config/load-env.js';

loadEnvironment();

async function main() {
  const { loadConfig, resetConfigCache } = await import('../src/shared/config/config.loader.js');
  const { createLogger } = await import('../src/shared/logger/logger.js');
  const { createPrismaClient, getPrisma, disconnectPrisma } = await import('../src/shared/database/prisma.js');
  const { ServiceCareService } = await import('../src/modules/telemed/service-care/service-care.js');
  const { parseQrPayload, qrPayloadFor } = await import('../src/modules/telemed/service-care/prescription-verify.js');
  resetConfigCache();
  const config = loadConfig();
  createLogger(config);
  createPrismaClient({ config });
  const prisma = getPrisma();

  const failures: string[] = [];
  const check = (ok: boolean, label: string, detail = '') => {
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${detail ? ` — ${detail}` : ''}`);
    if (!ok) failures.push(label);
  };

  // `verify` never touches the consultation lookup or the chat service, so empty stand-ins are honest.
  const care = new ServiceCareService({ get: async () => null } as never, {} as never);

  const row = await prisma.telemedPrescription.findFirst({
    where: { status: 'SUBMITTED', verifyToken: { not: null } },
    orderBy: { submittedAt: 'desc' },
    select: { id: true, serial: true, verifyToken: true, version: true, doctorUserId: true, patientUserId: true },
  });
  if (!row?.serial || !row.verifyToken) {
    console.error('no submitted prescription with a serial and a token in this database');
    await disconnectPrisma();
    process.exit(1);
  }

  check(parseQrPayload(qrPayloadFor(row.verifyToken)) === row.verifyToken,
    'QR payload round-trips', qrPayloadFor(row.verifyToken));

  const byToken = await care.verify(row.patientUserId, { token: row.verifyToken });
  const bySerial = await care.verify(row.patientUserId, { serial: row.serial });
  check(byToken.valid === true && bySerial.valid === true, 'both lookups find the sheet');
  check(
    byToken.valid && bySerial.valid && byToken.serial === bySerial.serial && byToken.serial === row.serial,
    'token and serial resolve to the same serial', String(row.serial),
  );
  check(byToken.valid && byToken.version === row.version, 'version matches', String(row.version));

  const doctorId = byToken.valid ? byToken.doctorPublicId : null;
  check(!!doctorId && /^PD-D-[0-9A-HJKMNP-TV-Z]{6}$/.test(doctorId), 'doctor public ID is readable', String(doctorId));
  check(doctorId !== row.doctorUserId, 'doctor public ID is not the internal user id');

  check(byToken.valid && byToken.canOpenFull === true && byToken.prescriptionId === row.id,
    'the patient may open the full record');

  const stranger = await prisma.user.findFirst({
    where: { id: { notIn: [row.patientUserId, row.doctorUserId] }, role: 'CUSTOMER', status: 'ACTIVE' },
    select: { id: true },
  });
  if (stranger) {
    const asStranger = await care.verify(stranger.id, { token: row.verifyToken });
    check(asStranger.valid === true && asStranger.canOpenFull === false && asStranger.prescriptionId === null,
      'a stranger sees the summary but not the record');
    // The summary itself must stay thin: no patient, animal, medicine or diagnosis.
    const keys = Object.keys(asStranger).sort().join(',');
    check(!/patient|animal|medicine|diagnosis|owner/i.test(keys), 'the summary carries no clinical fields', keys);
    try {
      await care.get(row.id, stranger.id);
      check(false, 'a stranger cannot read the full record by id');
    } catch (error) {
      check((error as { code?: string }).code === 'NOT_PARTICIPANT' || (error as { code?: string }).code === 'NOT_FOUND',
        'a stranger cannot read the full record by id', String((error as { code?: string }).code));
    }
  } else {
    check(false, 'a second active customer exists for the stranger check');
  }

  const admin = await prisma.user.findFirst({
    where: { role: { in: ['ADMIN', 'SUPER_ADMIN'] }, status: 'ACTIVE' },
    select: { id: true },
  });
  if (admin) {
    const asAdmin = await care.verify(admin.id, { serial: row.serial! });
    check(asAdmin.valid === true && asAdmin.canOpenFull === true, 'an administrator may open the record');
    const full = await care.get(row.id, admin.id);
    check(full.id === row.id, 'the administrator read returns the row');
  } else {
    check(false, 'an active administrator exists for the privileged check');
  }

  const unknown = await care.verify(row.patientUserId, { token: 'A'.repeat(32) });
  check(unknown.valid === false, 'an unknown token is not valid');

  await disconnectPrisma();
  if (failures.length) {
    console.error(`\n${failures.length} check(s) failed`);
    process.exit(1);
  }
  console.log('\nall R10 checks passed');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
