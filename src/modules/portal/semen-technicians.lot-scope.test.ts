/**
 * A lot id from another technician is a 404, not a read.
 *
 * Every stock route on the technician phone is keyed by a lot id the app was given, so the only thing standing between
 * one technician's shelf and another's is the scope in the query. This pins that scope: the lookup carries the caller's
 * own technician profile, and a missing row is reported as not-found rather than as an empty lot.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  profileFindUnique: vi.fn(),
  lotFindFirst: vi.fn(),
  lotFindUnique: vi.fn(),
  movementFindMany: vi.fn(),
}));

vi.mock('../../shared/database/prisma.js', () => ({
  getPrisma: () => ({
    aiTechnicianProfile: { findUnique: mocks.profileFindUnique },
    technicianSemenInventory: { findFirst: mocks.lotFindFirst, findUnique: mocks.lotFindUnique },
    semenStockMovement: { findMany: mocks.movementFindMany },
  }),
}));

import { technicianLotDetail } from './semen-technicians.service.js';

beforeEach(() => {
  vi.resetAllMocks();
  mocks.profileFindUnique.mockResolvedValue({ id: 'tech-me' });
  mocks.lotFindFirst.mockResolvedValue(null);
});

describe('technicianLotDetail', () => {
  it('scopes the lot lookup to the caller and reports another technician’s lot as not found', async () => {
    const result = await technicianLotDetail('user-me', 'lot-of-someone-else');

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.status).toBe(404);
    expect(mocks.lotFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'lot-of-someone-else', aiTechnicianService: { aiTechnicianId: 'tech-me' } },
      }),
    );
  });

  it('refuses a caller with no technician profile instead of guessing one', async () => {
    mocks.profileFindUnique.mockResolvedValue(null);

    const result = await technicianLotDetail('user-me', 'lot-1');

    expect(result.ok).toBe(false);
    expect(mocks.lotFindFirst).not.toHaveBeenCalled();
  });
});
