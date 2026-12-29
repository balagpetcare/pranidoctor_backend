import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  doctorProfile: { findMany: vi.fn() },
  doctorServiceBase: { findMany: vi.fn() },
  doctorHomeVisitSlot: { findMany: vi.fn() },
  providerPresence: { findMany: vi.fn() },
  providerServiceOffering: { findMany: vi.fn() },
  doctorTrack: { findMany: vi.fn() },
  serviceCatalogItem: { findMany: vi.fn() },
}));
vi.mock('../../shared/database/prisma.js', () => ({ getPrisma: () => db }));
vi.mock('./provider.service.js', () => ({ customerAreaChain: async () => ['area'] }));
vi.mock('./settings.service.js', () => ({ getPolicy: async () => ({ heartbeatStaleSec: 90 }) }));
vi.mock('../partner-packages/partner-package.visibility.js', () => ({ hiddenProviderIds: async () => [] }));
vi.mock('./doctor-emergency-review.service.js', () => ({ emergencyMinimum: async () => 6 }));
import { discoverDoctorServices } from './doctor-discovery.service.js';

describe('home visit discovery radius', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    db.doctorProfile.findMany.mockResolvedValue([
      { id: 'near', displayName: 'Near', degree: 'DVM', profilePhotoUrl: null, ratingAvg: 0, ratingCount: 0, tracks: [{ kind: 'CATTLE_GOAT', petSpecies: [] }] },
      { id: 'far', displayName: 'Far', degree: 'DVM', profilePhotoUrl: null, ratingAvg: 0, ratingCount: 0, tracks: [{ kind: 'CATTLE_GOAT', petSpecies: [] }] },
    ]);
    db.doctorServiceBase.findMany.mockResolvedValue([
      { doctorProfileId: 'near', latitude: 23.8, longitude: 90.4, radiusKm: 2 },
      { doctorProfileId: 'far', latitude: 24.8, longitude: 90.4, radiusKm: 2 },
    ]);
    db.providerServiceOffering.findMany.mockResolvedValue([
      { id: 'o1', providerId: 'near', title: 'Visit', priceBdt: 500, durationMinutes: 30, species: ['cow'], catalogId: null },
    ]);
    db.serviceCatalogItem.findMany.mockResolvedValue([]);
    db.doctorHomeVisitSlot.findMany.mockResolvedValue([]);
    db.doctorTrack.findMany.mockResolvedValue([{ kind: 'PET', petSpecies: ['cat', 'dog', 'bird', 'other_pet'] }]);
  });
  it('offers a doctor with a plan only where a planned day remains', async () => {
    const plan = (dates: string[]) => db.doctorHomeVisitSlot.findMany.mockImplementation(async ({ distinct }) =>
      distinct ? [{ doctorProfileId: 'near' }] : dates.map((d) => ({ doctorProfileId: 'near', date: new Date(d) })));
    const doctors = await db.doctorProfile.findMany();
    db.doctorProfile.findMany.mockImplementation(async () => [...doctors]);
    plan([]);
    expect((await discoverDoctorServices('cow', 'HOME_VISIT', 'area', undefined, 23.81, 90.4)).items).toEqual([]);
    plan(['2099-01-01', '2099-01-01', '2099-01-05']);
    const { items } = await discoverDoctorServices('cow', 'HOME_VISIT', 'area', undefined, 23.81, 90.4);
    expect(items.map((i) => i.homeDates)).toEqual([['2099-01-01', '2099-01-05']]);
  });
  it('requires a valid location before searching on site', async () => {
    expect(await discoverDoctorServices('cow', 'HOME_VISIT', 'area')).toEqual({ items: [], locationRequired: true });
    expect(db.doctorProfile.findMany).not.toHaveBeenCalled();
  });
  it('limits area previews to active bases in the selected area chain', async () => {
    db.doctorServiceBase.findMany.mockResolvedValue([{ doctorProfileId: 'near' }]);
    const result = await discoverDoctorServices('cow', 'HOME_VISIT', 'area', undefined, undefined, undefined, true);
    expect(db.doctorServiceBase.findMany).toHaveBeenCalledWith({
      where: { doctorProfileId: { in: ['near', 'far'] }, status: 'ACTIVE', areaId: { in: ['area'] } },
      select: { doctorProfileId: true },
    });
    expect(result.items.map(item => item.doctorId)).toEqual(['near']);
    expect(result.locationRequired).toBe(false);
    expect(await discoverDoctorServices('cow', 'HOME_VISIT', undefined, undefined, undefined, undefined, true))
      .toEqual({ items: [], locationRequired: true });
  });
  it('queries approved bases and returns only public fields for matching doctors', async () => {
    const result = await discoverDoctorServices('cow', 'HOME_VISIT', 'area', undefined, 23.81, 90.4);
    expect(db.doctorServiceBase.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { doctorProfileId: { in: ['near', 'far'] }, status: 'ACTIVE' },
    }));
    expect(db.providerServiceOffering.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ providerId: { in: ['near'] }, mode: 'HOME_VISIT' }),
    }));
    expect(result.items).toHaveLength(1);
    expect(result.items[0]).not.toHaveProperty('latitude');
    expect(result.items[0]).not.toHaveProperty('longitude');
    expect(result.items[0]).not.toHaveProperty('radiusKm');
  });
  it('orders matching home visits by proximity without disclosing coordinates', async () => {
    db.doctorServiceBase.findMany.mockResolvedValue([
      { doctorProfileId: 'near', latitude: 23.8, longitude: 90.4, radiusKm: 2 },
      { doctorProfileId: 'far', latitude: 23.81, longitude: 90.4, radiusKm: 2 },
    ]);
    db.providerServiceOffering.findMany.mockResolvedValue([
      { id: 'o2', providerId: 'far', title: 'Visit', priceBdt: 500, durationMinutes: 30, species: ['cow'], catalogId: null },
      { id: 'o1', providerId: 'near', title: 'Visit', priceBdt: 500, durationMinutes: 30, species: ['cow'], catalogId: null },
    ]);
    const result = await discoverDoctorServices('cow', 'HOME_VISIT', 'area', undefined, 23.8, 90.4);
    expect(result.items.map((item) => item.doctorId)).toEqual(['near', 'far']);
    expect(result.items.every((item) => !('distanceKm' in item))).toBe(true);
  });
  it('does not require a private base for online consultations', async () => {
    await discoverDoctorServices('cow', 'ONLINE_CONSULTATION');
    expect(db.doctorServiceBase.findMany).not.toHaveBeenCalled();
  });
  it('separates verified profiles from doctors ready for emergency booking', async () => {
    const doctor = (id: string) => ({
      id, displayName: id, degree: 'DVM', profilePhotoUrl: null, ratingAvg: 0,
      ratingCount: 0, acceptsEmergency: true, emergencyFeeBdt: { gt: () => true, toFixed: () => '500.00' },
      emergencyReview: { status: 'APPROVED', approvedScopes: ['cattle_goat', 'poultry_duck', 'cat', 'dog', 'bird', 'other_pet'] },
      tracks: [{ kind: 'CATTLE_GOAT', petSpecies: [] }, { kind: 'POULTRY_DUCK', petSpecies: [] },
        { kind: 'PET', petSpecies: ['cat', 'dog', 'bird', 'other_pet'] }],
    });
    db.doctorProfile.findMany.mockResolvedValue([doctor('ready'), doctor('busy'), doctor('offline')]);
    const presence = { emergencyEnabled: true, adminOnlineAllowed: true, isOnline: true,
      lastSeenAt: new Date(), offlineUntil: null, activeEmergencyRequestId: null };
    db.providerServiceOffering.findMany.mockResolvedValue([
      { id: 'ready-offering', providerId: 'ready', title: 'Emergency', priceBdt: { gt: () => true, toFixed: () => '500.00' }, durationMinutes: 30, species: ['pet', 'cat'], catalogId: null, bookingModes: ['INSTANT'], mode: 'EMERGENCY_CALL', isActive: true, adminHidden: false, approval: 'APPROVED' },
    ]);
    db.providerPresence.findMany.mockResolvedValue([
      { ...presence, providerId: 'ready' },
      { ...presence, providerId: 'busy', activeEmergencyRequestId: 'telemed:example' },
      { ...presence, providerId: 'offline', isOnline: false },
    ]);
    const result = await discoverDoctorServices('cat', 'EMERGENCY_CALL');
    expect(result.items.map(d => d.doctorId)).toEqual(['ready']);
    expect(result).not.toHaveProperty('suggestedDoctors');
    expect(db.doctorProfile.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ providerStatus: 'ACTIVE', user: { status: 'ACTIVE' },
        tracks: { some: { kind: 'PET', status: 'ACTIVE', petSpecies: { has: 'cat' } } } }),
    }));
  });
});

