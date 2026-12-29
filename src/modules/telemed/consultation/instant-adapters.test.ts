import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  doctorProfile: { findUnique: vi.fn() },
  doctorDiscoveryAnimal: { findUnique: vi.fn() },
  animalSpecies: { findFirst: vi.fn() },
  providerPresence: { findUnique: vi.fn() },
  providerServiceOffering: { findFirst: vi.fn() },
  doctorTrack: { findMany: vi.fn() },
}));
vi.mock('../../../shared/database/prisma.js', () => ({ getPrisma: () => db }));
vi.mock('../../service-flow/settings.service.js', () => ({ getPolicy: async () => ({ heartbeatStaleSec: 90 }) }));
vi.mock('../../service-flow/admin-presence.service.js', () => ({
  reconcileStaleEmergencyLock: async (presence: unknown) => presence,
}));
vi.mock('../../service-flow/doctor-offering-permission.js', () => ({
  approvedDoctorScopes: async () => ['pet', 'cat'],
  offeringScopeApproved: () => true,
}));
vi.mock('../../service-flow/offering-delivery.service.js', () => ({ offeringDeliveryAllowed: async () => true }));
vi.mock('../../service-flow/doctor-emergency-review.service.js', () => ({
  checkDoctorEmergency: async () => ({ eligible: true }),
}));

import { PrismaDoctorDirectory } from './instant-adapters.js';

const NOW = new Date();
const offer = (overrides: Record<string, unknown> = {}) => ({
  id: 'off-1', kind: 'DOCTOR', providerId: 'doc-profile', title: 'এখনই পরামর্শ',
  priceBdt: { toFixed: () => '500.00' }, durationMinutes: 20, species: ['pet', 'cat'],
  mode: 'ONLINE_CONSULTATION', catalogId: null, bookingModes: ['INSTANT'],
  ...overrides,
});

function presence(overrides: Record<string, unknown> = {}) {
  return {
    kind: 'DOCTOR', providerId: 'doc-profile', emergencyEnabled: true, instantPermission: true,
    lastSeenAt: NOW, isOnline: true, adminOnlineAllowed: true,
    ...overrides,
  };
}

describe('PrismaDoctorDirectory.getInstantOffer', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    db.doctorProfile.findUnique.mockResolvedValue({ id: 'doc-profile', providerStatus: 'ACTIVE', acceptsEmergency: true });
    db.doctorDiscoveryAnimal.findUnique.mockResolvedValue({ bookingSpecies: 'cat', group: 'PET', isActive: true });
    db.providerPresence.findUnique.mockResolvedValue(presence());
    db.providerServiceOffering.findFirst.mockResolvedValue(offer());
    db.doctorTrack.findMany.mockResolvedValue([{ kind: 'PET', petSpecies: ['cat'] }]);
  });

  it('is available when the admin-granted INSTANT permission is present', async () => {
    const result = await new PrismaDoctorDirectory().getInstantOffer('doctor', 'off-1', 'cat');
    expect(result).not.toBeNull();
    expect(result!.available).toBe(true);
    // The fee comes exclusively from the offering, never from a profile fee.
    expect(result!.feePoisha).toBe(50000n);
  });

  it('is NOT available without the admin-granted INSTANT permission', async () => {
    db.providerPresence.findUnique.mockResolvedValue(presence({ instantPermission: false }));
    const result = await new PrismaDoctorDirectory().getInstantOffer('doctor', 'off-1', 'cat');
    expect(result).not.toBeNull();
    expect(result!.available).toBe(false);
  });

  it('is NOT available when the permission row is missing entirely', async () => {
    db.providerPresence.findUnique.mockResolvedValue(null);
    const result = await new PrismaDoctorDirectory().getInstantOffer('doctor', 'off-1', 'cat');
    expect(result).not.toBeNull();
    expect(result!.available).toBe(false);
  });

  it('is NOT available when the emergency toggle is off', async () => {
    db.providerPresence.findUnique.mockResolvedValue(presence({ emergencyEnabled: false }));
    const result = await new PrismaDoctorDirectory().getInstantOffer('doctor', 'off-1', 'cat');
    expect(result!.available).toBe(false);
  });

  it('is NOT available when presence is stale (offline)', async () => {
    db.providerPresence.findUnique.mockResolvedValue(presence({ lastSeenAt: new Date(NOW.getTime() - 200_000) }));
    const result = await new PrismaDoctorDirectory().getInstantOffer('doctor', 'off-1', 'cat');
    expect(result!.available).toBe(false);
  });

  it('never consults a generic profile fee: a null offering fee yields no offer', async () => {
    db.providerServiceOffering.findFirst.mockResolvedValue(offer({ priceBdt: null }));
    const result = await new PrismaDoctorDirectory().getInstantOffer('doctor', 'off-1', 'cat');
    expect(result).toBeNull();
  });
});

describe('instant gig lookup by species', () => {
  it('searches the stored gig code when the client sends the catalog code', async () => {
    db.doctorDiscoveryAnimal.findUnique.mockResolvedValue({ bookingSpecies: 'cat', group: 'PET', isActive: true });
    await new PrismaDoctorDirectory().getInstantOffer('doctor', 'off-1', 'CAT');
    expect(db.providerServiceOffering.findFirst.mock.calls.at(-1)![0].where.species).toEqual({ has: 'cat' });
    await new PrismaDoctorDirectory().getInstantOffer('doctor', 'off-1', 'cat');
    expect(db.doctorDiscoveryAnimal.findUnique.mock.calls.at(-1)![0].where).toEqual({ code: 'CAT' });
  });
});
