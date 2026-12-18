import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { createPrismaClient, disconnectPrisma } from '../src/shared/database/prisma.js';
import { createLogger } from '../src/shared/logger/logger.js';
import type { AppConfig } from '../src/shared/config/config.schema.js';
import { createAppointmentsRouter } from '../src/modules/telemed/appointments/appointments.routes.js';
import { sweepAppointmentAlerts } from '../src/modules/telemed/appointments/appointment-alerts.js';
import { reconcileScheduledPayments } from '../src/modules/telemed/appointments/payment-reconciliation.js';
import { appointmentSlots } from '../src/modules/telemed/appointments/slots.js';
import { discoverDoctorServices } from '../src/modules/service-flow/doctor-discovery.service.js';
import { InstantConsultationService } from '../src/modules/telemed/consultation/instant-service.js';
import { PrismaInstantStore } from '../src/modules/telemed/consultation/prisma-instant-store.js';
import { PrismaAnimalDirectory, PrismaDoctorDirectory, WalletRefundPort } from '../src/modules/telemed/consultation/instant-adapters.js';
import { WalletTopUpService } from '../src/modules/telemed/payments/wallet-topup.js';
import { FakeGatewayAdapter } from '../src/modules/telemed/payments/gateway.js';

const url = new URL(process.env.DATABASE_URL ?? '');
if (!['127.0.0.1', 'localhost'].includes(url.hostname) ||
    !/^\/telemed_it_[a-f0-9]{12}$/.test(url.pathname) ||
    url.pathname !== '/' + process.env.TELEMED_INTEGRATION_DB_NAME ||
    process.env.NODE_ENV !== 'test') throw new Error('Requires the disposable integration database.');

