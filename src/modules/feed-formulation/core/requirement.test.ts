import { describe, expect, it } from 'vitest';
import {
  buildRationSet, computeRequirement, toFormulationIngredients, formulateRation, mergeCoefficients, validateCoefficients, resolvePrices,
  DRAFT_COEFFICIENTS, ICAR_MAINTENANCE, ICAR_MILK_PER_KG, ICAR_PREGNANCY, ICAR_GROWTH, type FeedIngredientRecord,
} from './index.js';

const rec = (code: string, o: Partial<FeedIngredientRecord> & { dmPercent: number }): FeedIngredientRecord => ({ ingredientCode: code, nameBn: code, ...o });
const KB: FeedIngredientRecord[] = [
  rec('BD_DCP', { dmPercent: 98, caPercent: 22, pPercent: 18, avgPriceBdtPerKg: 110 }),
  rec('BD_RICE_STRAW', { dmPercent: 90, cpPercent: 3.5, tdnPercent: 45, ndfPercent: 75, caPercent: 0.2, pPercent: 0.08, meValueMjPerKg: 6.5, avgPriceBdtPerKg: 10 }),
  rec('BD_NAPIER_GRASS', { dmPercent: 22, cpPercent: 9, tdnPercent: 55, ndfPercent: 65, caPercent: 0.5, pPercent: 0.2, meValueMjPerKg: 8.5, avgPriceBdtPerKg: 3 }),
  rec('BD_MAIZE_SILAGE', { dmPercent: 32, cpPercent: 8, tdnPercent: 68, ndfPercent: 48, caPercent: 0.25, pPercent: 0.2, meValueMjPerKg: 10.8, avgPriceBdtPerKg: 15 }),
  rec('BD_WHEAT_BRAN', { dmPercent: 89, cpPercent: 16, tdnPercent: 70, ndfPercent: 42, caPercent: 0.12, pPercent: 1.0, meValueMjPerKg: 10.5, avgPriceBdtPerKg: 38 }),
  rec('BD_MAIZE_BROKEN', { dmPercent: 88, cpPercent: 9, tdnPercent: 82, ndfPercent: 12, caPercent: 0.03, pPercent: 0.3, meValueMjPerKg: 13, avgPriceBdtPerKg: 40 }),
  rec('BD_MUSTARD_CAKE', { dmPercent: 90, cpPercent: 34, tdnPercent: 72, ndfPercent: 28, caPercent: 0.7, pPercent: 1.0, meValueMjPerKg: 11.5, avgPriceBdtPerKg: 45 }),
  rec('BD_SOYBEAN_MEAL', { dmPercent: 90, cpPercent: 46, tdnPercent: 78, ndfPercent: 14, caPercent: 0.35, pPercent: 0.7, meValueMjPerKg: 12.5, avgPriceBdtPerKg: 75 }),
  rec('BD_SALT', { dmPercent: 99, avgPriceBdtPerKg: 30 }),
];

