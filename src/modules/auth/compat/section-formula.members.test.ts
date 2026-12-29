import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  prisma: {
    farm: { findFirst: vi.fn() },
    animal: { findMany: vi.fn(), count: vi.fn(), findFirst: vi.fn() },
    setting: { findUnique: vi.fn(), upsert: vi.fn() },
    milkRecord: { findMany: vi.fn() },
    farmFeedStock: { findMany: vi.fn() },
  },
  milk: vi.fn(),
  repro: vi.fn(),
  gate: vi.fn(),
  eligible: vi.fn(),
  weights: { listConfirmed: vi.fn() },
  farmLib: vi.fn(),
  options: vi.fn(),
  prices: vi.fn(),
}));
vi.mock('../../../legacy/web/lib/mobile-auth/guard.js', () => ({ requireMobileCustomer: mocks.auth }));
vi.mock('../../../shared/database/prisma.js', () => ({ getPrisma: () => mocks.prisma }));
vi.mock('../../animal-weight/index.js', () => ({
  createPrismaWeightStore: () => mocks.weights,
  gateWeight: mocks.gate,
}));
vi.mock('../../farm-ops/formula-eligibility.js', () => ({ eligibleFormulaAnimals: mocks.eligible }));
vi.mock('./milk-calf.adapter.js', () => ({ loadMilkCalves: mocks.milk }));
vi.mock('../../farm-ops/reproduction.service.js', () => ({ loadReproductiveStates: mocks.repro }));
vi.mock('../../feed-formulation/service/farm-library.js', () => ({
  loadFarmLibrary: mocks.farmLib,
  farmListKey: () => 'feed.farm-list:x',
  knownCatalogueCodes: vi.fn(),
  linesOutsideLibrary: vi.fn(),
}));
vi.mock('../../feed-formulation/service/feed-store.prisma.js', () => ({
  createPrismaFeedStore: () => ({ listIngredientRecords: vi.fn(), listMainPrices: vi.fn() }),
}));
vi.mock('../../feed-formulation/service/feed-price.service.js', () => ({ loadFeedPrices: mocks.prices }));
vi.mock('../../feed-formulation/service/feed-formulation.service.js', () => ({
  generateRationOptions: mocks.options,
  analyzeFarmRation: vi.fn(),
}));

import {
  checkAnimalReadiness,
  handleFarmFeedPlan,
  handleGetSectionFormula,
  MIX_GROUPS,
} from './section-formula.adapter.js';

const get = (query: string) => new Request(`http://local/api/mobile/feed/section-formula?${query}`);
const animal = (over: Record<string, unknown> = {}) => ({
  id: 'a1',
  name: 'লালি',
  tagNumber: 'BD-0021',
  sex: 'FEMALE',
  stage: 'FATTENING',
  dateOfBirth: new Date(Date.now() - 400 * 86_400_000),
  breed: { labelBn: 'ফ্রিজিয়ান ক্রস' },
  photos: [],
  ...over,
});

