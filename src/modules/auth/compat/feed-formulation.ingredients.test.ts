import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  catalogue: vi.fn(),
  engine: vi.fn(),
  prices: vi.fn(),
}));
vi.mock('../../../legacy/web/lib/mobile-auth/guard.js', () => ({ requireMobileCustomer: mocks.auth }));
vi.mock('../../../shared/database/prisma.js', () => ({ getPrisma: () => ({}) }));
vi.mock('../../feed-formulation/service/feed-store.prisma.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../feed-formulation/service/feed-store.prisma.js')>()),
  createPrismaFeedStore: () => ({
    listCatalogueRecords: mocks.catalogue,
    listIngredientRecords: mocks.engine,
    listMainPrices: mocks.prices,
  }),
}));

import { handleIngredients } from './feed-formulation.adapter.js';

const get = () => new Request('http://local/api/mobile/feed/ingredients');

describe('the feed list the app caches', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.auth.mockResolvedValue({ ok: true, ctx: { customerProfileId: 'c1' } });
    mocks.prices.mockResolvedValue([]);
  });

  it('lists the whole catalogue, evidence-marked rows included, with every nutrient', async () => {
    mocks.catalogue.mockResolvedValue([
      {
        ingredientCode: 'BD_WHEAT_BRAN',
        nameBn: 'গমের ভুষি',
        localNamesBn: ['গমের ভুষি'],
        dmPercent: 88,
        cpPercent: 15.8,
        tdnPercent: 70,
        ndfPercent: 11,
        caPercent: 0.14,
        pPercent: 1.1,
        meValueMjPerKg: 10.4,
        verified: true,
      },
      { ingredientCode: 'LOCAL_MIX', nameBn: 'দেশি মিশ্রণ', dmPercent: 90, verified: false },
    ]);

    const out = (await (await handleIngredients(get())).json()).data.items;
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({
      code: 'BD_WHEAT_BRAN',
      ndfPercent: 11,
      caPercent: 0.14,
      pPercent: 1.1,
      meValueMjPerKg: 10.4,
      verified: true,
    });
    expect(out[1]).toMatchObject({ code: 'LOCAL_MIX', verified: false });
    // The optimiser still works off its own filtered list.
    expect(mocks.engine).not.toHaveBeenCalled();
  });
});