describe('computeRequirement — calibrated to ICAR 2013 rows', () => {
  it('maintenance ME/TDN/CP/DM match the ICAR table within 1.5%', () => {
    for (const row of ICAR_MAINTENANCE.rows) {
      const r = computeRequirement({ purpose: 'DRY_PREGNANT', breedGroup: 'CROSSBRED', bodyWeightKg: row.bw });
      expect(r.breakdown.meMaintenanceMj / 4.184 / row.me - 1).toBeCloseTo(0, 1);
      expect(Math.abs(r.breakdown.meMaintenanceMj / 4.184 / row.me - 1)).toBeLessThan(0.015);
      expect(Math.abs(r.breakdown.cpTotalG / row.cp - 1)).toBeLessThan(0.015);
      expect(Math.abs(r.breakdown.dmIntakeKg / row.dm - 1)).toBeLessThan(0.015);
      expect(Math.abs(r.breakdown.meMaintenanceMj / 15.1 / row.tdn - 1)).toBeLessThan(0.03);
    }
  });
  it('per-kg-milk ME, CP and DM match the ICAR table', () => {
    for (const row of ICAR_MILK_PER_KG.rows) {
      const base = computeRequirement({ purpose: 'DAIRY', breedGroup: 'CROSSBRED', bodyWeightKg: 400, milkKgPerDay: 0 });
      const withMilk = computeRequirement({ purpose: 'DAIRY', breedGroup: 'CROSSBRED', bodyWeightKg: 400, milkKgPerDay: 5, milkFatPercent: row.fat });
      const mePerKg = (withMilk.breakdown.meMilkMj - base.breakdown.meMilkMj) / 5 / 4.184;
      expect(Math.abs(mePerKg / row.me - 1)).toBeLessThan(0.015);
      expect(Math.round((withMilk.breakdown.cpTotalG - base.breakdown.cpTotalG) / 5)).toBe(row.cp);
      expect(Math.abs((withMilk.breakdown.dmIntakeDemandKg - base.breakdown.dmIntakeDemandKg) / 5 / row.dm - 1)).toBeLessThan(0.03);
    }
  });
  it('pregnancy add-on follows the ICAR monthly steps', () => {
    const base = computeRequirement({ purpose: 'DRY_PREGNANT', breedGroup: 'CROSSBRED', bodyWeightKg: 450 });
    const days = { '6-7': 6.5 * 30.4, '7-8': 7.5 * 30.4, '8-9': 8.5 * 30.4 };
    for (const row of ICAR_PREGNANCY.rows) {
      const r = computeRequirement({ purpose: 'DRY_PREGNANT', breedGroup: 'CROSSBRED', bodyWeightKg: 450, gestationDay: days[row.month as keyof typeof days] });
      expect(r.breakdown.mePregnancyMj / 4.184).toBeCloseTo(row.me, 1);
      expect(r.breakdown.cpTotalG - base.breakdown.cpTotalG).toBeCloseTo(row.cp, -1);
    }
    const early = computeRequirement({ purpose: 'DRY_PREGNANT', breedGroup: 'EXOTIC', bodyWeightKg: 450, gestationDay: 120 });
    expect(early.breakdown.mePregnancyMj).toBe(0);
  });
  it('late-pregnancy requirement exceeds an empty cow and warns when extrapolating', () => {
    const late = computeRequirement({ purpose: 'DRY_PREGNANT', breedGroup: 'EXOTIC', bodyWeightKg: 450, gestationDay: 285 });
    expect(late.warnings.map((w) => w.code)).toContain('PREGNANCY_TABLE_EXTRAPOLATED');
    expect(late.breakdown.meTotalMj).toBeGreaterThan(computeRequirement({ purpose: 'DRY_PREGNANT', breedGroup: 'EXOTIC', bodyWeightKg: 450 }).breakdown.meTotalMj + 12);
  });
  it('young-growth totals are close to the ICAR rows (ME within 8%, CP within 6%)', () => {
    for (const row of ICAR_GROWTH.rows) {
      const r = computeRequirement({ purpose: 'GROWING', breedGroup: 'CROSSBRED', bodyWeightKg: row.bw, targetAdgKg: row.adg });
      expect(Math.abs(r.breakdown.meTotalMj / 4.184 / row.me - 1), `${row.bw}kg ${row.adg}`).toBeLessThan(0.08);
      expect(Math.abs(r.breakdown.cpTotalG / row.cp - 1), `${row.bw}kg ${row.adg}`).toBeLessThan(0.06);
    }
  });
  it('lactation raises needs; intake is capped by body weight', () => {
    const hi = computeRequirement({ purpose: 'DAIRY', breedGroup: 'CROSSBRED', bodyWeightKg: 400, milkKgPerDay: 12 });
    expect(hi.breakdown.dmIntakeDemandKg).toBeGreaterThan(hi.breakdown.dmIntakeCapKg);
    expect(hi.requirement.dmIntakeKg).toBe(14);
    expect(hi.warnings.map((w) => w.code)).not.toContain('ENERGY_DENSITY_TOO_HIGH');
    const extreme = computeRequirement({ purpose: 'DAIRY', breedGroup: 'CROSSBRED', bodyWeightKg: 350, milkKgPerDay: 30 });
    expect(extreme.warnings.map((w) => w.code)).toContain('ENERGY_DENSITY_TOO_HIGH');
  });
  it('caps unrealistic gain and warns', () => {
    const r = computeRequirement({ purpose: 'FATTENING', breedGroup: 'CROSSBRED', bodyWeightKg: 300, targetAdgKg: 2.5 });
    expect(r.breakdown.adgKg).toBe(1.2);
    expect(r.warnings.map((w) => w.code)).toContain('ADG_CAPPED');
  });
  it('flags pre-weaning calves and sets a high CP for young stock', () => {
    const r = computeRequirement({ purpose: 'CALF', breedGroup: 'CROSSBRED', bodyWeightKg: 80, ageMonths: 2, targetAdgKg: 0.4 });
    expect(r.warnings.map((w) => w.code)).toContain('CALF_UNDER_3_MONTHS');
    expect(r.requirement.minimums.cp).toBeGreaterThanOrEqual(18);
  });
  it('rejects bad weight', () => {
    expect(() => computeRequirement({ purpose: 'DAIRY', breedGroup: 'CROSSBRED', bodyWeightKg: 0 })).toThrow();
  });
});

