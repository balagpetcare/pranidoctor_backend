import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const setting = { findUnique: vi.fn(), upsert: vi.fn() };
  const prisma = {
    setting,
    farmFeedStock: { findMany: vi.fn() },
    feedRationPlan: { findMany: vi.fn() },
    $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn({ setting })),
  };
  return {
    auth: vi.fn(),
    prisma,
    weight: vi.fn(),
    library: vi.fn(),
    analyze: vi.fn(),
    options: vi.fn(),
  };
});
vi.mock('../../../legacy/web/lib/mobile-auth/guard.js', () => ({ requireMobileCustomer: mocks.auth }));
vi.mock('../../../shared/database/prisma.js', () => ({ getPrisma: () => mocks.prisma }));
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
  createPrismaFeedStore: () => ({}),
}));
vi.mock('../../feed-formulation/service/feed-formulation.service.js', () => ({
  analyzeFarmRation: mocks.analyze,
  generateRationOptions: mocks.options,
}));

import { handleAnalyzeHistory, handleAnalyzeRation } from './feed-formulation.adapter.js';

const post = (body: unknown) =>
  new Request('http://local/api/mobile/feed/analyze', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
const get = (query = '') => new Request(`http://local/api/mobile/feed/analyze?${query}`);

const body = (over: Record<string, unknown> = {}) => ({
  livestockId: 'a1',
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
      { nutrient: 'ca', achieved: 1.2, min: 0.4, max: 0.8, status: 'ABOVE_MAX' },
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

const option = (cost: number, cpStatus: string) => ({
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
      { code: 'STRAW', nameBn: 'খড়', klass: 'DRY_ROUGHAGE', asFedKg: 4, dmKg: 3.6, costTk: 10, marketValueTk: 10, source: 'OWN', percentDm: 60 },
    ],
    totals: { dmKg: 7, asFedKg: 8, costTk: cost, marketValueTk: cost, costPerKgDmTk: 10 },
    purchases: [],
    nutrients: [{ nutrient: 'cp', achieved: 13, min: 12, max: 18, status: cpStatus }],
    shortfalls: [],
    roughagePercentDm: 55,
    warnings: [],
  },
});

describe('ration check: history, tiers and the CURRENT suggestion source (ধাপ ১.৫)', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.auth.mockResolvedValue({ ok: true, ctx: { customerProfileId: 'c1' } });
    mocks.weight.mockResolvedValue({ ok: true, weight: { kg: 250 } });
    mocks.library.mockResolvedValue({
      codes: new Set(['BRAN', 'STRAW', 'KHOLI']),
      list: { custom: [], unavailable: [], prices: {}, preferred: [], limited: [] },
    });
    mocks.prisma.setting.findUnique.mockResolvedValue(null);
    mocks.prisma.farmFeedStock.findMany.mockResolvedValue([]);
    mocks.prisma.feedRationPlan.findMany.mockResolvedValue([]);
    mocks.analyze.mockResolvedValue(analysis);
    mocks.options.mockResolvedValue({ ok: true, rations: { rations: [option(120, 'met')] } });
  });

  it('records the check in the farm history, newest first', async () => {
    const response = await handleAnalyzeRation(post(body({ record: true })));
    expect(response.status).toBe(200);
    const out = await response.json();
    expect(out.data).toMatchObject({ belowCount: 1, aboveCount: 1, recorded: true, suggestFrom: 'LIBRARY' });
    const written = mocks.prisma.setting.upsert.mock.calls[0]![0];
    expect(written.where.key).toBe('feed.ration-check:c1');
    const entry = written.create.valueJson.items[0];
    expect(entry).toMatchObject({ livestockId: 'a1', belowCount: 1, aboveCount: 1, dmKgPerDay: 6.2 });
    expect(entry.nutrients).toHaveLength(3);
    mocks.prisma.setting.findUnique.mockResolvedValue({ valueJson: written.create.valueJson });
    const history = await (await handleAnalyzeHistory(get('livestockId=a1'))).json();
    expect(history.data.items).toHaveLength(1);
    expect(history.data.total).toBe(1);
  });

  it('keeps only the latest 50 checks', async () => {
    const old = Array.from({ length: 60 }, (_, i) => ({ id: `x${i}`, at: '2026-01-01T00:00:00.000Z', livestockId: 'a1' }));
    mocks.prisma.setting.findUnique.mockResolvedValue({ valueJson: { items: old } });
    await handleAnalyzeRation(post(body({ record: true })));
    const written = mocks.prisma.setting.upsert.mock.calls[0]![0];
    expect(written.create.valueJson.items).toHaveLength(50);
    expect(written.create.valueJson.items[0].livestockId).toBe('a1');
    expect(written.create.valueJson.items[49].id).toBe('x48');
  });

  it('suggests from the feeds already given and returns per-tier cost and shortfalls', async () => {
    const out = await (
      await handleAnalyzeRation(post(body({ includeSuggestions: true, suggestFrom: 'CURRENT' })))
    ).json();
    const input = mocks.options.mock.calls[0]![1] as { ingredientCodes: string[] };
    expect(input.ingredientCodes).toEqual(['BRAN', 'STRAW']);
    expect(out.data.changes[0]).toMatchObject({ tier: 'BALANCED', costTkPerDay: 120, belowCount: 0 });
    const lines = out.data.changes[0].lines;
    expect(lines.find((l: { code: string }) => l.code === 'KHOLI')).toMatchObject({ nameBn: 'খৈল' });
    expect(lines.find((l: { code: string }) => l.code === 'BRAN')).toMatchObject({
      fromKgPerDay: 3,
      toKgPerDay: 2.5,
      nameBn: 'ভুসি',
    });
  });

  it('refuses a field it does not know, and a feed outside the farm library', async () => {
    expect((await handleAnalyzeRation(post(body({ junk: true })))).status).toBe(422);
    expect((await handleAnalyzeRation(post(body({ suggestFrom: 'SOMEWHERE' })))).status).toBe(422);
    expect((await handleAnalyzeRation(post(body({ amounts: [] })))).status).toBe(422);
    mocks.library.mockResolvedValue({
      codes: new Set(['BRAN']),
      list: { custom: [], unavailable: [], prices: {}, preferred: [], limited: [] },
    });
    const outside = await handleAnalyzeRation(post(body()));
    expect(outside.status).toBe(422);
    expect((await outside.json()).error.code).toBe('FEED_NOT_IN_LIBRARY');
  });
});
