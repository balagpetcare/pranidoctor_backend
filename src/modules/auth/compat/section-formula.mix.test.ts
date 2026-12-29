import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  prisma: {
    farm: { findFirst: vi.fn() },
    animal: { findMany: vi.fn() },
    setting: { findUnique: vi.fn(), upsert: vi.fn() },
    milkRecord: { findMany: vi.fn() },
  },
  milk: vi.fn(),
  repro: vi.fn(),
  gate: vi.fn(),
  weights: { listConfirmed: vi.fn() },
  farmLib: vi.fn(),
  options: vi.fn(),
  prices: vi.fn(),
  records: vi.fn(),
}));
vi.mock('../../../legacy/web/lib/mobile-auth/guard.js', () => ({ requireMobileCustomer: mocks.auth }));
vi.mock('../../../shared/database/prisma.js', () => ({ getPrisma: () => mocks.prisma }));
vi.mock('../../animal-weight/index.js', () => ({
  createPrismaWeightStore: () => mocks.weights,
  gateWeight: mocks.gate,
}));
vi.mock('../../farm-ops/formula-eligibility.js', () => ({ eligibleFormulaAnimals: vi.fn() }));
vi.mock('./milk-calf.adapter.js', () => ({ loadMilkCalves: mocks.milk }));
vi.mock('../../farm-ops/reproduction.service.js', () => ({ loadReproductiveStates: mocks.repro }));
vi.mock('../../feed-formulation/service/farm-library.js', () => ({
  loadFarmLibrary: mocks.farmLib,
  farmListKey: () => 'feed.farm-list:x',
  knownCatalogueCodes: vi.fn(),
  linesOutsideLibrary: vi.fn(),
}));
vi.mock('../../feed-formulation/service/feed-store.prisma.js', () => ({
  createPrismaFeedStore: () => ({ listIngredientRecords: mocks.records, listMainPrices: vi.fn() }),
}));
vi.mock('../../feed-formulation/service/feed-price.service.js', () => ({ loadFeedPrices: mocks.prices }));
vi.mock('../../feed-formulation/service/feed-formulation.service.js', () => ({
  generateRationOptions: mocks.options,
  analyzeFarmRation: vi.fn(),
}));

import { handleSectionFormula } from './section-formula.adapter.js';

const TIERS = ['ECONOMY', 'BALANCED', 'HIGH'] as const;

const post = (body: unknown) =>
  new Request('http://local/api/mobile/feed/section-formula', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
const animal = (id: string, tag: string, stage = 'FATTENING') => ({
  id,
  name: tag,
  tagNumber: tag,
  stage,
  dateOfBirth: new Date(Date.now() - 500 * 86_400_000),
});
const line = (code: string, klass: string, asFedKg: number) => ({
  code,
  nameBn: code,
  klass,
  asFedKg,
  dmKg: asFedKg * 0.88,
  costTk: 10,
  marketValueTk: 10,
  source: 'PURCHASED',
  percentDm: 20,
});
const tierRation = (lines: ReturnType<typeof line>[], tier = 'BALANCED') => ({
  tier,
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
    lines,
    totals: { dmKg: 5, asFedKg: 6, costTk: 100, marketValueTk: 100, costPerKgDmTk: 20 },
    purchases: [],
    nutrients: [{ nutrient: 'cp', achieved: 12, min: 10, status: 'met', enforced: true }],
    shortfalls: [],
    roughagePercentDm: 40,
    warnings: [],
  },
});

