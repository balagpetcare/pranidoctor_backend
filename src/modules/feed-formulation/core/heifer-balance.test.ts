import { describe, expect, it } from 'vitest';
import { buildRationSet, computeRequirement, toFormulationIngredients } from './index.js';
import { KB_DAIRY } from './dairy-balance.test.js';

const heiferReq = (purpose: 'HEIFER' | 'GROWING', bw: number, adg: number) => {
  const r = computeRequirement({ purpose, breedGroup: 'EXOTIC', bodyWeightKg: bw, targetAdgKg: adg, ageMonths: 14 }).requirement;
  return { ...r, minimums: { ...r.minimums, ca: 0.2, p: 0.15 } };
};

describe('growing heifer / growing calf — grass-first, fibre-rich rations', () => {
  for (const purpose of ['HEIFER', 'GROWING'] as const) {
    for (const [bw, adg] of [[160, 0.5], [210, 0.5], [210, 0.7], [300, 0.7]] as const) {
      it(`${purpose} ${bw} kg @ ${adg} kg/day: all tiers qualified, >=60% roughage, grass dominates`, () => {
        const req = heiferReq(purpose, bw, adg);
        const { ingredients } = toFormulationIngredients(KB_DAIRY, { purpose });
        const set = buildRationSet(ingredients, req, purpose);
        const tiers = set.rations;
        for (const t of tiers) {
          expect(t.qualified, `${t.tier}: ${t.unmetBn.join(';')}`).toBe(true);
          expect(t.safety.roughagePercentDm).toBeGreaterThanOrEqual(59.4);
          const grass = t.result.lines.filter((l) => l.code === 'BD_NAPIER_GRASS' || l.code === 'BD_RICE_STRAW').reduce((a, l) => a + l.asFedKg, 0);
          expect(grass).toBeGreaterThan(bw * 0.02);
        }
        expect(tiers[0]!.result.totals.costTk).toBeLessThanOrEqual(tiers[2]!.result.totals.costTk + 0.01);
      });
    }
  }
});
