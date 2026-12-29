import express from 'express';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeGatewayAdapter } from '../payments/gateway.js';
import type { InstantConsultationService } from '../consultation/instant-service.js';
import { appointmentSlots } from './slots.js';

const db = vi.hoisted(() => ({
  transaction: vi.fn(), query: vi.fn(), doctor: vi.fn(), ranges: vi.fn(),
  providerPresence: { findUnique: vi.fn() },
  setting: { findUnique: vi.fn().mockResolvedValue(null) },
  existing: vi.fn(), pending: vi.fn(), create: vi.fn(), service: vi.fn(), tracks: vi.fn(),
  servicesAll: vi.fn(), areas: vi.fn(), visits: vi.fn(), calls: vi.fn(),
}));
vi.mock('../../../shared/database/prisma.js', () => ({
  getPrisma: () => ({
    $transaction: db.transaction, providerPresence: db.providerPresence, setting: db.setting,
    doctorProfile: { findFirst: db.doctor },
    partnerScheduleSlot: { findMany: db.ranges },
    providerServiceOffering: { findMany: db.servicesAll, findFirst: db.service },
    doctorProfileArea: { findMany: db.areas },
    doctorTrack: { findMany: db.tracks },
    doctorHomeVisitSlot: { findMany: async () => [] },
    serviceRequest: { findMany: db.visits }, telemedConsultation: { findMany: db.calls },
  }),
}));
vi.mock('../partner-auth/catalog-admin.service.js', () => ({ loadCatalogDefaults: async () => new Map() }));
vi.mock('../partner-auth/service-video.service.js', () => ({ videosForOfferings: async () => new Map() }));

vi.mock('../service-care/question-bank.js', () => ({
  readAnimalCatalog: async () => ({ species: [{ code: 'CAT' }, { code: 'CHICKEN' }],
    birdSpecies: [{ code: 'bird_scarlet_macaw', label: 'স্কারলেট ম্যাকাও' }] }),
  matchCatalogSpecies: (_species: unknown, code: string) => ['CAT', 'CHICKEN'].includes(code.toUpperCase())
    ? { code: code.toUpperCase() } : null,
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
    doctorTrack: { findMany: db.tracks }, serviceRequest: { findMany: db.visits },
    telemedConsultation: { findFirst: db.existing, count: db.pending, create: db.create },
  }));
  db.doctor.mockResolvedValue({ id: 'doctor-profile', userId: 'doctor',
    onlineFeeBdt: { toFixed: () => '500.00', lte: () => false } });
  db.service.mockResolvedValue({ priceBdt: { toFixed: () => '700.00', lte: () => false }, bookingModes: [], species: ['pet', 'cat'], catalogId: null, mode: 'ONLINE_CONSULTATION' });
  db.ranges.mockResolvedValue(ranges);
  db.providerPresence.findUnique.mockResolvedValue(null);
  db.existing.mockResolvedValue(null);
  db.visits.mockResolvedValue([]);
  db.calls.mockResolvedValue([]);
  db.pending.mockResolvedValue(0);
  db.tracks.mockResolvedValue([{ kind: 'PET', petSpecies: ['cat'] }]);
  db.create.mockResolvedValue({ id: 'booking' });
  db.servicesAll.mockResolvedValue([]);
  db.areas.mockResolvedValue([]);
});

