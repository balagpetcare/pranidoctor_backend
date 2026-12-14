import { describe, expect, it } from 'vitest';
import { computePreWeaning, computeRequirement, completeCoefficients, DRAFT_COEFFICIENTS, validateCoefficients, type RequirementCoefficients } from './index.js';
import { classifyIngredient } from './adapter.js';
import { generatePreWeaningPlan, generateRationOptions, validateCustomIngredients, type FeedStore } from '../service/feed-formulation.service.js';

const C = DRAFT_COEFFICIENTS;

describe('new physiological groups', () => {
  it('draft coefficients are valid', () => {
    expect(validateCoefficients(C)).toEqual([]);
  });
  it('dry non-pregnant cow: maintenance only, no pregnancy add-on even if a gestation day is sent', () => {
    const r = computeRequirement({ purpose: 'DRY_OPEN', breedGroup: 'CROSSBRED', bodyWeightKg: 350, gestationDay: 250 }, C);
    expect(r.breakdown.mePregnancyMj).toBe(0);
    expect(r.breakdown.meMilkMj).toBe(0);
    expect(r.breakdown.adgKg).toBe(0);
    expect(r.requirement.minimums.cp).toBeGreaterThanOrEqual(9);
  });
  it('pregnant cow needs more energy than a dry open cow of the same weight', () => {
    const open = computeRequirement({ purpose: 'DRY_OPEN', breedGroup: 'CROSSBRED', bodyWeightKg: 350 }, C);
    const preg = computeRequirement({ purpose: 'DRY_PREGNANT', breedGroup: 'CROSSBRED', bodyWeightKg: 350, gestationDay: 250 }, C);
    expect(preg.breakdown.meTotalMj).toBeGreaterThan(open.breakdown.meTotalMj);
  });
  it('heifer: growth target is capped and age sets a protein floor', () => {
    const r = computeRequirement({ purpose: 'HEIFER', breedGroup: 'CROSSBRED', bodyWeightKg: 120, ageMonths: 8, targetAdgKg: 1.5 }, C);
    expect(r.breakdown.adgKg).toBe(0.6);
    expect(r.warnings.some((w) => w.code === 'ADG_CAPPED')).toBe(true);
    expect(r.requirement.minimums.cp).toBeGreaterThanOrEqual(14);
  });
  it('a stored set from before these groups is completed from the defaults', () => {
    const old = JSON.parse(JSON.stringify(C)) as RequirementCoefficients;
    for (const k of ['dmiCapPercentBw', 'adgCap', 'adgDefault', 'roughageMin', 'roughageMax', 'ndfMin', 'cpFloor'] as const) {
      delete (old[k] as Record<string, unknown>).DRY_OPEN;
      delete (old[k] as Record<string, unknown>).HEIFER;
    }
    delete (old as Partial<RequirementCoefficients>).preWeaning;
    expect(validateCoefficients(old).length).toBeGreaterThan(0);
    expect(validateCoefficients(completeCoefficients(old))).toEqual([]);
  });
});

describe('pre-weaning schedule', () => {
  const at = (ageDays: number, bw = 30) => computePreWeaning({ ageDays, bodyWeightKg: bw }, C);
  it('day 0: colostrum, first feed within hours, no starter', () => {
    const p = at(0);
    expect(p.phase).toBe('COLOSTRUM');
    expect(p.milk.kind).toBe('COLOSTRUM');
    expect(p.milk.litersPerDay).toBeCloseTo(3, 1);
    expect(p.milk.firstFeedLiters).toBeCloseTo(1.5, 1);
    expect(p.starter.asFedKgPerDay).toBe(0);
    expect(p.starter.requirement).toBeNull();
  });
  it('10–15 day old calf: whole milk, no starter yet before day 7 rule, small starter after', () => {
    const p5 = at(5);
    expect(p5.phase).toBe('MILK_AND_STARTER');
    expect(p5.milk.litersPerDay).toBeCloseTo(3, 1);
    expect(p5.starter.asFedKgPerDay).toBe(0);
    const p12 = at(12);
    expect(p12.starter.asFedKgPerDay).toBeCloseTo(0.09, 2);
    expect(p12.milk.feedsPerDay).toBe(3);
    expect(p12.starter.requirement?.minimums.cp).toBe(18);
  });
  it('milk is capped in litres and halves in the weaning taper', () => {
    expect(at(30, 80).milk.litersPerDay).toBe(6);
    const taper = at(66, 40);
    expect(taper.phase).toBe('WEANING_TAPER');
    expect(taper.milk.litersPerDay).toBeCloseTo(2, 1);
  });
  it('after weaning the calf is sent to the ration section', () => {
    const p = at(100, 70);
    expect(p.phase).toBe('WEANED');
    expect(p.milk.litersPerDay).toBe(0);
    expect(p.notes.join(' ')).toContain('৩ মাসের বেশি');
  });
  it('rejects impossible input', () => {
    expect(() => at(-1)).toThrow();
    expect(() => at(10, 3)).toThrow();
  });
});

