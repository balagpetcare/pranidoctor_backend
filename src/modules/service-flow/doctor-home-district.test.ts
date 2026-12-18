import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ doctorServiceBase: { findMany: vi.fn() } }));
vi.mock('../../shared/database/prisma.js', () => ({ getPrisma: () => db }));
import { doctorDistancesWithinRadius, withinDoctorRadius } from './doctor-home-coverage.js';

describe('district home coverage', () => {
  beforeEach(() => vi.resetAllMocks());
  it('uses only bases in the customer area chain', async () => {
    db.doctorServiceBase.findMany.mockResolvedValue([
      { doctorProfileId: 'd1', areaId: 'district1', latitude: 23.8, longitude: 90.4, radiusKm: 5 },
      { doctorProfileId: 'd1', areaId: 'district2', latitude: 23.8, longitude: 90.4, radiusKm: 5 },
    ]);
    expect((await doctorDistancesWithinRadius(['d1'], 23.8, 90.4, ['upazila', 'district2'])).has('d1')).toBe(true);
    expect((await doctorDistancesWithinRadius(['d1'], 23.8, 90.4, ['district3'])).has('d1')).toBe(false);
  });
  it('caps legacy coverage at 50 km and does not use legacy bases after district activation', async () => {
    const legacy = { doctorProfileId: 'd1', areaId: null, latitude: 23.8, longitude: 90.4, radiusKm: 100 };
    expect(withinDoctorRadius(legacy, 24.4, 90.4)).toBe(false);
    db.doctorServiceBase.findMany.mockResolvedValue([
      legacy, { doctorProfileId: 'd1', areaId: 'district1', latitude: 23.8, longitude: 90.4, radiusKm: 5 },
    ]);
    expect((await doctorDistancesWithinRadius(['d1'], 23.8, 90.4, ['district2'])).has('d1')).toBe(false);
  });
});
