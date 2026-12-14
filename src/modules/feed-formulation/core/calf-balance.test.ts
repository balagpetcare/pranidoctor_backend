import { describe, expect, it } from 'vitest';
import { buildRationSet, computeRequirement, toFormulationIngredients } from './index.js';
import { KB_DAIRY } from './dairy-balance.test.js';

describe('weaned calf (over 3 months): complete, safe, with real straw', () => {
  for (const [bw, age] of [[85, 5], [120, 6], [160, 9], [210, 12]] as const) {
    it(`calf ${bw} kg / ${age} months: no tier is blocked and straw is present beside the grass`, () => {
      const r0 = computeRequirement({ purpose: 'CALF', breedGroup: 'EXOTIC', bodyWeightKg: bw, ageMonths: age }).requirement;
      const req = { ...r0, minimums: { ...r0.minimums, ca: 0.2, p: 0.15 } };
      const { ingredients } = toFormulationIngredients(KB_DAIRY, { purpose: 'CALF' });
      const set = buildRationSet(ingredients, req, 'CALF');
      for (const t of set.rations) {
        expect(t.qualified, `${t.tier}: ${t.unmetBn.join(';')}`).toBe(true);
        expect(t.safety.blocked, t.safety.blockReasonsBn.join(';')).toBe(false);
        const straw = t.result.lines.filter((l) => l.code === 'BD_RICE_STRAW').reduce((a, l) => a + l.dmKg, 0);
        expect(straw).toBeGreaterThan(0);
      }
      expect(set.recommended).not.toBeNull();
      const costs = set.rations.map((t) => t.result.totals.costTk);
      expect(costs[0]!).toBeLessThanOrEqual(costs[1]! + 0.01);
      expect(costs[1]!).toBeLessThanOrEqual(costs[2]! + 0.01);
    });
  }
});
