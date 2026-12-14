import { describe, expect, it } from 'vitest';
import { buildRationSet, computeRequirement, concentrateKgGuide, roughageFloorsFor, TIER_MARGIN, toFormulationIngredients, type FeedIngredientRecord } from './index.js';

const rec = (code: string, o: Partial<FeedIngredientRecord> & { dmPercent: number }): FeedIngredientRecord => ({ ingredientCode: code, nameBn: code, ...o });
export const KB_DAIRY: FeedIngredientRecord[] = [
  rec('BD_RICE_STRAW', { dmPercent: 90, cpPercent: 3.5, tdnPercent: 45, ndfPercent: 75, caPercent: 0.2, pPercent: 0.08, meValueMjPerKg: 6.5, avgPriceBdtPerKg: 10 }),
  rec('BD_NAPIER_GRASS', { dmPercent: 22, cpPercent: 9, tdnPercent: 55, ndfPercent: 65, caPercent: 0.5, pPercent: 0.2, meValueMjPerKg: 8.5, avgPriceBdtPerKg: 3 }),
  rec('BD_WHEAT_BRAN', { dmPercent: 89, cpPercent: 16, tdnPercent: 70, ndfPercent: 42, caPercent: 0.12, pPercent: 1.0, meValueMjPerKg: 10.5, avgPriceBdtPerKg: 38 }),
  rec('BD_MAIZE_BROKEN', { dmPercent: 88, cpPercent: 9, tdnPercent: 82, ndfPercent: 12, caPercent: 0.03, pPercent: 0.3, meValueMjPerKg: 13, avgPriceBdtPerKg: 40 }),
  rec('BD_BROKEN_RICE', { dmPercent: 88, cpPercent: 8, tdnPercent: 80, ndfPercent: 10, caPercent: 0.03, pPercent: 0.25, meValueMjPerKg: 12.8, avgPriceBdtPerKg: 34 }),
  rec('BD_GRAM_HUSK', { dmPercent: 90, cpPercent: 14, tdnPercent: 62, ndfPercent: 55, caPercent: 0.3, pPercent: 0.3, meValueMjPerKg: 9.5, avgPriceBdtPerKg: 30 }),
  rec('BD_MUSTARD_CAKE', { dmPercent: 90, cpPercent: 34, tdnPercent: 72, ndfPercent: 28, caPercent: 0.7, pPercent: 1.0, meValueMjPerKg: 11.5, avgPriceBdtPerKg: 45 }),
  rec('BD_SOY_CAKE', { dmPercent: 90, cpPercent: 45, tdnPercent: 78, ndfPercent: 15, caPercent: 0.3, pPercent: 0.7, meValueMjPerKg: 12.5, avgPriceBdtPerKg: 60 }),
];
const ROUGH = ['BD_RICE_STRAW', 'BD_NAPIER_GRASS'];
const concKg = (lines: { code: string; asFedKg: number }[]): number => lines.filter((l) => !ROUGH.includes(l.code)).reduce((a, l) => a + l.asFedKg, 0);

// Calcium / phosphorus come from the Prani Doctor products in the real flow (minerals are outside this LP), so the test relaxes them.
const dairyReq = () => {
  const r = computeRequirement({ purpose: 'DAIRY', breedGroup: 'CROSSBRED', bodyWeightKg: 380, milkKgPerDay: 8, milkFatPercent: 4, gestationDay: 160 }).requirement;
  return { ...r, minimums: { ...r.minimums, ca: 0.2, p: 0.15 } };
};

describe('dairy cow 380 kg, 8 kg milk — the three rations differ by fibre, not just by nutrient margin', () => {
  const req = dairyReq();
  const { ingredients } = toFormulationIngredients(KB_DAIRY, { purpose: 'DAIRY' });
  const set = buildRationSet(ingredients, req, 'DAIRY');
  const [eco, bal, high] = set.rations;

  it('all three are complete and safe', () => {
    for (const t of set.rations) {
      expect(t.qualified, `${t.tier}: ${t.unmetBn.join(';')}`).toBe(true);
      expect(t.safety.blocked).toBe(false);
    }
  });
  it('never drops below the stored roughage floor and never exceeds the concentrate ceiling', () => {
    for (const t of set.rations) {
      expect(t.safety.roughagePercentDm).toBeGreaterThanOrEqual((req.roughageMinPercentDm ?? 0) - 0.6);
      expect(t.safety.concentratePercentDm).toBeLessThanOrEqual((req.concentrateMaxPercentDm ?? 100) + 0.6);
    }
  });
  it('economy keeps the most fibre and the least concentrate; high the opposite', () => {
    expect(eco!.safety.roughagePercentDm).toBeGreaterThanOrEqual(bal!.safety.roughagePercentDm - 0.5);
    expect(bal!.safety.roughagePercentDm).toBeGreaterThanOrEqual(high!.safety.roughagePercentDm - 0.5);
    expect(concKg(eco!.result.lines)).toBeLessThanOrEqual(concKg(bal!.result.lines) + 0.05);
    expect(concKg(bal!.result.lines)).toBeLessThanOrEqual(concKg(high!.result.lines) + 0.05);
    // the lean ration really is lean: well above the 40% floor
    expect(eco!.safety.roughagePercentDm).toBeGreaterThanOrEqual(50);
  });
  it('the three rations are really different: economy < balanced < high in concentrate, cost and margin', () => {
    const sig = set.rations.map((t) => t.result.lines.map((l) => `${l.code}:${l.percentDm.toFixed(0)}`).join('|'));
    expect(new Set(sig).size).toBe(3);
    expect(eco!.result.totals.costTk).toBeLessThan(bal!.result.totals.costTk);
    expect(bal!.result.totals.costTk).toBeLessThan(high!.result.totals.costTk);
    expect(eco!.margin).toBeLessThan(bal!.margin);
    expect(bal!.margin).toBeLessThan(high!.margin);
    expect(concKg(high!.result.lines)).toBeGreaterThan(concKg(eco!.result.lines));
  });
  it('concentrate stays inside the kg guide (relaxed at most 1.5x) in every tier', () => {
    for (const t of set.rations) {
      const guide = concentrateKgGuide(t.tier, 'DAIRY', req)!;
      expect(concKg(t.result.lines)).toBeLessThanOrEqual(guide * 1.5 + 0.1);
    }
    // the cow of the report: 8 kg milk must not get ~10 kg of concentrate any more
    expect(concKg(high!.result.lines)).toBeLessThan(7.5);
  });
  it('tier margins are spaced', () => {
    expect(TIER_MARGIN).toEqual({ ECONOMY: 1.0, BALANCED: 1.15, HIGH: 1.3 });
  });
  it('low-yield cow gets the larger NDF intake cap', () => {
    const low = computeRequirement({ purpose: 'DAIRY', breedGroup: 'CROSSBRED', bodyWeightKg: 380, milkKgPerDay: 8, milkFatPercent: 4 }).requirement;
    const high25 = computeRequirement({ purpose: 'DAIRY', breedGroup: 'CROSSBRED', bodyWeightKg: 380, milkKgPerDay: 20, milkFatPercent: 4 }).requirement;
    expect(low.maximums.ndf!).toBeGreaterThan(high25.maximums.ndf! - 20); // sanity: both defined
    expect(low.maximums.ndf).toBeCloseTo(Math.min(((1.6 / 100) * 380) / low.dmIntakeKg * 100, 80), 0);
  });
});