describe('section members (ধাপ ১.১)', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.auth.mockResolvedValue({ ok: true, ctx: { customerProfileId: 'c1' } });
    mocks.prisma.farm.findFirst.mockResolvedValue({ id: 'f1', name: 'খামার' });
    mocks.prisma.animal.findMany.mockResolvedValue([animal()]);
    mocks.prisma.setting.findUnique.mockResolvedValue(null);
    mocks.repro.mockResolvedValue(new Map());
    mocks.weights.listConfirmed.mockResolvedValue([
      { id: 'w1', kg: 250, source: 'KNOWN', measuredAt: new Date('2026-12-01T00:00:00Z') },
    ]);
    mocks.gate.mockResolvedValue({ ok: true, weight: { kg: 250 } });
    mocks.milk.mockResolvedValue({ calves: [], ids: new Set(), totals: {} });
    mocks.farmLib.mockResolvedValue({ codes: new Set(), list: {} });
  });

  it('lists the animals of the group with a ready flag and their latest weight', async () => {
    const response = await handleGetSectionFormula(get('farmId=f1&group=FATTENING&members=1'));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.data.group).toBe('FATTENING');
    expect(body.data.headCount).toBe(1);
    expect(body.data.inMixCount).toBe(1);
    expect(body.data.members[0]).toMatchObject({
      animalId: 'a1',
      name: 'লালি',
      tagNumber: 'BD-0021',
      photoUrl: null,
      sex: 'FEMALE',
      stage: 'FATTENING',
      breedBn: 'ফ্রিজিয়ান ক্রস',
      weightKg: 250,
      weightOn: '2026-12-01',
      ready: true,
      reasonBn: null,
      action: null,
    });
    expect(typeof body.data.members[0].ageMonths).toBe('number');
  });

  it('refuses another farm and a missing group', async () => {
    expect((await handleGetSectionFormula(get('group=FATTENING&members=1'))).status).toBe(422);
    mocks.prisma.farm.findFirst.mockResolvedValue(null);
    expect((await handleGetSectionFormula(get('farmId=f9&group=FATTENING&members=1'))).status).toBe(
      404
    );
  });

  it('says what is missing instead of pretending the animal is ready', async () => {
    mocks.gate.mockResolvedValue({
      ok: false,
      code: 'WEIGHT_REQUIRED',
      messageBn: 'ওজন দরকার।',
      httpStatus: 409,
    });
    mocks.weights.listConfirmed.mockResolvedValue([]);
    const body = await (await handleGetSectionFormula(get('farmId=f1&group=FATTENING&members=1'))).json();
    expect(body.data.members[0]).toMatchObject({
      ready: false,
      reasonBn: 'ওজন দরকার।',
      action: 'WEIGH',
      weightKg: null,
      weightOn: null,
    });
  });

  it('keeps a calf that still drinks milk in its own list', async () => {
    mocks.prisma.animal.findMany.mockResolvedValue([
      animal({ id: 'c1', stage: 'CALF' }),
      animal({ id: 'c2', stage: 'CALF' }),
    ]);
    mocks.milk.mockResolvedValue({
      calves: [
        { animalId: 'c1', label: 'BC-1', photoUrl: null, ageDays: 40, weightKg: 55.5, litersPerDay: 4, starterKgPerDay: 0.5, weanDate: null },
      ],
      ids: new Set(['c1']),
      totals: {},
    });
    const body = await (await handleGetSectionFormula(get('farmId=f1&group=CALF&members=1'))).json();
    expect(body.data.members.map((m: { animalId: string }) => m.animalId)).toEqual(['c2']);
    expect(body.data.milkCalves[0]).toMatchObject({ animalId: 'c1', litersPerDay: 4 });
  });
});

