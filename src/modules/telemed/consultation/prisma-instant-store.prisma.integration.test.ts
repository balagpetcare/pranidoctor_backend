import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL?.trim();
const target = url ? new URL(url) : null;
const suite = target ? describe : describe.skip;

suite('PrismaInstantStore lifecycle regression', () => {
  let db: any;
  let store: any;
  const prefix = `TEST-instant-${randomUUID()}`;
  const doctorUserId = `${prefix}-doctor`;
  const patientUserId = `${prefix}-patient`;
  let profileId: string;
  let presenceId: string;

  const consultation = async (suffix: string) => {
    const row = await store.createPending({
      patientUserId,
      doctorUserId,
      feePoisha: 80000n,
      responseWindowSeconds: 600,
      intakeAnimalType: 'গরু',
      intakeProblem: 'TEST-problem',
      merchantTransactionId: `${prefix}-${suffix}`,
      provider: 'EPS',
    });
    return store.markPaid(row.id, `${prefix}-gateway-${suffix}`, new Date(Date.now() + 600000));
  };

  beforeAll(async () => {
    const { loadConfig } = await import('../../../shared/config/config.loader.js');
    const { createLogger } = await import('../../../shared/logger/logger.js');
    const { createPrismaClient } = await import('../../../shared/database/prisma.js');
    createLogger(loadConfig());
    db = createPrismaClient({ config: { ...loadConfig(), database: { ...loadConfig().database, url: url! } } });
    const { PrismaInstantStore } = await import('./prisma-instant-store.js');
    store = new PrismaInstantStore();
    profileId = `${prefix}-profile`;
    presenceId = `${prefix}-presence`;
    await db.user.createMany({ data: [
      { id: doctorUserId, email: `${doctorUserId}@test.invalid`, passwordHash: 'TEST', role: 'DOCTOR', status: 'ACTIVE' },
      { id: patientUserId, email: `${patientUserId}@test.invalid`, passwordHash: 'TEST', role: 'CUSTOMER', status: 'ACTIVE' },
    ] });
    await db.doctorProfile.create({ data: { id: profileId, userId: doctorUserId, licenseNumber: `${prefix}-license` } });
    await db.providerPresence.create({ data: { id: presenceId, kind: 'DOCTOR', providerId: profileId, emergencyEnabled: true } });
  });

  afterAll(async () => {
    if (!db) return;
    await db.telemedVideoCallEvent.deleteMany({ where: { callId: `${prefix}-call` } });
    const ids = (await db.telemedPayment.findMany({ where: { merchantTransactionId: { startsWith: prefix } }, select: { consultationId: true } })).map((r: { consultationId: string }) => r.consultationId);
    await db.telemedConsultationEvent.deleteMany({ where: { consultationId: { in: ids } } });
    await db.telemedLedgerEntry.deleteMany({ where: { consultationId: { in: ids } } });
    await db.telemedPayment.deleteMany({ where: { consultationId: { in: ids } } });
    await db.telemedVideoCall.deleteMany({ where: { consultationId: { in: ids } } });
    await db.telemedConsultation.deleteMany({ where: { id: { in: ids } } });
    await db.providerPresence.deleteMany({ where: { id: presenceId } });
    await db.doctorProfile.deleteMany({ where: { id: profileId } });
    await db.user.deleteMany({ where: { id: { startsWith: prefix } } });
    await (await import('../../../shared/database/prisma.js')).disconnectPrisma();
  });

  it('clears stale lock, blocks live open-call lock, and releases decline/expiry locks', async () => {
    const stale = await consultation('stale');
    await db.telemedConsultation.update({ where: { id: stale.id }, data: { status: 'IN_PROGRESS' } });
    await db.providerPresence.update({ where: { id: presenceId }, data: { activeEmergencyRequestId: `telemed:${stale.id}` } });

    const replacement = await consultation('replacement');
    expect((await store.accept(replacement.id, doctorUserId, new Date()))?.id).toBe(replacement.id);
    expect((await db.providerPresence.findUnique({ where: { id: presenceId } })).activeEmergencyRequestId).toBe(`telemed:${replacement.id}`);

    const live = await consultation('live');
    await db.telemedVideoCall.create({ data: {
      id: `${prefix}-call`, consultationId: replacement.id, roomName: `${prefix}-room`, mode: 'VIDEO',
      status: 'ACTIVE', initiatedByUserId: doctorUserId, patientUserId, doctorUserId, joinedUserIds: [doctorUserId],
    } });
    expect(await store.accept(live.id, doctorUserId, new Date())).toBeNull();
    expect((await db.providerPresence.findUnique({ where: { id: presenceId } })).activeEmergencyRequestId).toBe(`telemed:${replacement.id}`);

    await db.providerPresence.update({ where: { id: presenceId }, data: { activeEmergencyRequestId: `telemed:${live.id}` } });
    const declined = await consultation('declined');
    await db.providerPresence.update({ where: { id: presenceId }, data: { activeEmergencyRequestId: `telemed:${declined.id}` } });
    expect((await store.decline(declined.id, doctorUserId))?.status).toBe('DOCTOR_DECLINED');
    expect((await db.providerPresence.findUnique({ where: { id: presenceId } })).activeEmergencyRequestId).toBeNull();

    const expired = await consultation('expired');
    await db.providerPresence.update({ where: { id: presenceId }, data: { activeEmergencyRequestId: `telemed:${expired.id}` } });
    await store.expireOverdue(new Date(Date.now() + 700000));
    expect((await db.telemedConsultation.findUnique({ where: { id: expired.id } })).status).toBe('EXPIRED');
    expect((await db.providerPresence.findUnique({ where: { id: presenceId } })).activeEmergencyRequestId).toBeNull();
  });
});
