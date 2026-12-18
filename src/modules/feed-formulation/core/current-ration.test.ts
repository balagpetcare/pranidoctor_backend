import { describe, expect, it } from 'vitest';
import { analyzeCurrentRation, compareRationAmounts } from './current-ration.js';
import type { FormulationIngredient, RationRequirement } from './types.js';

const feeds: FormulationIngredient[] = [
  { code: 'grass', nameBn: 'ঘাস', klass: 'GREEN_FODDER', dmPercent: 20, priceTkPerKgAsFed: 4, composition: { cp: 10, ndf: 60 } },
  { code: 'grain', nameBn: 'শস্য', klass: 'ENERGY_CONCENTRATE', dmPercent: 90, priceTkPerKgAsFed: 30, maxPercentDm: 40, composition: { cp: 20, ndf: 15 } },
];
const req: RationRequirement = { dmIntakeKg: 10, minimums: { cp: 15 }, maximums: { ndf: 50 }, roughageMinPercentDm: 50, concentrateMaxPercentDm: 50 };

describe('current ration analysis', () => {
  it('weights by actual dry matter without scaling to the target', () => {
    const r = analyzeCurrentRation([{ code: 'grass', asFedKgPerDay: 10 }, { code: 'grain', asFedKgPerDay: 2 }], feeds, req);
    expect(r.dmKgPerDay).toBe(3.8);
    expect(r.dmDifferenceKg).toBe(-6.2);
    expect(r.nutrients.find((n) => n.nutrient === 'cp')).toMatchObject({ achieved: 14.737, status: 'BELOW_MIN' });
    expect(r.lines[1]?.exceedsLimit).toBe(true);
    expect(r.marketCostTkPerDay).toBe(100);
    expect(r.concentrateAboveMax).toBe(false);
    expect(r.nutrients.find((n) => n.nutrient === 'me')).toMatchObject({ achieved: null, status: 'UNKNOWN' });
  });
  it('does not silently ignore unknown, duplicate, empty or invalid amounts', () => {
    expect(() => analyzeCurrentRation([], feeds, req)).toThrow('EMPTY_RATION');
    expect(() => analyzeCurrentRation([{ code: 'missing', asFedKgPerDay: 1 }], feeds, req)).toThrow('UNKNOWN_FEED');
    expect(() => analyzeCurrentRation([{ code: 'grass', asFedKgPerDay: 0 }], feeds, req)).toThrow('INVALID_AMOUNT');
    expect(() => analyzeCurrentRation([{ code: 'grass', asFedKgPerDay: 1 }, { code: 'grass', asFedKgPerDay: 2 }], feeds, req)).toThrow('INVALID_AMOUNT');
  });
  it('keeps an unknown price unknown', () => {
    const r = analyzeCurrentRation([{ code: 'grass', asFedKgPerDay: 1 }], [{ ...feeds[0]!, priceTkPerKgAsFed: NaN }], req);
    expect(r.marketCostTkPerDay).toBeNull();
  });
  it('shows additions, removals and quantity changes for a proposed ration', () => {
    expect(compareRationAmounts([{ code: 'grass', asFedKgPerDay: 10 }, { code: 'old', asFedKgPerDay: 2 }],
      [{ code: 'grass', asFedKg: 12 }, { code: 'grain', asFedKg: 1 }])).toEqual([
      { code: 'grass', fromKgPerDay: 10, toKgPerDay: 12, changeKgPerDay: 2 },
      { code: 'old', fromKgPerDay: 2, toKgPerDay: 0, changeKgPerDay: -2 },
      { code: 'grain', fromKgPerDay: 0, toKgPerDay: 1, changeKgPerDay: 1 },
    ]);
  });
});