const rec = (code: string, o: Record<string, unknown>) => ({ ingredientCode: code, nameBn: code, ...o });
const RECORDS = [
  rec('BD_DCP', { dmPercent: 98, caPercent: 22, pPercent: 18, avgPriceBdtPerKg: 110 }),
  rec('BD_MAIZE_BROKEN', { dmPercent: 88, cpPercent: 9, tdnPercent: 82, ndfPercent: 12, meValueMjPerKg: 13, caPercent: 0.1, pPercent: 0.3 }),
  rec('BD_SOYBEAN_MEAL', { dmPercent: 88, cpPercent: 50, tdnPercent: 84, ndfPercent: 14, meValueMjPerKg: 13.3, caPercent: 0.4, pPercent: 0.7 }),
  rec('BD_NAPIER_GRASS', { dmPercent: 18, cpPercent: 9, tdnPercent: 55, ndfPercent: 70, meValueMjPerKg: 8, caPercent: 0.4, pPercent: 0.3 }),
];
const store: FeedStore = {
  getActiveCoefficients: async () => C,
  listIngredientRecords: async () => RECORDS as never,
  listMainPrices: async () => [
    { code: 'BD_MAIZE_BROKEN', priceTkPerKg: 38.8, confirmedAt: '2026-11-17', approved: true },
    { code: 'BD_SOYBEAN_MEAL', priceTkPerKg: 66, confirmedAt: '2026-11-17', approved: true },
    { code: 'BD_NAPIER_GRASS', priceTkPerKg: 3, confirmedAt: '2026-11-17', approved: true },
  ],
};
const now = new Date('2026-11-17');

describe('calf starter and custom (company) feeds', () => {
  it('formulates a starter mix for a calf on starter', async () => {
    const r = await generatePreWeaningPlan(store, { ageDays: 45, bodyWeightKg: 40, ingredientCodes: ['BD_MAIZE_BROKEN', 'BD_SOYBEAN_MEAL'], milkPriceTkPerLiter: 60, now });
    if (!r.ok) throw new Error('expected ok');
    expect(r.plan.starter.asFedKgPerDay).toBeGreaterThan(0.5);
    expect(r.starterRations?.rations[0]?.result.status).toBe('OPTIMAL');
    expect(r.milkCostTkPerDay).toBeCloseTo(r.plan.milk.litersPerDay * 60, 1);
    // protein of the mix really meets the starter target
    const cp = r.starterRations!.rations[0]!.result.nutrients.find((n) => n.nutrient === 'cp')!;
    expect(cp.achieved).toBeGreaterThanOrEqual(18 - 0.01);
  });
  it('a newborn only gets the schedule (no starter rations)', async () => {
    const r = await generatePreWeaningPlan(store, { ageDays: 2, bodyWeightKg: 28, ingredientCodes: ['BD_MAIZE_BROKEN'], now });
    if (!r.ok) throw new Error('expected ok');
    expect(r.starterRations).toBeNull();
    expect(r.plan.phase).toBe('TRANSITION');
  });
  it('forage-only ingredients cannot make a starter (reported, not faked)', async () => {
    const r = await generatePreWeaningPlan(store, { ageDays: 45, bodyWeightKg: 40, ingredientCodes: ['BD_NAPIER_GRASS'], now });
    if (!r.ok) throw new Error('expected ok');
    expect(r.starterRations?.rations.every((t) => t.result.status !== 'OPTIMAL')).toBe(true);
  });
  it('validates custom ingredient values', () => {
    expect(validateCustomIngredients([{ code: 'CUSTOM_1', nameBn: 'X', kind: 'COMMERCIAL', dmPercent: 90, cpPercent: 18, tdnPercent: 70, priceTkPerKg: 55 }])).toEqual([]);
    expect(validateCustomIngredients([{ code: 'bad', nameBn: '', kind: 'OTHER', dmPercent: 5, cpPercent: 99, priceTkPerKg: -1 }]).length).toBeGreaterThanOrEqual(5);
  });
  it('a company feed added by the farmer is priced by him and used in the ration', async () => {
    const r = await generateRationOptions(store, {
      animal: { purpose: 'DAIRY', breedGroup: 'CROSSBRED', bodyWeightKg: 400, milkKgPerDay: 8 },
      ingredientCodes: ['BD_NAPIER_GRASS'],
      customIngredients: [{ code: 'CUSTOM_1', nameBn: 'কোম্পানির গরুর খাবার', kind: 'COMMERCIAL', dmPercent: 90, cpPercent: 20, tdnPercent: 72, ndfPercent: 30, caPercent: 0.9, pPercent: 0.6, priceTkPerKg: 50 }],
      now,
    });
    if (!r.ok) throw new Error('expected ok');
    expect(r.prices.sources.CUSTOM_1).toBe('FARMER_PRIVATE');
    const used = r.rations.rations[0]!.result.lines.map((l) => l.code);
    expect(used).toContain('CUSTOM_1');
  });
  it('a request with only a farmer-added feed is accepted', async () => {
    const r = await generateRationOptions(store, {
      animal: { purpose: 'DRY_OPEN', breedGroup: 'CROSSBRED', bodyWeightKg: 350 },
      ingredientCodes: [],
      customIngredients: [{ code: 'CUSTOM_1', nameBn: 'দানাদার', kind: 'COMMERCIAL', dmPercent: 90, cpPercent: 20, tdnPercent: 72, priceTkPerKg: 50 }],
      now,
    });
    expect(r.ok).toBe(true);
  });
  it('still rejects a request with nothing selected', async () => {
    const r = await generateRationOptions(store, { animal: { purpose: 'DAIRY', breedGroup: 'CROSSBRED', bodyWeightKg: 400, milkKgPerDay: 8 }, ingredientCodes: [], now });
    expect(r.ok).toBe(false);
  });
  it('classifies ingredients into picker groups', () => {
    expect(classifyIngredient('BD_NAPIER_GRASS', 20, 9, 65)).toBe('GREEN_FODDER');
    expect(classifyIngredient('BD_WHEAT_GRAIN', 87, 12.6, 13.9)).toBe('ENERGY_CONCENTRATE');
    expect(classifyIngredient('BD_MAIZE_BRAN', '88.7', '11.9', '44.2')).toBe('BYPRODUCT');
    expect(typeof classifyIngredient('UNKNOWN_X', 90, 40, 20)).toBe('string');
  });
});
