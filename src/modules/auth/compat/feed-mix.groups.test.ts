import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  prisma: { farm: { findFirst: vi.fn() } },
}));
vi.mock('../../../legacy/web/lib/mobile-auth/guard.js', () => ({ requireMobileCustomer: mocks.auth }));
vi.mock('../../../shared/database/prisma.js', () => ({ getPrisma: () => mocks.prisma }));
vi.mock('../../farm-ops/formula-eligibility.js', () => ({ eligibleFormulaAnimals: vi.fn() }));
vi.mock('./section-formula.adapter.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./section-formula.adapter.js')>();
  return { ...actual, loadFarmLibrary: vi.fn() };
});
vi.mock('../../feed-formulation/service/farm-library.js', () => ({
  loadFarmLibrary: vi.fn(),
  farmListKey: () => 'feed.farm-list:x',
  knownCatalogueCodes: vi.fn(),
  linesOutsideLibrary: vi.fn(),
}));
vi.mock('../../feed-formulation/service/feed-price.service.js', () => ({ loadFeedPrices: vi.fn() }));

import { handleFeedMixPost } from './feed-mix.adapter.js';

const post = (body: unknown) =>
  new Request('http://local/api/mobile/feed/mix', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

describe('mix groups accept GROWING (ধাপ ১.৬)', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.auth.mockResolvedValue({ ok: true, ctx: { customerProfileId: 'c1' } });
    // null farm means the body passed the schema; a rejected group would stop at VALIDATION_ERROR instead.
    mocks.prisma.farm.findFirst.mockResolvedValue(null);
  });

  it('accepts the growing group for make and plan', async () => {
    for (const action of ['make', 'plan']) {
      const response = await handleFeedMixPost(
        post({ farmId: 'f1', action, group: 'GROWING', batchKg: 50 })
      );
      expect(response.status).toBe(404);
      expect((await response.json()).error.code).toBe('FARM_NOT_FOUND');
    }
  });

  it('still refuses a group that has no mix and a short batch', async () => {
    expect(
      (await handleFeedMixPost(post({ farmId: 'f1', action: 'make', group: 'GOATS', batchKg: 50 })))
        .status
    ).toBe(422);
    expect(
      (await handleFeedMixPost(post({ farmId: 'f1', action: 'make', group: 'CALF', batchKg: 1 })))
        .status
    ).toBe(422);
  });
});
