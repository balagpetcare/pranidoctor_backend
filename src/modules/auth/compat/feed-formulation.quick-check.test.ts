import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  analyze: vi.fn(),
  options: vi.fn(),
  records: vi.fn(),
  library: vi.fn(),
  weight: vi.fn(),
}));
vi.mock('../../../legacy/web/lib/mobile-auth/guard.js', () => ({ requireMobileCustomer: mocks.auth }));
vi.mock('../../../shared/database/prisma.js', () => ({ getPrisma: () => ({}) }));
vi.mock('../../animal-weight/index.js', () => ({
  createPrismaWeightStore: () => ({}),
  gateWeight: mocks.weight,
  projectedWeight: (projected: number | undefined, confirmed: number) => projected ?? confirmed,
}));
vi.mock('../../feed-formulation/service/farm-library.js', () => ({
  loadFarmLibrary: mocks.library,
  farmListKey: () => 'feed.farm-list:x',
  knownCatalogueCodes: vi.fn(),
  linesOutsideLibrary: vi.fn(),
}));
vi.mock('../../feed-formulation/service/feed-store.prisma.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../feed-formulation/service/feed-store.prisma.js')>()),
  createPrismaFeedStore: () => ({ listIngredientRecords: mocks.records }),
}));
vi.mock('../../feed-formulation/service/feed-formulation.service.js', () => ({
  analyzeFarmRation: mocks.analyze,
  generateRationOptions: mocks.options,
}));

import { handleQuickAnalyze } from './feed-formulation.adapter.js';

const post = (body: unknown) =>
  new Request('http://local/api/mobile/feed/quick-check', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

const body = (over: Record<string, unknown> = {}) => ({
  animal: { purpose: 'FATTENING', breedGroup: 'CROSSBRED', bodyWeightKg: 250 },
  amounts: [
    { code: 'BRAN', asFedKgPerDay: 3 },
    { code: 'STRAW', asFedKgPerDay: 4 },
  ],
  ...over,
});

const analysis = {
  ok: true,
  coefficientVersion: 'v1',
  requirement: {},
  requirementWarnings: [],
  prices: {},
  analysis: {
    lines: [
      { code: 'BRAN', nameBn: 'ভুসি', asFedKgPerDay: 3, dmKg: 2.6, percentDm: 40, maxPercentDm: null, exceedsLimit: false },
      { code: 'STRAW', nameBn: 'খড়', asFedKgPerDay: 4, dmKg: 3.6, percentDm: 60, maxPercentDm: null, exceedsLimit: false },
    ],
    nutrients: [
      { nutrient: 'cp', achieved: 9, min: 12, max: 18, status: 'BELOW_MIN' },
      { nutrient: 'tdn', achieved: 60, min: 55, max: 70, status: 'WITHIN_RANGE' },
    ],
    dmKgPerDay: 6.2,
    targetDmKgPerDay: 6.5,
    dmDifferenceKg: -0.3,
    roughagePercentDm: 58,
    roughageBelowMin: false,
    concentrateAboveMax: false,
    marketCostTkPerDay: 80,
  },
};

const option = {
  tier: 'BALANCED',
  margin: 0,
  qualified: true,
  withinBudget: true,
  sameAsEconomy: false,
  pros: [],
  cons: [],
  meals: null,
  safety: { blocked: false, blockReasonsBn: [] },
  notices: [],
  unmetBn: [],
  result: {
    status: 'OPTIMAL',
    lines: [
      { code: 'BRAN', nameBn: 'ভুসি', klass: 'BYPRODUCT', asFedKg: 2.5, dmKg: 2.2, costTk: 60, marketValueTk: 60, source: 'PURCHASED', percentDm: 40 },
      { code: 'KHOLI', nameBn: 'খৈল', klass: 'PROTEIN_CONCENTRATE', asFedKg: 1.5, dmKg: 1.3, costTk: 40, marketValueTk: 40, source: 'PURCHASED', percentDm: 40 },
    ],
    totals: { dmKg: 7, asFedKg: 8, costTk: 120, marketValueTk: 120, costPerKgDmTk: 10 },
    purchases: [],
    nutrients: [{ nutrient: 'cp', achieved: 13, min: 12, max: 18, status: 'met' }],
    shortfalls: [],
    roughagePercentDm: 55,
    warnings: [],
  },
};

describe('quick ration check for an animal that is not on the farm', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.auth.mockResolvedValue({ ok: true, ctx: { customerProfileId: 'c1' } });
    mocks.analyze.mockResolvedValue(analysis);
    mocks.options.mockResolvedValue({ ok: true, rations: { rations: [option] } });
    mocks.records.mockResolvedValue([{ ingredientCode: 'BRAN' }, { ingredientCode: 'KHOLI' }]);
  });

  it('checks the ration without a saved animal, a weight gate or a farm library', async () => {
    const response = await handleQuickAnalyze(post(body({ includeSuggestions: true })));
    expect(response.status).toBe(200);
    const out = (await response.json()).data;
    expect(out.ok).toBe(true);
    expect(out.recorded).toBe(false);
    expect(out.quick).toBe(true);
    expect(out.belowCount).toBe(1);
    expect(out.changes[0].tier).toBe('BALANCED');
    expect(mocks.weight).not.toHaveBeenCalled();
    expect(mocks.analyze.mock.calls[0][1].animal.bodyWeightKg).toBe(250);
  });

  it('suggests from the whole catalogue, not the farm list', async () => {
    await handleQuickAnalyze(post(body({ includeSuggestions: true })));
    expect(mocks.options.mock.calls[0][1].ingredientCodes).toEqual(['BRAN', 'KHOLI']);
  });

  it('keeps the suggestion to the feeds already written when asked', async () => {
    await handleQuickAnalyze(post(body({ includeSuggestions: true, suggestFrom: 'CURRENT' })));
    expect(mocks.options.mock.calls[0][1].ingredientCodes).toEqual(['BRAN', 'STRAW']);
  });

  it('needs a weight, because nothing is stored for this animal', async () => {
    expect((await handleQuickAnalyze(post(body({ animal: { purpose: 'FATTENING', breedGroup: 'CROSSBRED' } })))).status).toBe(422);
    expect((await handleQuickAnalyze(post(body({ amounts: [] })))).status).toBe(422);
    expect((await handleQuickAnalyze(post(body({ animal: { purpose: 'FATTENING', breedGroup: 'CROSSBRED', bodyWeightKg: 250 }, amounts: [{ code: 'BRAN', asFedKgPerDay: 0 }] })))).status).toBe(422);
  });
});
