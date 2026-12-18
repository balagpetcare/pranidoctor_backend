import express from 'express';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeGatewayAdapter } from '../payments/gateway.js';
import type { InstantConsultationService } from '../consultation/instant-service.js';
import { appointmentSlots } from './slots.js';

const db = vi.hoisted(() => ({
  transaction: vi.fn(), query: vi.fn(), doctor: vi.fn(), ranges: vi.fn(),
  existing: vi.fn(), pending: vi.fn(), create: vi.fn(), service: vi.fn(), tracks: vi.fn(),
}));
vi.mock('../../../shared/database/prisma.js', () => ({
  getPrisma: () => ({ $transaction: db.transaction }),
}));

import { createAppointmentsRouter } from './appointments.routes.js';

const ranges = Array.from({ length: 7 }, (_, weekday) => ({ weekday, startMinute: 0, endMinute: 1440 }));
let server: import('node:http').Server;
let base: string;
const verify = vi.fn();

beforeAll(async () => {
  const app = express();
  app.use('/api/telemed', createAppointmentsRouter({
    authUserId: req => req.get('x-test-user') ?? null,
    gateway: new FakeGatewayAdapter(),
    instant: { verifyPayment: verify } as unknown as InstantConsultationService,
  }));
  server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/telemed`;
});
afterAll(() => new Promise<void>(resolve => server.close(() => resolve())));

beforeEach(() => {
  vi.resetAllMocks();
  db.transaction.mockImplementation(async (fn: (tx: unknown) => Promise<unknown>) => fn({
    $queryRaw: db.query, doctorProfile: { findFirst: db.doctor },
    partnerScheduleSlot: { findMany: db.ranges }, providerServiceOffering: { findFirst: db.service },
    doctorTrack: { findMany: db.tracks },
    telemedConsultation: { findFirst: db.existing, count: db.pending, create: db.create },
  }));
  db.doctor.mockResolvedValue({ id: 'doctor-profile', userId: 'doctor',
    onlineFeeBdt: { toFixed: () => '500.00', lte: () => false } });
  db.ranges.mockResolvedValue(ranges);
  db.existing.mockResolvedValue(null);
  db.pending.mockResolvedValue(0);
  db.tracks.mockResolvedValue([{ kind: 'PET', petSpecies: ['cat'] }]);
  db.create.mockResolvedValue({ id: 'booking' });
});

function book(user: string | null, extra: Record<string, unknown> = {}) {
  return fetch(base + '/appointments', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(user ? { 'x-test-user': user } : {}) },
    body: JSON.stringify({ doctorProfileId: 'doctor-profile',
      start: appointmentSlots(ranges)[0]!.toISOString(), problem: 'Animal needs a checkup', ...extra }),
  });
}

describe('scheduled appointment API', () => {
  it('requires authentication and rejects invalid slots before creating a booking', async () => {
    expect((await book(null)).status).toBe(401);
    expect((await book('patient', { start: '2020-01-01T00:00:00Z' })).status).toBe(409);
    expect(db.create).not.toHaveBeenCalled();
  });

  it('rejects occupied slots and self-booking', async () => {
    db.existing.mockResolvedValue({ id: 'other' });
    expect((await book('patient')).status).toBe(409);
    expect((await book('doctor')).status).toBe(409);
    expect(db.create).not.toHaveBeenCalled();
  });

  it('uses the server fee and creates a pending payment under a doctor lock', async () => {
    const response = await book('patient', { feeBdt: '1.00' });
    expect(response.status).toBe(201);
    expect(db.query).toHaveBeenCalledOnce();
    expect(db.create.mock.calls[0]![0].data).toMatchObject({
      status: 'PENDING_PAYMENT', mode: 'SCHEDULED', feePoisha: 50000n,
      patientUserId: 'patient', doctorUserId: 'doctor',
    });
    expect((await response.json()).feeBdt).toBe('500.00');
  });

  it('rejects services without scheduled booking permission', async () => {
    db.service.mockResolvedValue({ bookingModes: ['INSTANT'] });
    expect((await book('patient', { offeringId: 'service' })).status).toBe(409);
    expect(db.create).not.toHaveBeenCalled();
  });

  it('rejects an offering when its species approval was revoked', async () => {
    db.service.mockResolvedValue({ bookingModes: ['SCHEDULED'], species: ['pet', 'dog'] });
    expect((await book('patient', { offeringId: 'service' })).status).toBe(409);
    expect(db.create).not.toHaveBeenCalled();
  });
});