describe('online consultation discovery flags', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    db.doctorProfile.findMany.mockResolvedValue([
      { id: 'd1', displayName: 'Dr Online', degree: 'DVM', profilePhotoUrl: null,
        ratingAvg: 4.5, ratingCount: 3, acceptsEmergency: true, acceptsOnlineConsultation: true,
        tracks: [{ kind: 'PET', petSpecies: ['cat', 'dog'] }] },
      { id: 'd2', displayName: 'Dr NoInstant', degree: 'DVM', profilePhotoUrl: null,
        ratingAvg: 4.0, ratingCount: 1, acceptsEmergency: false, acceptsOnlineConsultation: true,
        tracks: [{ kind: 'PET', petSpecies: ['cat'] }] },
    ]);
    db.providerServiceOffering.findMany.mockResolvedValue([
      { id: 'o1', providerId: 'd1', title: 'পরামর্শ', priceBdt: { gt: () => true, toFixed: () => '300.00' },
        durationMinutes: 20, species: ['cat'], catalogId: null, bookingModes: ['SCHEDULED', 'INSTANT'],
        mode: 'ONLINE_CONSULTATION', isActive: true, adminHidden: false, approval: 'APPROVED' },
      { id: 'o2', providerId: 'd2', title: 'পরামর্শ', priceBdt: { gt: () => true, toFixed: () => '300.00' },
        durationMinutes: 20, species: ['cat'], catalogId: null, bookingModes: ['SCHEDULED'],
        mode: 'ONLINE_CONSULTATION', isActive: true, adminHidden: false, approval: 'APPROVED' },
    ]);
    db.serviceCatalogItem.findMany.mockResolvedValue([]);
    db.doctorTrack.findMany.mockResolvedValue([{ kind: 'PET', petSpecies: ['cat', 'dog'] }]);
    db.providerPresence.findMany.mockResolvedValue([
      { providerId: 'd1', instantPermission: true, emergencyEnabled: true, adminOnlineAllowed: true,
        isOnline: true, lastSeenAt: new Date(), offlineUntil: null },
      { providerId: 'd2', instantPermission: false, emergencyEnabled: true, adminOnlineAllowed: true,
        isOnline: true, lastSeenAt: new Date(), offlineUntil: null },
    ]);
  });

  it('exposes onlineActive, instantAvailable and bookingModes for online results', async () => {
    const result = await discoverDoctorServices('cat', 'ONLINE_CONSULTATION');
    const byDoctor = new Map(result.items.map(item => [item.doctorId, item]));
    expect(byDoctor.get('d1')?.onlineAvailable).toBe(true);
    expect(byDoctor.get('d1')?.instantAvailable).toBe(true);
    expect(byDoctor.get('d1')?.bookingModes).toEqual(['SCHEDULED', 'INSTANT']);
    expect(byDoctor.get('d2')?.onlineAvailable).toBe(true);
    expect(byDoctor.get('d2')?.instantAvailable).toBe(false);
  });

  it('keeps INSTANT hidden when the doctor is offline', async () => {
    db.providerPresence.findMany.mockResolvedValue([
      { providerId: 'd1', instantPermission: true, emergencyEnabled: true, adminOnlineAllowed: true,
        isOnline: false, lastSeenAt: new Date(Date.now() - 200000), offlineUntil: null },
      { providerId: 'd2', instantPermission: true, emergencyEnabled: true, adminOnlineAllowed: true,
        isOnline: false, lastSeenAt: new Date(Date.now() - 200000), offlineUntil: null },
    ]);
    const result = await discoverDoctorServices('cat', 'ONLINE_CONSULTATION');
    for (const item of result.items) {
      expect(item.onlineAvailable).toBe(false);
      expect(item.instantAvailable).toBe(false);
    }
  });
});