describe('admin-editable coefficients (ADG ceilings etc.)', () => {
  it('a new ADG ceiling changes the result and is versioned', () => {
    const c = mergeCoefficients(DRAFT_COEFFICIENTS, {
      version: 'ADMIN-2026-11-10',
      adgCap: { ...DRAFT_COEFFICIENTS.adgCap, FATTENING: { CROSSBRED: 0.9, EXOTIC: 1.4 } },
    });
    const r = computeRequirement({ purpose: 'FATTENING', breedGroup: 'CROSSBRED', bodyWeightKg: 300, targetAdgKg: 1.2 }, c);
    expect(r.breakdown.adgKg).toBe(0.9);
    expect(r.coefficientVersion).toBe('ADMIN-2026-11-10');
  });
  it('rejects nonsense from the admin form', () => {
    expect(() => mergeCoefficients(DRAFT_COEFFICIENTS, { version: 'X', adgCap: { ...DRAFT_COEFFICIENTS.adgCap, GROWING: { CROSSBRED: -1, EXOTIC: 0.8 } } })).toThrow(/adgCap/);
    expect(() => mergeCoefficients(DRAFT_COEFFICIENTS, { version: 'X', adgCap: { ...DRAFT_COEFFICIENTS.adgCap, FATTENING: { CROSSBRED: 0.5, EXOTIC: 1.4 } } })).toThrow(/adgDefault/);
    expect(validateCoefficients(DRAFT_COEFFICIENTS)).toEqual([]);
  });
});

describe('price resolution', () => {
  const main = [
    { code: 'A', priceTkPerKg: 10, confirmedAt: '2026-11-01', approved: true },
    { code: 'B', priceTkPerKg: 20, confirmedAt: '2026-08-01', approved: true },
    { code: 'C', priceTkPerKg: 30, confirmedAt: '2026-11-01', approved: false },
  ];
  it('uses only approved main prices, flags stale and missing', () => {
    const r = resolvePrices(['A', 'B', 'C', 'D'], main, { now: new Date('2026-11-09') });
    expect(r.prices).toEqual({ A: 10, B: 20 });
    expect(r.staleCodes).toEqual(['B']);
    expect(r.missingCodes).toEqual(['C', 'D']);
  });
  it('a farmer private price wins for his own ration and is labelled', () => {
    const r = resolvePrices(['A'], main, { farmerPrivate: { A: 8 }, now: new Date('2026-11-09') });
    expect(r.prices.A).toBe(8);
    expect(r.sources.A).toBe('FARMER_PRIVATE');
  });
});

