import { describe, expect, it } from 'vitest';
import { buildRationSet, computeRequirement, toFormulationIngredients, valueTk } from './index.js';
import { KB_DAIRY } from './dairy-balance.test.js';

const OWN: Record<string, number> = { BD_NAPIER_GRASS: 25, BD_MAIZE_BROKEN: 2, BD_MUSTARD_CAKE: 1, BD_RICE_STRAW: 3 };
const run = (bw: number, adg: number, own: boolean) => {
  const r = computeRequirement({ purpose: 'FATTENING', breedGroup: 'CROSSBRED', bodyWeightKg: bw, targetGainKgPerDay: adg } as never).requirement;
  const req = { ...r, minimums: { ...r.minimums, ca: 0.2, p: 0.15 } };
  const ings = toFormulationIngredients(KB_DAIRY, { purpose: 'FATTENING' }).ingredients.map((i) => (own && OWN[i.code] ? { ...i, farm: { ownStockKgPerDay: OWN[i.code]! } } : i));
  return { req, set: buildRationSet(ings, req, 'FATTENING') };
};

describe('fattening: low < mid < high, scaled to body weight', () => {
  for (const own of [false, true]) {
    it(`worth and cash rise from low to high, all complete and safe (own stock: ${own})`, () => {
      for (const bw of [250, 300, 350, 400, 450]) {
        for (const adg of [0.6, 0.8, 1.0, 1.2]) {
          const { set } = run(bw, adg, own);
          const [a, b, c] = set.rations;
          const tag = `bw${bw} adg${adg}`;
          for (const t of set.rations) {
            expect(t.qualified, `${tag} ${t.tier}`).toBe(true);
            expect(t.safety.blocked).toBe(false);
          }
          expect(valueTk(a!.result), tag).toBeLessThanOrEqual(valueTk(b!.result) + 0.01);
          expect(valueTk(b!.result), tag).toBeLessThanOrEqual(valueTk(c!.result) + 0.01);
        }
      }
    });
  }
  it('no grain, bran or cake exceeds its kg cap per 100 kg body weight (relaxed at most 1.5x)', () => {
    const caps: Record<string, number> = { BD_MAIZE_BROKEN: 0.6, BD_BROKEN_RICE: 0.6, BD_WHEAT_BRAN: 0.5, BD_GRAM_HUSK: 0.5, BD_MUSTARD_CAKE: 0.4, BD_SOY_CAKE: 0.4 };
    for (const bw of [250, 350, 450]) {
      const { set } = run(bw, 1.0, true);
      for (const t of set.rations) {
        for (const l of t.result.lines) {
          const per100 = caps[l.code];
          if (per100 !== undefined) expect(l.asFedKg, `bw${bw} ${t.tier} ${l.code}`).toBeLessThanOrEqual(((per100 * bw) / 100) * 1.5 + 0.05);
        }
      }
    }
  });
  it('a heavier animal eats proportionally more: total feed and concentrate grow with body weight', () => {
    const totals = [250, 350, 450].map((bw) => run(bw, 0.8, false).set.rations[1]!.result.totals);
    expect(totals[0]!.asFedKg).toBeLessThan(totals[1]!.asFedKg);
    expect(totals[1]!.asFedKg).toBeLessThan(totals[2]!.asFedKg);
    expect(totals[0]!.dmKg).toBeLessThan(totals[2]!.dmKg);
  });
});
