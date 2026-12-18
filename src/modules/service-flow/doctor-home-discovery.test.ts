import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  doctorProfile: { findMany: vi.fn() },
  doctorServiceBase: { findMany: vi.fn() },
  providerServiceOffering: { findMany: vi.fn() },
  serviceCatalogItem: { findMany: vi.fn() },
}));
vi.mock('../../shared/database/prisma.js', () => ({ getPrisma: () => db }));
vi.mock('./provider.service.js', () => ({ customerAreaChain: async () => ['area'] }));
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
      { id: 'o1', providerId: 'near', title: 'Visit', priceBdt: 500, durationMinutes: 30, species: ['cattle_goat'], catalogId: null },
    ]);
    db.serviceCatalogItem.findMany.mockResolvedValue([]);
  });
  it('requires a valid location before searching on site', async () => {
    expect(await discoverDoctorServices('cow', 'HOME_VISIT', 'area')).toEqual({ items: [], locationRequired: true });
    expect(db.doctorProfile.findMany).not.toHaveBeenCalled();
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
      { id: 'o2', providerId: 'far', title: 'Visit', priceBdt: 500, durationMinutes: 30, species: ['cattle_goat'], catalogId: null },
      { id: 'o1', providerId: 'near', title: 'Visit', priceBdt: 500, durationMinutes: 30, species: ['cattle_goat'], catalogId: null },
    ]);
    const result = await discoverDoctorServices('cow', 'HOME_VISIT', 'area', undefined, 23.8, 90.4);
    expect(result.items.map((item) => item.doctorId)).toEqual(['near', 'far']);
    expect(result.items.every((item) => !('distanceKm' in item))).toBe(true);
  });
  it('does not require a private base for online consultations', async () => {
    await discoverDoctorServices('cow', 'ONLINE_CONSULTATION');
    expect(db.doctorServiceBase.findMany).not.toHaveBeenCalled();
  });
});
