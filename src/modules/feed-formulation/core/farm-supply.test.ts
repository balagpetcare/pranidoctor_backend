import { describe, expect, it } from 'vitest';
import { formulateRation, type FormulationIngredient, type RationRequirement } from './index.js';
import { effectiveBudget, toFarmSupply } from '../service/feed-formulation.service.js';

const req: RationRequirement = { dmIntakeKg: 10, minimums: { cp: 12, tdn: 55 }, maximums: {} };

const ing = (over: Partial<FormulationIngredient> & Pick<FormulationIngredient, 'code'>): FormulationIngredient => ({
  nameBn: over.code,
  klass: 'ENERGY_CONCENTRATE',
  dmPercent: 90,
  priceTkPerKgAsFed: 10,
  composition: {},
  ...over,
});
const STRAW = (o: Partial<FormulationIngredient> = {}) =>
  ing({ code: 'STRAW', klass: 'DRY_ROUGHAGE', priceTkPerKgAsFed: 6, composition: { cp: 4, tdn: 40 }, ...o });
const BRAN = (o: Partial<FormulationIngredient> = {}) =>
  ing({ code: 'BRAN', priceTkPerKgAsFed: 30, composition: { cp: 14, tdn: 70 }, ...o });
const CAKE = (o: Partial<FormulationIngredient> = {}) =>
  ing({ code: 'CAKE', klass: 'PROTEIN_CONCENTRATE', priceTkPerKgAsFed: 45, composition: { cp: 35, tdn: 75 }, ...o });

/** Independent re-computation from the printed lines (as-fed → DM → nutrient), not from solver output. */
function recompute(lines: { code: string; asFedKg: number; source: string }[], all: FormulationIngredient[]) {
  let dm = 0, cp = 0, tdn = 0, cash = 0;
  for (const l of lines) {
    const i = all.find((x) => x.code === l.code)!;
    const d = l.asFedKg * (i.dmPercent / 100);
    dm += d;
    cp += (d * (i.composition.cp ?? 0)) / 100;
    tdn += (d * (i.composition.tdn ?? 0)) / 100;
    if (l.source === 'PURCHASED') cash += l.asFedKg * i.priceTkPerKgAsFed;
  }
  return { dm, cpPct: (cp / dm) * 100, tdnPct: (tdn / dm) * 100, cash };
}

describe('farm supply — own stock vs. purchase', () => {
  it('uses own stock first and charges cash only for what is bought', () => {
    const all = [
      STRAW({ farm: { ownStockKgPerDay: 20, canPurchase: false } }),
      BRAN({ farm: { ownStockKgPerDay: 2 } }),
      CAKE({ farm: {} }),
    ];
    const r = formulateRation(all, req);
    expect(r.status).toBe('OPTIMAL');
    const own = r.lines.filter((l) => l.source === 'OWN');
    expect(own.map((l) => l.code).sort()).toEqual(['BRAN', 'STRAW']);
    own.forEach((l) => expect(l.costTk).toBe(0));
    // own BRAN is used up to the stock cap (2 kg as-fed), never beyond
    expect(own.find((l) => l.code === 'BRAN')!.asFedKg).toBeLessThanOrEqual(2 + 1e-6);
    // cash = purchased lines only; market value counts own stock too
    const rc = recompute(r.lines, all);
    expect(r.totals.costTk).toBeCloseTo(rc.cash, 1);
    expect(r.totals.marketValueTk).toBeGreaterThan(r.totals.costTk);
    expect(r.purchases.every((p) => p.costTk > 0)).toBe(true);
  });

  it('independent recalculation matches the reported ration', () => {
    const all = [STRAW({ farm: { ownStockKgPerDay: 20 } }), BRAN(), CAKE()];
    const r = formulateRation(all, req);
    expect(r.status).toBe('OPTIMAL');
    const rc = recompute(r.lines, all);
    expect(rc.dm).toBeCloseTo(10, 2);
    expect(rc.cpPct).toBeGreaterThanOrEqual(12 - 1e-3);
    expect(rc.tdnPct).toBeGreaterThanOrEqual(55 - 1e-3);
  });

  it('own stock only (no price) is usable; an ingredient with no stock, no purchase and no price is dropped', () => {
    const all = [
      STRAW({ priceTkPerKgAsFed: Number.NaN, farm: { ownStockKgPerDay: 20, canPurchase: false } }),
      BRAN(),
      CAKE({ farm: { canPurchase: false } }),
    ];
    const r = formulateRation(all, req);
    expect(r.lines.some((l) => l.code === 'STRAW' && l.source === 'OWN')).toBe(true);
    expect(r.lines.some((l) => l.code === 'CAKE')).toBe(false);
    expect(r.warnings.some((w) => w.code === 'NOT_AVAILABLE' && w.ingredients?.includes('CAKE'))).toBe(true);
  });

  it('respects the purchase cap and reports a real shortfall instead of faking adequacy', () => {
    // only 0.1 kg of BRAN buyable, no protein source → CP/TDN cannot both be met
    const all = [STRAW({ farm: { ownStockKgPerDay: 20, canPurchase: false } }), BRAN({ farm: { purchaseMaxKgPerDay: 0.1 } })];
    const r = formulateRation(all, req);
    expect(r.status).toBe('RELAXED');
    expect(r.shortfalls.length).toBeGreaterThan(0);
    const bran = r.lines.filter((l) => l.code === 'BRAN').reduce((a, l) => a + l.asFedKg, 0);
    expect(bran).toBeLessThanOrEqual(0.1 + 1e-6);
  });

  it('budget is a CASH budget: own stock does not count against it', () => {
    const all = [
      STRAW({ farm: { ownStockKgPerDay: 20, canPurchase: false } }),
      BRAN({ farm: { ownStockKgPerDay: 8, canPurchase: false } }),
      CAKE({ farm: { ownStockKgPerDay: 3, canPurchase: false } }),
    ];
    const r = formulateRation(all, req, { budgetTkPerDay: 1 });
    expect(r.status).toBe('OPTIMAL');
    expect(r.totals.costTk).toBe(0);
    expect(r.purchases).toEqual([]);
  });

  it('budget too low → BUDGET_TOO_LOW with the true minimum cash cost', () => {
    const all = [STRAW(), BRAN(), CAKE()];
    const free = formulateRation(all, req);
    const r = formulateRation(all, req, { budgetTkPerDay: free.totals.costTk / 2 });
    expect(r.status).toBe('BUDGET_TOO_LOW');
    expect(r.minCostTk).toBeCloseTo(free.totals.costTk, 1);
  });

  it('max inclusion applies to own + purchased together', () => {
    const all = [STRAW({ farm: { ownStockKgPerDay: 20 } }), BRAN({ maxPercentDm: 20, farm: { ownStockKgPerDay: 1 } }), CAKE()];
    const r = formulateRation(all, req);
    const branPct = r.lines.filter((l) => l.code === 'BRAN').reduce((a, l) => a + l.percentDm, 0);
    expect(branPct).toBeLessThanOrEqual(20 + 0.2);
  });

  it('legacy ingredients (no farm field) behave as before: priced, purchased', () => {
    const r = formulateRation([STRAW(), BRAN(), CAKE()], req);
    expect(r.status).toBe('OPTIMAL');
    expect(r.lines.every((l) => l.source === 'PURCHASED')).toBe(true);
    const rc = recompute(r.lines, [STRAW(), BRAN(), CAKE()]);
    expect(r.totals.costTk).toBeCloseTo(rc.cash, 1);
  });
});