const config = {
  nodeEnv: 'test', appName: 'telemed-integration', appVersion: 'test',
  log: { format: 'json', level: 'error' },
  database: { url: url.href, poolMin: 0, poolMax: 5 },
} as AppConfig;
createLogger(config);
const db = createPrismaClient({ config });
const gateway = new FakeGatewayAdapter();
const refunds = new Set<string>();
const instant = new InstantConsultationService({
  store: new PrismaInstantStore(), gateway, doctors: new PrismaDoctorDirectory(),
  animals: new PrismaAnimalDirectory(), wallet: { credit: async ({ idempotencyKey }) => {
    const duplicate = refunds.has(idempotencyKey);
    refunds.add(idempotencyKey);
    return { duplicate };
  } },
  responseWindowSeconds: async () => 600, now: () => new Date(),
  newMerchantTransactionId: () => 'PD' + randomUUID().replace(/-/g, '').slice(0, 24),
});
const app = express();
// The test-only header is confined to this loopback-only test server.
app.use('/api/telemed', createAppointmentsRouter({
  authUserId: req => req.get('x-test-user') ?? null, gateway, instant,
}));
const server = app.listen(0, '127.0.0.1');
await new Promise<void>(resolve => server.once('listening', resolve));
const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/api/telemed';
async function request(method: string, path: string, user?: string, body?: object) {
  const response = await fetch(base + path, {
    method, headers: { 'content-type': 'application/json', ...(user ? { 'x-test-user': user } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(15000),
  });
  return { status: response.status, data: await response.json() as Record<string, any> };
}

try {
  const actual = await db.$queryRaw<{ name: string }[]>`SELECT current_database() AS name`;
  assert.equal(actual[0]?.name, process.env.TELEMED_INTEGRATION_DB_NAME);
  await db.user.createMany({ data: [
    { id: 'doctor', role: 'DOCTOR', passwordHash: 'disabled' },
    { id: 'patient', role: 'CUSTOMER', passwordHash: 'disabled' },
    { id: 'other', role: 'CUSTOMER', passwordHash: 'disabled' },
  ] });
  const doctor = await db.doctorProfile.create({ data: {
    userId: 'doctor', licenseNumber: 'test', displayName: 'Test veterinarian',
    providerStatus: 'ACTIVE', acceptsOnlineConsultation: true, acceptsEmergency: true,
    onlineFeeBdt: 500, emergencyFeeBdt: 800,
  } });
  await db.doctorTrack.create({ data: { doctorProfileId: doctor.id, kind: 'CATTLE_GOAT', status: 'ACTIVE' } });
  await db.animalSpecies.create({ data: { code: 'COW', kind: 'LARGE', labelBn: 'গরু', labelEn: 'Cattle' } });
  const ranges = Array.from({ length: 7 }, (_, weekday) => ({ weekday, startMinute: 0, endMinute: 1440 }));
  await db.partnerScheduleSlot.createMany({ data: ranges.map(r => ({ ...r, userId: 'doctor' })) });
  const profilePath = '/doctors/' + doctor.id;
  assert.equal((await request('GET', profilePath)).data.instantAvailable, false);
  await db.providerPresence.create({ data: {
    kind: 'DOCTOR', providerId: doctor.id, isOnline: true, adminOnlineAllowed: true, emergencyEnabled: true, lastSeenAt: new Date(),
  } });
  assert.equal((await request('GET', profilePath)).data.instantAvailable, true);
  const available = await discoverDoctorServices('cow', 'EMERGENCY_CALL');
  assert.equal(available.items.length, 1);
  assert.equal(available.items[0]?.priceBdt, '800.00');
  await db.doctorProfile.update({ where: { id: doctor.id }, data: { acceptsEmergency: false } });
  assert.equal((await discoverDoctorServices('cow', 'EMERGENCY_CALL')).items.length, 0);
  await db.doctorProfile.update({ where: { id: doctor.id }, data: { acceptsEmergency: true } });
  await db.providerPresence.updateMany({ where: { providerId: doctor.id }, data: { isOnline: false } });
  assert.equal((await discoverDoctorServices('cow', 'EMERGENCY_CALL')).items.length, 0);
  await db.providerPresence.updateMany({ where: { providerId: doctor.id }, data: { isOnline: true } });
  assert.equal((await request('GET', profilePath + '/reviews')).status, 200);
  const urgent = await instant.request({ patientUserId: 'patient', doctorUserId: 'doctor',
    problem: 'Test urgent consultation', animalId: null, animalSpeciesCode: 'COW' });
  await db.providerPresence.updateMany({ where: { providerId: doctor.id }, data: { isOnline: false } });
  const urgentPayment = await db.telemedPayment.findUniqueOrThrow({ where: { consultationId: urgent.consultationId } });
  assert.equal((await instant.applyPayment(urgentPayment.merchantTransactionId)).status, 'REFUNDED');
  assert.equal(refunds.size, 1);
  await db.providerPresence.updateMany({ where: { providerId: doctor.id }, data: { isOnline: true } });
  const topUps = new WalletTopUpService(gateway);
  const topUp = await topUps.start('patient', '2000');
  assert.equal((await topUps.verifyForUser(topUp.id, 'patient')).status, 'CREDITED');
  assert.equal((await topUps.verifyForUser(topUp.id, 'patient')).status, 'CREDITED');
  const walletInstant = new InstantConsultationService({
    store: new PrismaInstantStore(), gateway, doctors: new PrismaDoctorDirectory(),
    animals: new PrismaAnimalDirectory(), wallet: new WalletRefundPort(),
    responseWindowSeconds: async () => 600, now: () => new Date(),
    newMerchantTransactionId: () => 'PD' + randomUUID().replace(/-/g, '').slice(0, 24),
  });
  const urgentInput = { patientUserId: 'patient', doctorUserId: 'doctor', problem: '', animalId: null,
    animalSpeciesCode: 'COW', payWith: 'WALLET' as const };
  const walletBooking = await walletInstant.request(urgentInput);
  assert.equal(walletBooking.status, 'AWAITING_DOCTOR');
  await db.telemedConsultation.update({ where: { id: walletBooking.consultationId }, data: { respondBy: new Date(Date.now() - 1000) } });
  await walletInstant.sweepExpired();
  assert.equal((await db.telemedConsultation.findUniqueOrThrow({ where: { id: walletBooking.consultationId } })).status, 'REFUNDED');
  assert.equal(Number((await db.walletAccount.findUniqueOrThrow({ where: { userId: 'patient' } })).balanceBdt), 2000);
  const first = await walletInstant.request(urgentInput);
  const second = await walletInstant.request(urgentInput);
  await walletInstant.accept({ consultationId: first.consultationId, doctorUserId: 'doctor' });
  await assert.rejects(walletInstant.accept({ consultationId: second.consultationId, doctorUserId: 'doctor' }));
  assert.equal((await db.providerPresence.findFirstOrThrow({ where: { providerId: doctor.id } })).activeEmergencyRequestId,
    'telemed:' + first.consultationId);
  const slots = (await request('GET', profilePath + '/slots')).data.slots as string[];
  assert.ok(slots.length > 0);
  const body = { doctorProfileId: doctor.id, start: slots[0], problem: 'Test consultation' };
  assert.equal((await request('POST', '/appointments', undefined, body)).status, 401);
  const attempts = await Promise.all([
    request('POST', '/appointments', 'patient', body),
    request('POST', '/appointments', 'other', body),
  ]);
  assert.deepEqual(attempts.map(a => a.status).sort(), [201, 409]);
  const winner = attempts[0]!.status === 201 ? 'patient' : 'other';
  const loser = winner === 'patient' ? 'other' : 'patient';
  const booking = attempts.find(a => a.status === 201)!.data;
  assert.equal(booking.feeBdt, '500.00');
  const id = booking.id as string;
  assert.equal((await request('POST', '/appointments/' + id + '/verify-payment', loser)).status, 404);
  assert.equal((await request('POST', '/appointments/' + id + '/verify-payment', winner)).data.status, 'SCHEDULED');
  assert.equal((await request('POST', '/appointments/' + id + '/verify-payment', winner)).data.status, 'SCHEDULED');
  assert.equal((await request('POST', '/appointments/' + id + '/join', loser)).status, 409);
  await sweepAppointmentAlerts(new Date(slots[0]!));
  await sweepAppointmentAlerts(new Date(slots[0]!));
  assert.equal(await db.notification.count({ where: { userId: { in: ['doctor', winner] } } }), 2);
  const now = Date.now();
  await db.telemedConsultation.update({ where: { id }, data: {
    scheduledStart: new Date(now - 60_000), scheduledEnd: new Date(now + 19 * 60_000),
  } });
  assert.equal((await request('POST', '/appointments/' + id + '/join', winner)).data.status, 'IN_PROGRESS');
  assert.equal((await request('POST', '/appointments/' + id + '/join', 'doctor')).data.status, 'IN_PROGRESS');
  assert.equal((await request('GET', '/appointments/mine', loser)).data.appointments.length, 0);
  assert.equal(await db.telemedLedgerEntry.count({ where: { consultationId: id } }), 2);
  const abandoned = await request('POST', '/appointments', loser, { ...body, start: slots[5] });
  assert.equal(abandoned.status, 201);
  await db.telemedConsultation.update({ where: { id: abandoned.data.id as string },
    data: { updatedAt: new Date(Date.now() - 120_000) } });
  await reconcileScheduledPayments(instant);
  assert.equal((await db.telemedConsultation.findUniqueOrThrow({
    where: { id: abandoned.data.id as string },
  })).status, 'SCHEDULED');
  console.log('PostgreSQL integration passed: emergency discovery, wallet credit/refund, acceptance lock, appointments, payment, alerts and join.');
} finally {
  await new Promise<void>(resolve => server.close(() => resolve()));
  await disconnectPrisma();
}