describe('roughage floors per tier', () => {
  it('economy asks the most, high only the stored floor, and never below it', () => {
    const r = dairyReq();
    const e = roughageFloorsFor('ECONOMY', r);
    const b = roughageFloorsFor('BALANCED', r);
    const h = roughageFloorsFor('HIGH', r);
    // no kg guide for this purpose: the percentage bonus decides (20 / 10 / 0 points over the stored 40)
    expect(e[0]).toBe(60);
    expect(b[0]).toBe(50);
    expect(h).toEqual([40]);
    for (const list of [e, b, h]) expect(Math.min(...list)).toBeGreaterThanOrEqual(40);
    expect(e[e.length - 1]).toBe(40);
  });
});

describe('"use more" (preferred) feeds', () => {
  it('a preferred feed is used more than when it is not preferred', () => {
    const req = dairyReq();
    const plain = toFormulationIngredients(KB_DAIRY, { purpose: 'DAIRY' }).ingredients;
    const pref = toFormulationIngredients(KB_DAIRY, { purpose: 'DAIRY', preferredCodes: ['BD_WHEAT_BRAN'] }).ingredients;
    const share = (ings: typeof plain): number => {
      const t = buildRationSet(ings, req, 'DAIRY').rations[1]!;
      return t.result.lines.find((l) => l.code === 'BD_WHEAT_BRAN')?.percentDm ?? 0;
    };
    expect(share(pref)).toBeGreaterThan(share(plain));
  });
});

describe('fattening bull 300 kg — the same fibre-first rules', () => {
  const r0 = computeRequirement({ purpose: 'FATTENING', breedGroup: 'CROSSBRED', bodyWeightKg: 300, targetAdgKg: 1.0 }).requirement;
  const req = { ...r0, minimums: { ...r0.minimums, ca: 0.2, p: 0.15 } };
  const { ingredients } = toFormulationIngredients(KB_DAIRY, { purpose: 'FATTENING' });
  const set = buildRationSet(ingredients, req, 'FATTENING');
  it('never above the concentrate ceiling; economy has the most fibre', () => {
    for (const t of set.rations.filter((x) => x.qualified)) expect(t.safety.concentratePercentDm).toBeLessThanOrEqual(60.6);
    const q = set.rations.filter((x) => x.qualified);
    expect(q.length).toBeGreaterThan(0);
    for (let i = 1; i < q.length; i += 1) expect(q[i - 1]!.safety.roughagePercentDm).toBeGreaterThanOrEqual(q[i]!.safety.roughagePercentDm - 0.5);
  });
  it('kg guide scales with body weight', () => {
    expect(concentrateKgGuide('ECONOMY', 'FATTENING', req)).toBeCloseTo(2.7, 5);
    expect(concentrateKgGuide('HIGH', 'FATTENING', req)).toBeCloseTo(3.9, 5);
    expect(concentrateKgGuide('HIGH', 'GROWING', req)).toBeNull();
  });
});

describe('no single feed dominates: per-feed kg caps by body weight', () => {
  it('a grain, bran or cake never exceeds its kg cap (relaxed at most 1.5x) in any tier', () => {
    const req = dairyReq();
    const { ingredients } = toFormulationIngredients(KB_DAIRY, { purpose: 'DAIRY' });
    const set = buildRationSet(ingredients, req, 'DAIRY');
    const caps = { BD_MAIZE_BROKEN: 0.6, BD_BROKEN_RICE: 0.6, BD_WHEAT_BRAN: 0.5, BD_GRAM_HUSK: 0.5, BD_MUSTARD_CAKE: 0.4, BD_SOY_CAKE: 0.4 } as Record<string, number>;
    for (const t of set.rations) {
      for (const l of t.result.lines) {
        const per100 = caps[l.code];
        if (per100 === undefined) continue;
        expect(l.asFedKg, `${t.tier} ${l.code}`).toBeLessThanOrEqual(((per100 * 380) / 100) * 1.5 + 0.05);
      }
    }
  });
});
