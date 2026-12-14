import { describe, expect, it } from 'vitest';
import {
  applyIngredientLimits, buildRationSet, computeRequirement, EMPTY_CONFIG, mergeCatalogue, toFormulationIngredients, validateProfile,
  type FeedIngredientRecord, type IngredientConfig,
} from './index.js';

const rec = (code: string, o: Partial<FeedIngredientRecord> & { dmPercent: number }): FeedIngredientRecord => ({ ingredientCode: code, nameBn: code, ...o });
const KB: FeedIngredientRecord[] = [
  rec('BD_DCP', { dmPercent: 98, caPercent: 22, pPercent: 18, avgPriceBdtPerKg: 110 }),
  rec('BD_RICE_STRAW', { dmPercent: 90, cpPercent: 3.5, tdnPercent: 45, ndfPercent: 75, caPercent: 0.2, pPercent: 0.08, meValueMjPerKg: 6.5, avgPriceBdtPerKg: 10 }),
  rec('BD_NAPIER_GRASS', { dmPercent: 22, cpPercent: 9, tdnPercent: 55, ndfPercent: 65, caPercent: 0.5, pPercent: 0.2, meValueMjPerKg: 8.5, avgPriceBdtPerKg: 3 }),
  rec('BD_WHEAT_BRAN', { dmPercent: 89, cpPercent: 16, tdnPercent: 70, ndfPercent: 42, caPercent: 0.12, pPercent: 1.0, meValueMjPerKg: 10.5, avgPriceBdtPerKg: 38 }),
  rec('BD_MAIZE_BROKEN', { dmPercent: 88, cpPercent: 9, tdnPercent: 82, ndfPercent: 12, caPercent: 0.03, pPercent: 0.3, meValueMjPerKg: 13, avgPriceBdtPerKg: 40 }),
  rec('BD_MUSTARD_CAKE', { dmPercent: 90, cpPercent: 34, tdnPercent: 72, ndfPercent: 28, caPercent: 0.7, pPercent: 1.0, meValueMjPerKg: 11.5, avgPriceBdtPerKg: 45 }),
];
const CODES = new Set(KB.map((k) => k.ingredientCode));
const cfg = (items: IngredientConfig['items']): IngredientConfig => ({ ...EMPTY_CONFIG, items });
const bull = { purpose: 'FATTENING', breedGroup: 'CROSSBRED', bodyWeightKg: 300, targetAdgKg: 1.0 } as const;

function maizeKg(config: IngredientConfig): number {
  const req = computeRequirement(bull);
  const { ingredients } = toFormulationIngredients(KB, { purpose: 'FATTENING' });
  const lim = applyIngredientLimits(ingredients, config, { purpose: 'FATTENING', dmIntakeKg: req.requirement.dmIntakeKg, bodyWeightKg: 300 }).ingredients;
  const s = buildRationSet(lim, req.requirement, 'FATTENING');
  return s.rations[2]!.result.lines.filter((l) => l.code === 'BD_MAIZE_BROKEN').reduce((a, l) => a + l.asFedKg, 0);
}

describe('ingredient limits reach the engine', () => {
  it('without limits the HIGH ration uses more than 0.9 kg maize (so the test below means something)', () => {
    expect(maizeKg(EMPTY_CONFIG)).toBeGreaterThan(0.9);
  });
  it('max kg per day is never exceeded', () => {
    expect(maizeKg(cfg({ BD_MAIZE_BROKEN: { code: 'BD_MAIZE_BROKEN', limits: { maxKgPerDay: 1 } } }))).toBeLessThanOrEqual(1.01);
  });
  it('max kg per 100 kg body weight is converted with the animal weight (0.2 × 3 = 0.6 kg)', () => {
    expect(maizeKg(cfg({ BD_MAIZE_BROKEN: { code: 'BD_MAIZE_BROKEN', limits: { maxKgPer100kgBw: 0.2 } } }))).toBeLessThanOrEqual(0.61);
  });
  it('a purpose-specific limit applies only to that purpose', () => {
    const c = cfg({ BD_MAIZE_BROKEN: { code: 'BD_MAIZE_BROKEN', limits: { byPurpose: { DAIRY: { maxKgPerDay: 0.5 } } } } });
    expect(maizeKg(c)).toBeGreaterThan(0.9);
  });
  it('the most restrictive of admin and built-in cap wins', () => {
    const [ing] = applyIngredientLimits(
      [{ code: 'X', nameBn: 'X', klass: 'ENERGY_CONCENTRATE', dmPercent: 90, priceTkPerKgAsFed: 10, composition: {}, maxPercentDm: 20 }],
      cfg({ X: { code: 'X', limits: { maxPercentDm: 30 } } }), { purpose: 'FATTENING', dmIntakeKg: 8 },
    ).ingredients;
    expect(ing!.maxPercentDm).toBe(20);
  });
  it('a minimum above the maximum is lowered to the maximum and reported', () => {
    const r = applyIngredientLimits(
      [{ code: 'X', nameBn: 'X', klass: 'ENERGY_CONCENTRATE', dmPercent: 90, priceTkPerKgAsFed: 10, composition: {}, maxPercentDm: 10 }],
      cfg({ X: { code: 'X', limits: { minPercentDm: 15 } } }), { purpose: 'FATTENING', dmIntakeKg: 8 },
    );
    expect(r.ingredients[0]!.minPercentDm).toBe(10);
    expect(r.notes).toHaveLength(1);
  });
});