describe('section mix: excluded animals, params and farFromMix (ধাপ ১.২–১.৩)', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.auth.mockResolvedValue({ ok: true, ctx: { customerProfileId: 'c1' } });
    mocks.prisma.farm.findFirst.mockResolvedValue({ id: 'f1', name: 'খামার' });
    mocks.prisma.animal.findMany.mockResolvedValue([
      animal('a1', 'A1'),
      animal('a2', 'A2'),
      animal('a3', 'A3'),
    ]);
    mocks.prisma.milkRecord.findMany.mockResolvedValue([]);
    mocks.prisma.setting.findUnique.mockResolvedValue(null);
    mocks.repro.mockResolvedValue(new Map());
    mocks.gate.mockResolvedValue({ ok: true, weight: { kg: 250 } });
    mocks.milk.mockResolvedValue({ calves: [], ids: new Set(), totals: {} });
    mocks.farmLib.mockResolvedValue({
      codes: new Set(['BRAN', 'GRASS', 'MAIZE']),
      list: { custom: [], unavailable: [], prices: {}, preferred: [], limited: [] },
    });
    mocks.records.mockResolvedValue([{ ingredientCode: 'BRAN', nameBn: 'ভুসি' }]);
    mocks.prices.mockResolvedValue(new Map([['BRAN', { price: 30, source: 'MAIN' }]]));
  });

  it('leaves the excluded animal out of the mix with its own reason and keeps it in params', async () => {
    mocks.options.mockResolvedValue({
      ok: true,
      rations: {
        rations: TIERS.map((t) =>
          tierRation([line('GRASS', 'GREEN_FODDER', 8), line('BRAN', 'BYPRODUCT', 4)], t)
        ),
      },
    });
    const response = await handleSectionFormula(
      post({ farmId: 'f1', group: 'FATTENING', excludeAnimalIds: ['a3'], save: true })
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.data.formula.animals.map((a: { animalId: string }) => a.animalId)).toEqual([
      'a1',
      'a2',
    ]);
    expect(body.data.skipped).toEqual([
      { animalId: 'a3', label: 'A3', messageBn: 'এবার বাদ রাখা হয়েছে।' },
    ]);
    expect(body.data.params).toMatchObject({ tier: 'BALANCED', excludeAnimalIds: ['a3'] });
    const savedCall = mocks.prisma.setting.upsert.mock.calls[0]![0];
    expect(savedCall.create.valueJson.params).toMatchObject({
      excludeAnimalIds: ['a3'],
      tier: 'BALANCED',
    });
    expect(body.data.formula.animals.every((a: { farFromMix: boolean }) => a.farFromMix === false)).toBe(
      true
    );
  });

  it('marks an animal whose own concentrate is far from the mix, using the existing limit', async () => {
    mocks.options.mockImplementation(async (_store: unknown, input: { animal: { bodyWeightKg: number } }) => ({
      ok: true,
      rations: {
        rations: TIERS.map((t) =>
          tierRation(
            input.animal.bodyWeightKg > 260
              ? [line('GRASS', 'GREEN_FODDER', 8), line('MAIZE', 'ENERGY_CONCENTRATE', 3)]
              : [
                  line('GRASS', 'GREEN_FODDER', 8),
                  line('BRAN', 'BYPRODUCT', 4),
                  line('KHOLI', 'PROTEIN_CONCENTRATE', 4),
                ],
            t
          )
        ),
      },
    }));
    mocks.gate.mockImplementation(async (_s: unknown, _c: string, id: string) => ({
      ok: true,
      weight: { kg: id === 'a2' ? 400 : 200 },
    }));
    const body = await (await handleSectionFormula(post({ farmId: 'f1', group: 'FATTENING' }))).json();
    const rows = Object.fromEntries(
      body.data.formula.animals.map((a: { animalId: string; farFromMix: boolean }) => [
        a.animalId,
        a.farFromMix,
      ])
    );
    expect(rows).toEqual({ a1: false, a2: true, a3: false });
  });

  it('keeps tier and target gain in params and refuses junk bodies', async () => {
    mocks.options.mockResolvedValue({
      ok: true,
      rations: {
        rations: TIERS.map((t) =>
          tierRation([line('GRASS', 'GREEN_FODDER', 8), line('BRAN', 'BYPRODUCT', 4)], t)
        ),
      },
    });
    const body = await (
      await handleSectionFormula(
        post({
          farmId: 'f1',
          group: 'FATTENING',
          tier: 'ECONOMY',
          targetAdgKg: 0.7,
          batchDays: 20,
        })
      )
    ).json();
    expect(body.data.params).toMatchObject({ tier: 'ECONOMY', targetAdgKg: 0.7, batchDays: 20 });
    expect((await handleSectionFormula(post({ farmId: 'f1', group: 'FATTENING', junk: 1 }))).status).toBe(
      422
    );
    expect(
      (await handleSectionFormula(post({ farmId: 'f1', group: 'FATTENING', excludeAnimalIds: ['x'.repeat(65)] })))
        .status
    ).toBe(422);
  });
});