function book(user: string | null, extra: Record<string, unknown> = {}) {
  return fetch(base + '/appointments', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(user ? { 'x-test-user': user } : {}) },
    body: JSON.stringify({ doctorProfileId: 'doctor-profile',
      start: appointmentSlots(ranges)[0]!.toISOString(), problem: 'Animal needs a checkup', offeringId: 'service', animalSpeciesCode: 'cat', ...extra }),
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

  it('keeps online times clear of booked home and clinic visits', async () => {
    const [first, , , later] = appointmentSlots(ranges) as [Date, Date, Date, Date];
    db.doctor.mockResolvedValue({ id: 'doctor-profile', userId: 'doctor', acceptsOnlineConsultation: true });
    db.visits.mockResolvedValue([{ scheduledStart: first, scheduledEnd: later }]);
    const body = await (await fetch(base + '/doctors/doctor-profile/slots')).json() as { slots: string[]; takenSlots: unknown[] };
    expect(body.slots[0]).toBe(later.toISOString());
    expect(body.takenSlots).toHaveLength(3);
    expect((await book('patient')).status).toBe(409);
    expect(db.create).not.toHaveBeenCalled();
    expect((await book('patient', { start: later.toISOString() })).status).not.toBe(422);
  });

  it('rejects booking without an eligible offering', async () => {
    expect((await book('patient', { offeringId: undefined, animalSpeciesCode: undefined })).status).toBe(409);
    expect(db.create).not.toHaveBeenCalled();
  });

  it('uses the server offering fee and creates a pending payment under a doctor lock', async () => {
    const response = await book('patient', { feeBdt: '1.00' });
    expect(response.status).toBe(201);
    expect(db.query).toHaveBeenCalledOnce();
    expect(db.create.mock.calls[0]![0].data).toMatchObject({
      status: 'PENDING_PAYMENT', mode: 'SCHEDULED', feePoisha: 70000n,
      patientUserId: 'patient', doctorUserId: 'doctor',
    });
    expect((await response.json()).feeBdt).toBe('700.00');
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

  it('rejects an unknown species code loudly instead of silently dropping it', async () => {
    // `cattle_goat` is a group code, not a bookable catalog species. It must surface
    // as a hard client error, never a silent drop that later becomes
    // SERVICE_UNAVAILABLE and hides the real cause (P8).
    const response = await book('patient', { animalSpeciesCode: 'cattle_goat' });
    expect(response.status).toBe(422);
    expect((await response.json())['error']).toBe('INVALID_SPECIES');
    expect(db.create).not.toHaveBeenCalled();
  });

  it('rejects a scheduled booking when the offering fee is unavailable', async () => {
    db.service.mockResolvedValue({ bookingModes: ['SCHEDULED'], species: ['pet', 'cat'], priceBdt: null });
    expect((await book('patient', { offeringId: 'service' })).status).toBe(409);
    expect(db.create).not.toHaveBeenCalled();
  });
});

describe('one gig per species', () => {
  const gig = (species: string, price: string) => ({ priceBdt: { toFixed: () => price, lte: () => false },
    bookingModes: ['SCHEDULED'], species: [species], catalogId: null, mode: 'ONLINE_CONSULTATION' });

  it('charges the macaw fee for a macaw and looks the gig up by its exact species', async () => {
    db.tracks.mockResolvedValue([{ kind: 'PET', petSpecies: ['bird_scarlet_macaw'] }]);
    db.service.mockResolvedValue(gig('bird_scarlet_macaw', '2500.00'));
    const response = await book('patient', { animalSpeciesCode: 'bird_scarlet_macaw' });
    expect(response.status).toBe(201);
    expect((await response.json()).feeBdt).toBe('2500.00');
    expect(db.service.mock.calls[0]![0].where.species).toEqual({ has: 'bird_scarlet_macaw' });
  });

  it.each(['hen', 'CHICKEN'])('finds a hen gig when the client sends %s', async (code) => {
    db.tracks.mockResolvedValue([{ kind: 'POULTRY_DUCK', petSpecies: [] }]);
    db.service.mockResolvedValue(gig('hen', '300.00'));
    expect((await book('patient', { animalSpeciesCode: code })).status).toBe(201);
    expect(db.service.mock.calls[0]![0].where.species).toEqual({ has: 'hen' });
    expect(db.create.mock.calls[0]![0].data.intakeSpeciesCode).toBe('CHICKEN');
  });

  it('lists each gig with its label, fee and id for the booking screen', async () => {
    db.doctor.mockResolvedValue({ id: 'doctor-profile', userId: 'doctor' });
    db.tracks.mockResolvedValue([{ kind: 'PET', petSpecies: ['cat', 'bird_scarlet_macaw'] }]);
    db.servicesAll.mockResolvedValue([
      { id: 'g1', species: ['bird_scarlet_macaw'], mode: 'ONLINE_CONSULTATION', title: 'm', priceBdt: { toFixed: () => '2500.00' } },
      { id: 'g2', species: ['pet', 'cat'], mode: 'ONLINE_CONSULTATION', title: 'c', priceBdt: { toFixed: () => '500.00' } },
      { id: 'g3', species: ['dog'], mode: 'ONLINE_CONSULTATION', title: 'd', priceBdt: { toFixed: () => '500.00' } },
    ]);
    const { offerings } = await (await fetch(base + '/doctors/doctor-profile/animal-services')).json();
    expect(offerings.map((o: Record<string, unknown>) => [o.id, o.species, o.speciesLabel, o.priceBdt])).toEqual([
      ['g1', 'bird_scarlet_macaw', 'স্কারলেট ম্যাকাও', '2500.00'],
      ['g2', 'cat', 'বিড়াল', '500.00'],
    ]);
  });
});

describe('doctor state for booking', () => {
  function doctorProfile() {
    return { id: 'doctor-profile', userId: 'doctor', displayName: 'Dr Test', degree: 'DVM',
      acceptsEmergency: true, acceptsOnlineConsultation: true, providerStatus: 'ACTIVE' };
  }
  function presence(overrides: Record<string, unknown> = {}) {
    return { kind: 'DOCTOR', providerId: 'doctor-profile', emergencyEnabled: true, instantPermission: true,
      lastSeenAt: new Date(), isOnline: true, adminOnlineAllowed: true, ...overrides };
  }

  it('reports instantAvailable only with the admin-granted INSTANT permission', async () => {
    db.doctor.mockResolvedValue(doctorProfile());
    db.providerPresence.findUnique.mockResolvedValue(presence());
    db.ranges.mockResolvedValue(ranges);
    const granted = await fetch(base + '/doctors/doctor-profile');
    expect(granted.status).toBe(200);
    const body = await granted.json();
    expect(body['instantAvailable']).toBe(true);
    // Generic profile fees are never exposed; the fee lives on the offering only.
    expect(body).not.toHaveProperty('onlineFeeBdt');
    expect(body).not.toHaveProperty('emergencyFeeBdt');

    db.providerPresence.findUnique.mockResolvedValue(presence({ instantPermission: false }));
    const denied = await fetch(base + '/doctors/doctor-profile');
    expect((await denied.json())['instantAvailable']).toBe(false);
  });

  it('never reports instantAvailable when the presence row is missing', async () => {
    db.doctor.mockResolvedValue(doctorProfile());
    db.providerPresence.findUnique.mockResolvedValue(null);
    const response = await fetch(base + '/doctors/doctor-profile');
    expect(response.status).toBe(200);
    expect((await response.json())['instantAvailable']).toBe(false);
  });
});
