import { describe, expect, it } from 'vitest';
import { DRAFT_COEFFICIENTS, type FeedIngredientRecord, type MainPrice } from '../core/index.js';
import { analyzeFarmRation, generateRationOptions, selectRation, type FeedStore, type RationRequestInput } from './feed-formulation.service.js';

const rec = (code: string, o: Partial<FeedIngredientRecord> & { dmPercent: number }): FeedIngredientRecord => ({ ingredientCode: code, nameBn: code, ...o });
const RECORDS: FeedIngredientRecord[] = [
  rec('BD_DCP', { dmPercent: 98, caPercent: 22, pPercent: 18, avgPriceBdtPerKg: 110 }),
  rec('BD_NAPIER_GRASS', { dmPercent: 22, cpPercent: 9, tdnPercent: 55, ndfPercent: 65, caPercent: 0.5, pPercent: 0.2, meValueMjPerKg: 8.5, avgPriceBdtPerKg: 3 }),
  rec('BD_RICE_STRAW', { dmPercent: 90, cpPercent: 3.5, tdnPercent: 45, ndfPercent: 75, caPercent: 0.2, pPercent: 0.08, meValueMjPerKg: 6.5, avgPriceBdtPerKg: 10 }),
  rec('BD_MAIZE_BROKEN', { dmPercent: 88, cpPercent: 9, tdnPercent: 82, ndfPercent: 12, caPercent: 0.03, pPercent: 0.3, meValueMjPerKg: 13, avgPriceBdtPerKg: 40 }),
  rec('BD_MUSTARD_CAKE', { dmPercent: 90, cpPercent: 34, tdnPercent: 72, ndfPercent: 28, caPercent: 0.7, pPercent: 1.0, meValueMjPerKg: 11.5, avgPriceBdtPerKg: 45 }),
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

describe('analyzeFarmRation', () => {
  it('requires active coefficients and rejects unknown feeds', async () => {
    const amounts = [{ code: 'BD_NAPIER_GRASS', asFedKgPerDay: 10 }];
    expect(await analyzeFarmRation(store(null), base, amounts)).toMatchObject({ ok: false, reason: 'NO_ACTIVE_REQUIREMENT_SET' });
    expect(await analyzeFarmRation(store(), base, [{ code: 'UNKNOWN', asFedKgPerDay: 1 }])).toMatchObject({ ok: false, reason: 'INVALID_INPUT' });
  });
  it('uses actual as-fed quantities and approved or private prices', async () => {
    const r = await analyzeFarmRation(store(), { ...base, farmerPrices: { BD_NAPIER_GRASS: 5 } },
      [{ code: 'BD_NAPIER_GRASS', asFedKgPerDay: 10 }]);
    if (!r.ok) throw new Error('expected analysis');
    expect(r.analysis.dmKgPerDay).toBe(2.2);
    expect(r.analysis.marketCostTkPerDay).toBe(50);
    expect(r.prices.sources.BD_NAPIER_GRASS).toBe('FARMER_PRIVATE');
  });
});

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

describe('mineral supplements', () => {
  it('adds the catalogue minerals on its own so calcium / phosphorus can be met, and says so', async () => {
    // PD products off here: with them on, ক্যালসিয়াম মাস্টার takes the place of the generic DCP for lactating cows (see pd-products.service.test.ts).
    const o = await generateRationOptions(store(), { ...base, usePdProducts: false });
    if (!o.ok) throw new Error('expected ok');
    expect(o.autoAdded.map((a) => a.code)).toContain('BD_DCP');
    expect(o.autoAdded.find((a) => a.code === 'BD_DCP')?.priceEstimated).toBe(true);
    // the farmer never picked it, so its missing market price is not reported to him
    expect(o.prices.missingCodes).not.toContain('BD_DCP');
  });
  it('does not add it when the farmer excluded it', async () => {
    const o = await generateRationOptions(store(), { ...base, excludedCodes: ['BD_DCP'], usePdProducts: false });
    if (!o.ok) throw new Error('expected ok');
    expect(o.autoAdded).toEqual([]);
  });
});

describe('libraryOnly (the farm library is the only source)', () => {
  it('never adds catalogue minerals or extra feeds, and no ration line is outside the chosen feeds', async () => {
    const chosen = ['BD_NAPIER_GRASS', 'BD_RICE_STRAW', 'BD_MAIZE_BROKEN'];
    const o = await generateRationOptions(store(), { ...base, ingredientCodes: chosen, libraryOnly: true, usePdProducts: false });
    if (!o.ok) throw new Error('expected ok');
    expect(o.autoAdded).toEqual([]);
    for (const t of o.rations.rations) for (const l of t.result.lines) expect(chosen).toContain(l.code);
  });
  it('without the flag the engine still tops up minerals (old behaviour)', async () => {
    const o = await generateRationOptions(store(), { ...base, ingredientCodes: ['BD_NAPIER_GRASS', 'BD_RICE_STRAW', 'BD_MAIZE_BROKEN'], usePdProducts: false });
    if (!o.ok) throw new Error('expected ok');
    expect(o.autoAdded.map((a) => a.code)).toContain('BD_DCP');
  });
});

describe('selectRation', () => {
  it('turns a solved tier into a plan payload with cost and versions', async () => {
    // Enough feeds for a safe ration (straw + grass + several concentrates), so the safety gate lets it through.
    const rich: FeedStore = {
      getActiveCoefficients: async () => DRAFT_COEFFICIENTS,
      listIngredientRecords: async () => [
        ...RECORDS,
        rec('BD_WHEAT_BRAN', { dmPercent: 89, cpPercent: 16, tdnPercent: 70, ndfPercent: 42, caPercent: 0.12, pPercent: 1.0, meValueMjPerKg: 11, avgPriceBdtPerKg: 32 }),
        rec('BD_RICE_BRAN', { dmPercent: 90, cpPercent: 14, tdnPercent: 70, ndfPercent: 28, caPercent: 0.1, pPercent: 1.5, meValueMjPerKg: 10.5, avgPriceBdtPerKg: 33 }),
      ],
      listMainPrices: async () => [
        ...MAIN.filter((m) => m.code !== 'BD_MUSTARD_CAKE'),
        { code: 'BD_MUSTARD_CAKE', priceTkPerKg: 45, confirmedAt: '2026-11-05', approved: true },
        { code: 'BD_WHEAT_BRAN', priceTkPerKg: 32, confirmedAt: '2026-11-05', approved: true },
        { code: 'BD_RICE_BRAN', priceTkPerKg: 33, confirmedAt: '2026-11-05', approved: true },
      ],
    };
    const richInput: RationRequestInput = { ...base, ingredientCodes: [...base.ingredientCodes, 'BD_WHEAT_BRAN', 'BD_RICE_BRAN'] };
    const o = await generateRationOptions(rich, richInput);
    if (!o.ok) throw new Error('expected ok');
    const s = selectRation(o, richInput, 'BALANCED');
    if (!s.ok) throw new Error('expected ok');
    expect(s.plan.costBdtPerDay).toBe(o.rations.rations[1]!.result.totals.costTk);
    expect(s.plan.coefficientVersion).toBe(DRAFT_COEFFICIENTS.version);
    expect(s.plan.recommendedTier).toBe(o.rations.recommended);
  });
  it('refuses a ration the safety gate blocks (too much grain, too little straw)', async () => {
    // Only maize + grass + straw + one cake: the engine can only meet the targets with a grain-heavy, straw-poor mix.
    const o = await generateRationOptions(store(), base);
    if (!o.ok) throw new Error('expected ok');
    const s = selectRation(o, base, 'BALANCED');
    expect(s.ok).toBe(false);
    if (!s.ok) {
      expect(s.reason).toBe('RATION_UNSAFE');
      expect(s.detail ?? '').not.toBe('');
    }
  });
  it('refuses a ration that could not be built', async () => {
    const o = await generateRationOptions(store(DRAFT_COEFFICIENTS, []), base); // no approved prices at all
    if (!o.ok) throw new Error('expected ok');
    expect(selectRation(o, base, 'ECONOMY')).toMatchObject({ ok: false, reason: 'RATION_NOT_VALID' });
  });
});

describe('completing the ration from the catalogue', () => {
  it('roughage only: the system adds the feeds that are missing, per tier, and says which', async () => {
    const o = await generateRationOptions(store(), { ...base, usePdProducts: false, ingredientCodes: ['BD_NAPIER_GRASS', 'BD_RICE_STRAW'] });
    if (!o.ok) throw new Error('expected ok');
    for (const t of o.rations.rations) expect(t.qualified, `tier ${t.tier}`).toBe(true);
    const added = o.autoAdded.filter((a) => a.kind === 'FEED').map((a) => a.code);
    expect(added.length).toBeGreaterThan(0);
    for (const code of added) expect(['BD_MAIZE_BROKEN', 'BD_MUSTARD_CAKE']).toContain(code);
  });
  it('roughage the farmer did not pick is never added by the system', async () => {
    const o = await generateRationOptions(store(), { ...base, usePdProducts: false, ingredientCodes: ['BD_NAPIER_GRASS', 'BD_MAIZE_BROKEN', 'BD_MUSTARD_CAKE'] });
    if (!o.ok) throw new Error('expected ok');
    for (const t of o.rations.rations) expect(t.result.lines.find((l) => l.code === 'BD_RICE_STRAW')).toBeUndefined();
  });
  it('feeds the farmer picked and that already complete the ration are not topped up', async () => {
    const o = await generateRationOptions(store(), { ...base, usePdProducts: false });
    if (!o.ok) throw new Error('expected ok');
    expect(o.autoAdded.filter((a) => a.kind === 'FEED')).toEqual([]);
  });
});

describe('advice when no ration can be made', () => {
  it('no roughage picked: names the catalogue roughage to add, and adding it gives a ration', async () => {
    const o = await generateRationOptions(store(), { ...base, usePdProducts: false, ingredientCodes: ['BD_MAIZE_BROKEN'] });
    if (!o.ok) throw new Error('expected ok');
    expect(o.rations.rations.some((r) => r.qualified)).toBe(false);
    expect(o.advice?.kind).toBe('ADD_FEEDS');
    const add = o.advice!.addFeeds.map((f) => f.code);
    expect(add.length).toBeGreaterThan(0);
    expect(add.every((c) => ['BD_NAPIER_GRASS', 'BD_RICE_STRAW'].includes(c))).toBe(true);
    const again = await generateRationOptions(store(), { ...base, usePdProducts: false, ingredientCodes: ['BD_MAIZE_BROKEN', ...add] });
    if (!again.ok) throw new Error('expected ok');
    expect(again.rations.rations.some((r) => r.qualified)).toBe(true);
    expect(again.advice).toBeNull();
  });
  it('a milk yield beyond what any feed can give: says so and names the highest milk that works', async () => {
    const o = await generateRationOptions(store(), { ...base, usePdProducts: false, farmerPrices: { BD_MUSTARD_CAKE: 44 }, animal: { ...base.animal, milkKgPerDay: 30 } });
    if (!o.ok) throw new Error('expected ok');
    expect(o.rations.rations.some((r) => r.qualified)).toBe(false);
    expect(o.advice?.kind).toBe('TARGET_TOO_HIGH');
    expect(o.advice?.addFeeds).toEqual([]);
    const max = o.advice?.maxMilkKgPerDay;
    expect(max).toBeGreaterThan(0);
    expect(max).toBeLessThan(30);
    const ok = await generateRationOptions(store(), { ...base, usePdProducts: false, farmerPrices: { BD_MUSTARD_CAKE: 44 }, animal: { ...base.animal, milkKgPerDay: max! } });
    if (!ok.ok) throw new Error('expected ok');
    expect(ok.rations.rations.some((r) => r.qualified)).toBe(true);
  });
  it('no advice when a ration is made', async () => {
    const o = await generateRationOptions(store(), { ...base, usePdProducts: false, farmerPrices: { BD_MUSTARD_CAKE: 44 } });
    if (!o.ok) throw new Error('expected ok');
    expect(o.advice).toBeNull();
  });
});