describe('budget and stock conversion', () => {
  it('monthly budget becomes a daily cash budget; both given → the stricter wins', () => {
    expect(effectiveBudget(undefined, 9000, 30)).toEqual({ cashTkPerDay: 300, basis: 'MONTHLY' });
    expect(effectiveBudget(250, undefined, 30)).toEqual({ cashTkPerDay: 250, basis: 'DAILY' });
    expect(effectiveBudget(350, 9000, 30)).toEqual({ cashTkPerDay: 300, basis: 'DAILY_AND_MONTHLY' });
    expect(effectiveBudget(undefined, undefined, 30)).toEqual({ cashTkPerDay: null, basis: 'NONE' });
  });

  it('own stock total is spread over the planning days; purchase caps take the stricter of day / month', () => {
    const s = toFarmSupply({ STRAW: { ownStockKg: 300, maxPurchaseKgPerMonth: 150, maxPurchaseKgPerDay: 8 } }, 30)!;
    expect(s.STRAW!.ownStockKgPerDay).toBeCloseTo(10, 6);
    expect(s.STRAW!.purchaseMaxKgPerDay).toBeCloseTo(5, 6);
  });
});

import { toFormulationIngredients } from './adapter.js';

describe('max inclusion fallback', () => {
  const rec = (maxInclusionJson: unknown) => ({ ingredientCode: 'BD_MAIZE_BROKEN', nameBn: 'X', dmPercent: 90, cpPercent: 10, tdnPercent: 60, ndfPercent: 30, meValueMjPerKg: 9, caPercent: 0.5, pPercent: 0.3, maxInclusionJson });
  const cap = (purpose: 'DAIRY' | 'CALF', json: unknown) =>
    toFormulationIngredients([rec(json)] as never, { purpose, priceOverrides: { BD_MAIZE_BROKEN: 10 } }).ingredients[0]?.maxPercentDm;
  it('uses the stage cap when one matches', () => {
    expect(cap('DAIRY', [{ species: 'COW', productionStage: 'EARLY_LACTATION', maxPercentDm: 30 }])).toBe(30);
  });
  it('falls back to the most conservative cap when no stage matches the purpose', () => {
    expect(cap('CALF', [{ species: 'COW', productionStage: 'EARLY_LACTATION', maxPercentDm: 30 }, { species: 'COW', productionStage: 'FATTENING', maxPercentDm: 20 }])).toBe(20);
  });
  it('ALL applies to every purpose', () => {
    expect(cap('CALF', [{ species: 'COW', productionStage: 'ALL', maxPercentDm: 15 }])).toBe(15);
  });
});
