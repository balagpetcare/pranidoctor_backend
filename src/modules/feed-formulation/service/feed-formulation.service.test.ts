import { describe, expect, it } from 'vitest';
import { DRAFT_COEFFICIENTS, type FeedIngredientRecord, type MainPrice } from '../core/index.js';
import { generateRationOptions, selectRation, type FeedStore, type RationRequestInput } from './feed-formulation.service.js';

const rec = (code: string, o: Partial<FeedIngredientRecord> & { dmPercent: number }): FeedIngredientRecord => ({ ingredientCode: code, nameBn: code, ...o });
const RECORDS: FeedIngredientRecord[] = [
  rec('BD_NAPIER_GRASS', { dmPercent: 22, cpPercent: 9, tdnPercent: 55, ndfPercent: 65, meValueMjPerKg: 8.5, avgPriceBdtPerKg: 3 }),
  rec('BD_RICE_STRAW', { dmPercent: 90, cpPercent: 3.5, tdnPercent: 45, ndfPercent: 75, meValueMjPerKg: 6.5, avgPriceBdtPerKg: 10 }),
  rec('BD_MAIZE_BROKEN', { dmPercent: 88, cpPercent: 9, tdnPercent: 82, ndfPercent: 12, meValueMjPerKg: 13, avgPriceBdtPerKg: 40 }),
  rec('BD_MUSTARD_CAKE', { dmPercent: 90, cpPercent: 34, tdnPercent: 72, ndfPercent: 28, meValueMjPerKg: 11.5, avgPriceBdtPerKg: 45 }),
];
const MAIN: MainPrice[] = [
  { code: 'BD_NAPIER_GRASS', priceTkPerKg: 3, confirmedAt: '2026-11-05', approved: true },
  { code: 'BD_RICE_STRAW', priceTkPerKg: 10, confirmedAt: '2026-11-05', approved: true },
  { code: 'BD_MAIZE_BROKEN', priceTkPerKg: 40, confirmedAt: '2026-11-05', approved: true },
  { code: 'BD_MUSTARD_CAKE', priceTkPerKg: 45, confirmedAt: '2026-11-05', approved: false }, // not yet approved
];
const store = (coef: typeof DRAFT_COEFFICIENTS | null = DRAFT_COEFFICIENTS, prices = MAIN): FeedStore => ({
  getActiveCoefficients: async () => coef,
  listIngredientRecords: async () => RECORDS,
  listMainPrices: async () => prices,
});
const base: RationRequestInput = {
  animal: { purpose: 'DAIRY', breedGroup: 'CROSSBRED', bodyWeightKg: 400, milkKgPerDay: 8 },
  ingredientCodes: ['BD_NAPIER_GRASS', 'BD_RICE_STRAW', 'BD_MAIZE_BROKEN', 'BD_MUSTARD_CAKE'],
  now: new Date('2026-11-09'),
};

describe('generateRationOptions', () => {
  it('refuses to produce numbers without an ACTIVE coefficient set', async () => {
    const r = await generateRationOptions(store(null), base);
    expect(r).toEqual({ ok: false, reason: 'NO_ACTIVE_REQUIREMENT_SET' });
  });
  it('rejects an invalid active set instead of using it', async () => {
    const broken = { ...DRAFT_COEFFICIENTS, adgCap: { ...DRAFT_COEFFICIENTS.adgCap, GROWING: { CROSSBRED: -1, EXOTIC: 0.8 } } };
    const r = await generateRationOptions(store(broken), base);
    expect(r.ok).toBe(false);
  });
  it('validates input', async () => {
    const r = await generateRationOptions(store(), { ...base, animal: { ...base.animal, bodyWeightKg: 5 } });
    expect(r).toMatchObject({ ok: false, reason: 'INVALID_INPUT' });
    expect(await generateRationOptions(store(), { ...base, ingredientCodes: [] })).toEqual({ ok: false, reason: 'NO_INGREDIENTS_SELECTED' });
  });
  it('uses only approved main prices — the unapproved ingredient is dropped, not priced from the catalogue', async () => {
    const r = await generateRationOptions(store(), base);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.prices.missingCodes).toEqual(['BD_MUSTARD_CAKE']);
    for (const t of r.rations.rations) expect(t.result.lines.find((l) => l.code === 'BD_MUSTARD_CAKE')).toBeUndefined();
    expect(r.rations.rations[0]!.result.warnings.some((w) => w.code === 'PRICE_MISSING')).toBe(true);
  });
  it('farmer private price is used for his ration and labelled', async () => {
    const r = await generateRationOptions(store(), { ...base, farmerPrices: { BD_MUSTARD_CAKE: 44 } });
    if (!r.ok) throw new Error('expected ok');
    expect(r.prices.sources.BD_MUSTARD_CAKE).toBe('FARMER_PRIVATE');
    expect(r.prices.missingCodes).toEqual([]);
  });
  it('reports unknown ingredient codes', async () => {
    const r = await generateRationOptions(store(), { ...base, ingredientCodes: [...base.ingredientCodes, 'NOPE'] });
    if (!r.ok) throw new Error('expected ok');
    expect(r.unknownCodes).toEqual(['NOPE']);
  });
  it('honours the farmer\'s grass limit', async () => {
    const r = await generateRationOptions(store(), { ...base, availableKgPerDay: { BD_NAPIER_GRASS: 8 } });
    if (!r.ok) throw new Error('expected ok');
    const grass = r.rations.rations[0]!.result.lines.find((l) => l.code === 'BD_NAPIER_GRASS');
    expect(grass?.asFedKg ?? 0).toBeLessThanOrEqual(8.001);
  });
});

describe('selectRation', () => {
  it('turns a solved tier into a plan payload with cost and versions', async () => {
    const o = await generateRationOptions(store(), base);
    if (!o.ok) throw new Error('expected ok');
    const s = selectRation(o, base, 'BALANCED');
    if (!s.ok) throw new Error('expected ok');
    expect(s.plan.costBdtPerDay).toBe(o.rations.rations[1]!.result.totals.costTk);
    expect(s.plan.coefficientVersion).toBe(DRAFT_COEFFICIENTS.version);
    expect(s.plan.recommendedTier).toBe(o.rations.recommended);
  });
  it('refuses a ration that could not be built', async () => {
    const o = await generateRationOptions(store(DRAFT_COEFFICIENTS, []), base); // no approved prices at all
    if (!o.ok) throw new Error('expected ok');
    expect(selectRation(o, base, 'ECONOMY')).toMatchObject({ ok: false, reason: 'RATION_NOT_VALID' });
  });
});