describe('catalogue merge', () => {
  it('overrides nutrition, hides disabled items and adds admin items', () => {
    const merged = mergeCatalogue(KB, cfg({
      BD_WHEAT_BRAN: { code: 'BD_WHEAT_BRAN', composition: { cpPercent: 18 } },
      BD_MUSTARD_CAKE: { code: 'BD_MUSTARD_CAKE', status: 'DISABLED' },
      ADM_LENTIL_HUSK: { code: 'ADM_LENTIL_HUSK', custom: true, nameBn: 'মসুরের খোসা', klass: 'BYPRODUCT', composition: { dmPercent: 90, cpPercent: 12 } },
    }));
    expect(merged.find((r) => r.ingredientCode === 'BD_WHEAT_BRAN')!.cpPercent).toBe(18);
    expect(merged.find((r) => r.ingredientCode === 'BD_MUSTARD_CAKE')).toBeUndefined();
    const added = merged.find((r) => r.ingredientCode === 'ADM_LENTIL_HUSK')!;
    expect(added.klass).toBe('BYPRODUCT');
    expect(added.dmPercent).toBe(90);
  });
  it('an admin item with a catalogue code never shadows it', () => {
    const merged = mergeCatalogue(KB, cfg({ BD_WHEAT_BRAN: { code: 'BD_WHEAT_BRAN', custom: true, nameBn: 'x', klass: 'BYPRODUCT', composition: { dmPercent: 50 } } }));
    expect(merged.filter((r) => r.ingredientCode === 'BD_WHEAT_BRAN')).toHaveLength(1);
    expect(merged.find((r) => r.ingredientCode === 'BD_WHEAT_BRAN')!.dmPercent).toBe(89);
  });
});

describe('profile validation', () => {
  const good = { code: 'ADM_LENTIL_HUSK', custom: true, nameBn: 'মসুরের খোসা', klass: 'BYPRODUCT', composition: { dmPercent: 90, cpPercent: 12, ndfPercent: 60, adfPercent: 40 }, evidence: 'PROXY', sourceNote: 'Feedipedia lentil hulls' } as const;
  it('accepts a complete new item', () => expect(validateProfile(good, CODES)).toEqual([]));
  it('rejects bad code, catalogue clash, missing source and impossible values', () => {
    expect(validateProfile({ ...good, code: 'bad code' }, CODES).join()).toContain('code must');
    expect(validateProfile({ ...good, code: 'BD_WHEAT_BRAN' }, CODES).join()).toContain('already exists');
    expect(validateProfile({ ...good, sourceNote: '' }, CODES).join()).toContain('sourceNote');
    expect(validateProfile({ ...good, composition: { dmPercent: 90, cpPercent: 120 } }, CODES).join()).toContain('cpPercent');
    expect(validateProfile({ ...good, composition: { dmPercent: 90, ndfPercent: 30, adfPercent: 40 } }, CODES).join()).toContain('adfPercent');
    expect(validateProfile({ ...good, code: 'CUSTOM_1' }, CODES).join()).toContain('CUSTOM_');
  });
  it('changing nutrition of a catalogue item needs a source and an evidence level', () => {
    expect(validateProfile({ code: 'BD_WHEAT_BRAN', composition: { cpPercent: 18 } }, CODES).join()).toContain('sourceNote');
    expect(validateProfile({ code: 'BD_WHEAT_BRAN', composition: { cpPercent: 18 }, sourceNote: 'lab report 2026-11', evidence: 'VERIFIED' }, CODES)).toEqual([]);
  });
  it('rejects min above max and out-of-range limits', () => {
    expect(validateProfile({ code: 'BD_WHEAT_BRAN', limits: { minKgPerDay: 3, maxKgPerDay: 1 } }, CODES).join()).toContain('minKgPerDay');
    expect(validateProfile({ code: 'BD_WHEAT_BRAN', limits: { maxPercentDm: 150 } }, CODES).join()).toContain('maxPercentDm');
  });
});
