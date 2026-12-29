import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  prisma: {
    farm: { findFirst: vi.fn() },
    setting: { findUnique: vi.fn() },
  },
  eligible: vi.fn(),
  analyze: vi.fn(),
}));
vi.mock('../../../legacy/web/lib/mobile-auth/guard.js', () => ({ requireMobileCustomer: mocks.auth }));
vi.mock('../../../shared/database/prisma.js', () => ({ getPrisma: () => mocks.prisma }));
vi.mock('../../farm-ops/formula-eligibility.js', () => ({ eligibleFormulaAnimals: mocks.eligible }));
vi.mock('../../animal-weight/index.js', () => ({
  createPrismaWeightStore: () => ({ listConfirmed: vi.fn() }),
  gateWeight: vi.fn(),
}));
vi.mock('./milk-calf.adapter.js', () => ({ loadMilkCalves: vi.fn() }));
vi.mock('../../farm-ops/reproduction.service.js', () => ({ loadReproductiveStates: vi.fn() }));
vi.mock('../../feed-formulation/service/farm-library.js', () => ({
  loadFarmLibrary: vi.fn(),
  farmListKey: () => 'feed.farm-list:x',
  knownCatalogueCodes: vi.fn(),
  linesOutsideLibrary: vi.fn(),
}));
vi.mock('../../feed-formulation/service/feed-store.prisma.js', () => ({
  createPrismaFeedStore: () => ({ listIngredientRecords: vi.fn(), listMainPrices: vi.fn() }),
}));
vi.mock('../../feed-formulation/service/feed-price.service.js', () => ({ loadFeedPrices: vi.fn() }));
vi.mock('../../feed-formulation/service/feed-formulation.service.js', () => ({
  generateRationOptions: vi.fn(),
  analyzeFarmRation: mocks.analyze,
}));

import { handleSectionFormulaCheck } from './section-formula.adapter.js';

const get = (query: string) => new Request(`http://local/api/mobile/feed/section-formula/check?${query}`);

const saved = (over: Record<string, unknown> = {}) => ({
  tier: 'BALANCED',
  savedAt: '2026-12-20T00:00:00.000Z',
  params: { breedGroup: 'CROSSBRED' },
  detail: [
    { animalId: 'a1', label: 'A1', stage: 'FATTENING', weightKg: 250, purpose: 'FATTENING', milkKgPerDay: null },
    { animalId: 'a2', label: 'A2', stage: 'FATTENING', weightKg: 200, purpose: 'FATTENING', milkKgPerDay: null },
  ],
  formula: {
    mixKgPerDay: 8,
    mix: [
      { code: 'BRAN', nameBn: 'ভুসি', sharePercent: 60 },
      { code: 'KHOLI', nameBn: 'খৈল', sharePercent: 40 },
    ],
    animals: [
      { animalId: 'a1', mixKgPerDay: 4, roughage: [{ code: 'STRAW', nameBn: 'খড়', asFedKg: 3 }] },
      { animalId: 'a2', mixKgPerDay: 2, roughage: [{ code: 'STRAW', nameBn: 'খড়', asFedKg: 2 }] },
    ],
  },
  ...over,
});

const analysis = (nutrients: { nutrient: string; achieved: number | null; min: number | null; max: number | null; status: string }[]) => ({
  ok: true,
  analysis: {
    lines: [],
    nutrients,
    dmKgPerDay: 5,
    targetDmKgPerDay: 5.5,
    dmDifferenceKg: -0.5,
    roughagePercentDm: 45,
    roughageBelowMin: false,
    concentrateAboveMax: false,
    marketCostTkPerDay: 90,
  },
});

describe('group check (ধাপ ১.৪)', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.auth.mockResolvedValue({ ok: true, ctx: { customerProfileId: 'c1' } });
    mocks.prisma.farm.findFirst.mockResolvedValue({ id: 'f1', name: 'খামার' });
    mocks.prisma.setting.findUnique.mockResolvedValue({ valueJson: saved() });
    mocks.eligible.mockResolvedValue(new Set(['a1', 'a2']));
  });

  it('splits each animal share by the mix shares and adds its own roughage', async () => {
    mocks.analyze.mockResolvedValue(
      analysis([
        { nutrient: 'cp', achieved: 12, min: 10, max: 16, status: 'WITHIN_RANGE' },
        { nutrient: 'tdn', achieved: 60, min: 65, max: 75, status: 'BELOW_MIN' },
      ])
    );
    const body = await (
      await handleSectionFormulaCheck(get('farmId=f1&group=FATTENING'))
    ).json();
    expect(body.data.summary).toMatchObject({ animals: 2, low: 2, ok: 0, notChecked: 0 });
    const first = body.data.animals[0]!;
    expect(first).toMatchObject({ animalId: 'a1', mixKgPerDay: 4, roughageKgPerDay: 3, status: 'LOW' });
    const amounts = mocks.analyze.mock.calls[0]![2] as { code: string; asFedKgPerDay: number }[];
    const byCode = Object.fromEntries(amounts.map((a) => [a.code, a.asFedKgPerDay]));
    expect(byCode).toEqual({ BRAN: 2.4, KHOLI: 1.6, STRAW: 3 });
    expect(first.reasonBn).toContain('কম');
  });

  it('never calls a nutrient OK when its data is missing', async () => {
    mocks.analyze.mockResolvedValue(
      analysis([
        { nutrient: 'cp', achieved: null, min: 10, max: 16, status: 'UNKNOWN' },
        { nutrient: 'ca', achieved: 0.6, min: 0.4, max: 0.8, status: 'WITHIN_RANGE' },
      ])
    );
    mocks.eligible.mockResolvedValue(new Set(['a1', 'a2']));
    const body = await (await handleSectionFormulaCheck(get('farmId=f1&group=FATTENING'))).json();
    expect(body.data.animals[0]!.status).toBe('NOT_CHECKED');
    expect(body.data.summary.notChecked).toBe(2);
    expect(body.data.groupAvg.find((g: { nutrient: string }) => g.nutrient === 'cp')).toMatchObject({
      avg: null,
      unknownCount: 2,
    });
  });

  it('asks for the mix first, and refuses another farm', async () => {
    mocks.prisma.setting.findUnique.mockResolvedValue(null);
    const none = await handleSectionFormulaCheck(get('farmId=f1&group=FATTENING'));
    expect(none.status).toBe(422);
    expect((await none.json()).error.code).toBe('MIX_NOT_SET');
    mocks.prisma.farm.findFirst.mockResolvedValue(null);
    expect((await handleSectionFormulaCheck(get('farmId=f9&group=FATTENING'))).status).toBe(404);
    expect((await handleSectionFormulaCheck(get('group=FATTENING'))).status).toBe(422);
  });

  it('leaves an animal out of the check when its inputs changed', async () => {
    mocks.eligible.mockResolvedValue(new Set(['a1']));
    mocks.analyze.mockResolvedValue(
      analysis([{ nutrient: 'cp', achieved: 12, min: 10, max: 16, status: 'WITHIN_RANGE' }])
    );
    const body = await (await handleSectionFormulaCheck(get('farmId=f1&group=FATTENING'))).json();
    const a2 = body.data.animals.find((x: { animalId: string }) => x.animalId === 'a2');
    expect(a2).toMatchObject({ status: 'NOT_CHECKED', belowCount: 0 });
    expect(a2.reasonBn).toContain('আবার হিসাব');
    expect(body.data.needsReview).toBe(false);
  });
});
