import { describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  doctorProfile: { findMany: vi.fn() },
  doctorServiceBase: { findMany: vi.fn() },
  doctorHomeVisitSlot: { findMany: vi.fn().mockResolvedValue([]) },
  providerServiceOffering: { findMany: vi.fn() },
  serviceCatalogItem: { findMany: vi.fn() },
  setting: { findUnique: vi.fn().mockResolvedValue(null) },
}));
vi.mock('../../shared/database/prisma.js', () => ({ getPrisma: () => db }));
vi.mock('./provider.service.js', () => ({ customerAreaChain: async () => ['area'] }));
vi.mock('./doctor-emergency-review.service.js', () => ({ emergencyMinimum: async () => 6 }));
import { discoverDoctorCatalog, discoverDoctorProviders, discoverDoctorServices } from './doctor-discovery.service.js';

describe('named bird discovery', () => {
  it('returns only offerings for the specifically approved bird', async () => {
    const profile = (id: string, petSpecies: string[]) => ({
      id, displayName: id, degree: 'DVM', profilePhotoUrl: null, ratingAvg: 0,
      ratingCount: 0, tracks: [{ kind: 'PET', petSpecies }],
    });
    db.doctorProfile.findMany.mockResolvedValue([
      profile('macaw-doctor', ['bird_blue_gold_macaw']),
      profile('legacy-doctor', ['bird']),
      profile('pigeon-doctor', ['bird_rock_pigeon']),
    ]);
    db.providerServiceOffering.findMany.mockResolvedValue(
      [
        { id: 'macaw-doctor', species: ['bird_blue_gold_macaw'] },
        { id: 'legacy-doctor', species: ['bird_rock_pigeon'] },
        { id: 'pigeon-doctor', species: ['bird_rock_pigeon'] },
      ].map(({ id, species }) => ({
        id, providerId: id, title: 'Consultation', priceBdt: 500, durationMinutes: 20,
        species, catalogId: null,
      })),
    );
    db.serviceCatalogItem.findMany.mockResolvedValue([]);
    const result = await discoverDoctorServices('bird_blue_gold_macaw', 'ONLINE_CONSULTATION');
    expect(db.doctorProfile.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        tracks: { some: { kind: 'PET', status: 'ACTIVE', petSpecies: { has: 'bird_blue_gold_macaw' } } },
      }),
    }));
    expect(result.items.map(item => item.doctorId)).toEqual(['macaw-doctor']);
  });

  it('finds general bird catalog services and excludes other named species', async () => {
    db.serviceCatalogItem.findMany.mockResolvedValue([
      { id: 'general', titleBn: 'পরামর্শ', category: 'CONSULTATION', species: ['pet', 'bird'] },
      { id: 'pigeon', titleBn: 'কবুতর', category: 'CONSULTATION', species: ['pet', 'bird_rock_pigeon'] },
    ]);
    expect(await discoverDoctorCatalog('bird_blue_gold_macaw', 'ONLINE_CONSULTATION'))
      .toEqual([{ id: 'general', titleBn: 'পরামর্শ', category: 'CONSULTATION' }]);
  });

  it('groups each doctor once and adds home visits only within the approved radius', async () => {
    const profile = (id: string) => ({
      id, displayName: id, degree: 'DVM', profilePhotoUrl: null, ratingAvg: 0,
      ratingCount: 0, tracks: [{ kind: 'PET', petSpecies: ['bird_blue_gold_macaw'] }],
    });
    db.doctorProfile.findMany.mockImplementation(async () => [profile('near'), profile('far')]);
    db.doctorServiceBase.findMany.mockResolvedValue([
      { doctorProfileId: 'near', areaId: 'area', latitude: 23.8, longitude: 90.4, radiusKm: 2 },
      { doctorProfileId: 'far', areaId: 'area', latitude: 24.8, longitude: 90.4, radiusKm: 2 },
    ]);
    db.providerServiceOffering.findMany.mockImplementation(async ({ where }: { where: { mode: string } }) =>
      ['near', 'far'].map(id => ({
        id: id + where.mode, providerId: id, title: 'Consultation', priceBdt: 500,
        durationMinutes: 20, species: ['bird_blue_gold_macaw'], catalogId: null,
      })));
    db.serviceCatalogItem.findMany.mockResolvedValue([]);
    const noLocation = await discoverDoctorProviders('bird_blue_gold_macaw');
    expect(noLocation.locationRequiredForHome).toBe(true);
    expect(noLocation.doctors.map(d => d.modes.map(m => m.mode))).toEqual([
      ['ONLINE_CONSULTATION', 'CLINIC_VISIT'], ['ONLINE_CONSULTATION', 'CLINIC_VISIT'],
    ]);
    const nearby = await discoverDoctorProviders('bird_blue_gold_macaw', 'area', 23.8, 90.4);
    expect(nearby.doctors.find(d => d.doctorId === 'near')?.modes.map(m => m.mode))
      .toEqual(['ONLINE_CONSULTATION', 'HOME_VISIT', 'CLINIC_VISIT']);
    expect(nearby.doctors.find(d => d.doctorId === 'far')?.modes.map(m => m.mode))
      .toEqual(['ONLINE_CONSULTATION', 'CLINIC_VISIT']);
  });
});