describe('the one readiness check shared by the list and the mix', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.gate.mockResolvedValue({ ok: true, weight: { kg: 250 } });
  });

  it('asks for the pregnancy facts of a dry cow', async () => {
    const r = await checkAnimalReadiness({
      customerId: 'c1',
      animalId: 'a1',
      stage: 'DRY',
      repro: undefined,
      weights: mocks.weights,
    });
    expect(r).toMatchObject({ ok: false, action: 'PREGNANCY' });
    expect(mocks.gate).not.toHaveBeenCalled();
  });

  it('asks for a conception date and then for a weight', async () => {
    expect(
      await checkAnimalReadiness({
        customerId: 'c1',
        animalId: 'a1',
        stage: 'DRY',
        repro: { pregnant: true, conceptionDate: null },
        weights: mocks.weights,
      })
    ).toMatchObject({ ok: false, action: 'PREGNANCY' });
    const ready = await checkAnimalReadiness({
      customerId: 'c1',
      animalId: 'a1',
      stage: 'DRY',
      repro: { pregnant: true, conceptionDate: '2026-11-01' },
      weights: mocks.weights,
    });
    expect(ready).toMatchObject({ ok: true, purpose: 'DRY_PREGNANT', weightKg: 250 });
    if (ready.ok) expect(ready.gestationDay).toBeGreaterThan(0);
    mocks.gate.mockResolvedValue({ ok: false, httpStatus: 409, code: 'WEIGHT_STALE', messageBn: 'ওজন পুরোনো।' });
    expect(
      await checkAnimalReadiness({
        customerId: 'c1',
        animalId: 'a1',
        stage: 'HEIFER',
        repro: undefined,
        weights: mocks.weights,
      })
    ).toMatchObject({ ok: false, action: 'WEIGH' });
  });

  it('refuses a stage the mix cannot feed', async () => {
    expect(
      await checkAnimalReadiness({
        customerId: 'c1',
        animalId: 'a1',
        stage: 'BREEDING_BULL',
        repro: undefined,
        weights: mocks.weights,
      })
    ).toMatchObject({ ok: false, action: 'STAGE' });
  });

  it('names every group in Bengali', () => {
    expect(MIX_GROUPS.CALF.labelBn).toBe('বাছুর');
    expect(MIX_GROUPS.HEIFER.labelBn).toBe('বকনা');
    expect(MIX_GROUPS.GROWING.labelBn).toBe('বাড়ন্ত এঁড়ে');
    expect(MIX_GROUPS.FATTENING.labelBn).toBe('মোটাতাজা');
    expect(MIX_GROUPS.DAIRY.labelBn).toBe('দুধের ও গাভিন গাই');
  });
});

describe('farm feed plan totals (ধাপ ১.৭)', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.auth.mockResolvedValue({ ok: true, ctx: { customerProfileId: 'c1' } });
    mocks.prisma.farm.findFirst.mockResolvedValue({ id: 'f1', name: 'খামার' });
    mocks.prisma.animal.findMany.mockResolvedValue([
      animal({ id: 'a1', stage: 'FATTENING' }),
      animal({ id: 'a2', stage: 'FATTENING' }),
      animal({ id: 'a3', stage: 'HEIFER' }),
    ]);
    mocks.prisma.farmFeedStock.findMany.mockResolvedValue([]);
    mocks.prisma.setting.findUnique.mockResolvedValue(null);
    mocks.milk.mockResolvedValue({ calves: [], ids: new Set(), totals: { count: 0 } });
    mocks.farmLib.mockResolvedValue({ codes: new Set(['BRAN']), list: {} });
    mocks.prices.mockResolvedValue(new Map());
    mocks.eligible.mockImplementation(async (_c: string, _f: string, stages: string[]) =>
      new Set(stages.includes('FATTENING') ? ['a1'] : [])
    );
  });

  it('counts every staged animal and the ones a saved mix covers', async () => {
    const body = await (
      await handleFarmFeedPlan(new Request('http://local/api/mobile/feed/farm-plan?farmId=f1'))
    ).json();
    expect(body.data.totals).toMatchObject({ animals: 3, coveredAnimals: 1 });
    expect(body.data.totals.uncoveredAnimals).toBe(2);
    expect(body.data.groups.find((g: { group: string }) => g.group === 'FATTENING')).toMatchObject({
      headCount: 2,
      coveredAnimals: 1,
    });
    expect(
      body.data.groups.find((g: { group: string }) => g.group === 'HEIFER').coveredAnimals
    ).toBe(0);
  });

  it('refuses a farm that is not the caller and a missing farmId', async () => {
    expect(
      (await handleFarmFeedPlan(new Request('http://local/api/mobile/feed/farm-plan'))).status
    ).toBe(422);
    mocks.prisma.farm.findFirst.mockResolvedValue(null);
    expect(
      (
        await handleFarmFeedPlan(
          new Request('http://local/api/mobile/feed/farm-plan?farmId=f9')
        )
      ).status
    ).toBe(404);
  });
});