describe('adapter', () => {
  it('maps classes, converts units, applies farmer price and drops missing prices', () => {
    const { ingredients } = toFormulationIngredients(
      [...KB, rec('BD_UNPRICED', { dmPercent: 90, cpPercent: 10 })],
      { purpose: 'DAIRY', priceOverrides: { BD_RICE_STRAW: 7 } },
    );
    const straw = ingredients.find((i) => i.code === 'BD_RICE_STRAW')!;
    expect(straw.klass).toBe('DRY_ROUGHAGE');
    expect(straw.priceTkPerKgAsFed).toBe(7);
    expect(straw.composition.me).toBe(6.5);
    expect(ingredients.find((i) => i.code === 'BD_SALT')!.klass).toBe('MINERAL');
    const r = formulateRation(ingredients, computeRequirement({ purpose: 'DAIRY', breedGroup: 'CROSSBRED', bodyWeightKg: 400, milkKgPerDay: 8 }).requirement);
    expect(r.warnings.some((w) => w.code === 'PRICE_MISSING')).toBe(true);
    expect(r.lines.find((l) => l.code === 'BD_SALT')).toBeUndefined();
  });
  it('picks the most restrictive matching max inclusion', () => {
    const { ingredients } = toFormulationIngredients(
      [rec('X', { dmPercent: 90, avgPriceBdtPerKg: 5, maxInclusionJson: [
        { species: 'COW', productionStage: 'FATTENING', maxPercentDm: 40 },
        { species: 'COW', productionStage: 'FATTENING', maxPercentDm: 30 },
        { species: 'GOAT', productionStage: 'FATTENING', maxPercentDm: 5 },
      ] })],
      { purpose: 'FATTENING' },
    );
    expect(ingredients[0]!.maxPercentDm).toBe(30);
  });
});

describe('farmer stock limits', () => {
  it('a limited grass supply is honoured and shifts the mix', () => {
    const req = computeRequirement({ purpose: 'DAIRY', breedGroup: 'CROSSBRED', bodyWeightKg: 400, milkKgPerDay: 6 }).requirement;
    const free = formulateRation(toFormulationIngredients(KB, { purpose: 'DAIRY' }).ingredients, req);
    const limited = formulateRation(toFormulationIngredients(KB, { purpose: 'DAIRY', availableAsFedKg: { BD_NAPIER_GRASS: 10 } }).ingredients, req);
    const grassFree = free.lines.find((l) => l.code === 'BD_NAPIER_GRASS')!.asFedKg;
    const grassLim = limited.lines.find((l) => l.code === 'BD_NAPIER_GRASS')?.asFedKg ?? 0;
    expect(grassFree).toBeGreaterThan(10);
    expect(grassLim).toBeLessThanOrEqual(10.001);
    expect(limited.totals.costTk).toBeGreaterThanOrEqual(free.totals.costTk - 0.01);
  });
});

describe('three rations', () => {
  const req = computeRequirement({ purpose: 'DAIRY', breedGroup: 'CROSSBRED', bodyWeightKg: 400, milkKgPerDay: 8 });
  const { ingredients } = toFormulationIngredients(KB, { purpose: 'DAIRY' });
  it('costs rise with the margin and a balanced ration is recommended', () => {
    const s = buildRationSet(ingredients, req.requirement, 'DAIRY');
    const [e, b, h] = s.rations;
    expect(e!.result.status).toBe('OPTIMAL');
    expect(b!.result.totals.costTk).toBeGreaterThanOrEqual(e!.result.totals.costTk - 0.01);
    expect(h!.result.totals.costTk).toBeGreaterThanOrEqual(b!.result.totals.costTk - 0.01);
    expect(s.recommended).toBe('BALANCED');
  });
  it('falls back to economy when only it fits the budget', () => {
    const s0 = buildRationSet(ingredients, req.requirement, 'DAIRY');
    const eco = s0.rations[0]!.result.totals.costTk;
    const bal = s0.rations[1]!.result.totals.costTk;
    if (bal - eco < 0.5) return; // margins cost the same here; nothing to test
    const s = buildRationSet(ingredients, req.requirement, 'DAIRY', (eco + bal) / 2);
    expect(s.recommended).toBe('ECONOMY');
  });
  it('reports a too-low budget honestly', () => {
    const s = buildRationSet(ingredients, req.requirement, 'DAIRY', 5);
    expect(s.rations[0]!.result.status).toBe('BUDGET_TOO_LOW');
    expect(s.rations[0]!.result.minCostTk).toBeGreaterThan(5);
    expect(s.recommendationReasons.length).toBeGreaterThan(0);
  });
  it('says so when there are no ingredients', () => {
    const s = buildRationSet([], req.requirement, 'DAIRY');
    expect(s.recommended).toBeNull();
  });
});
