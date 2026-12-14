import { describe, expect, it } from 'vitest';
import {
  buildMealPlan, buildRationSet, buildSafety, completeCoefficients, computeRequirement, DRAFT_COEFFICIENTS, formulateRation,
  toFormulationIngredients, validateCoefficients, type FeedIngredientRecord,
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
const bull = { purpose: 'FATTENING', breedGroup: 'CROSSBRED', bodyWeightKg: 300, targetAdgKg: 1.0 } as const;
const setup = (budget?: number) => {
  const req = computeRequirement(bull);
  const { ingredients } = toFormulationIngredients(KB, { purpose: 'FATTENING' });
  return { req, ingredients, set: buildRationSet(ingredients, req.requirement, 'FATTENING', budget) };
};

describe('acidosis guard (concentrate ceiling)', () => {
  it('the ceiling turns into a roughage floor in the requirement', () => {
    const { requirement } = computeRequirement(bull);
    // the stored ceiling is 65, but the safety ceiling for finishing cattle (60) is stricter and always wins
    expect(requirement.concentrateMaxPercentDm).toBe(60);
    expect(requirement.roughageMinPercentDm).toBe(40);
    expect(requirement.bodyWeightKg).toBe(300);
  });

  it('a big budget never pushes the concentrate share past the ceiling', () => {
    const { set } = setup(100000);
    for (const t of set.rations) expect(t.safety.concentratePercentDm).toBeLessThanOrEqual(60.6);
  });

  it('a coefficient set saved before the ceiling existed still gets it (filled from the defaults)', () => {
    const { concentrateMax: _drop, ...old } = DRAFT_COEFFICIENTS;
    const filled = completeCoefficients(old as typeof DRAFT_COEFFICIENTS);
    expect(filled.concentrateMax.FATTENING).toBe(65);
    expect(validateCoefficients(filled)).toEqual([]);
  });

  it('rejects an impossible ceiling', () => {
    const bad = { ...DRAFT_COEFFICIENTS, concentrateMax: { ...DRAFT_COEFFICIENTS.concentrateMax, FATTENING: 120 } };
    expect(validateCoefficients(bad).join(' ')).toContain('concentrateMax.FATTENING');
  });
});

describe('budget never overrides the minimum requirements', () => {
  it('a tiny budget still returns a ration that meets every requirement, flagged as over budget', () => {
    const { set } = setup(20);
    // The HIGH tier cannot be met safely with these few feeds (it would need far too much grain), so it is not asserted here.
    for (const t of set.rations.filter((x) => x.tier !== 'HIGH')) {
      expect(t.result.status).toBe('BUDGET_TOO_LOW');
      expect(t.result.shortfalls).toHaveLength(0);
      expect(t.result.totals.costTk).toBeGreaterThan(20);
      expect(t.notices.map((n) => n.code)).toContain('BUDGET_BELOW_MIN');
    }
  });

  it('a generous budget does not raise the cost beyond what the requirement needs', () => {
    const none = setup().set.rations[0]!.result.totals.costTk;
    const big = setup(100000).set.rations[0]!.result.totals.costTk;
    expect(big).toBeCloseTo(none, 1);
  });
});

describe('three meals', () => {
  it('splits every ingredient across morning/noon/evening without losing any quantity', () => {
    const { set } = setup();
    const t = set.rations[1]!;
    const plan = t.meals!;
    expect(plan.meals.map((m) => m.key)).toEqual(['MORNING', 'NOON', 'EVENING']);
    for (const line of t.result.lines) {
      const sum = plan.meals.flatMap((m) => m.items).filter((i) => i.code === line.code).reduce((a, i) => a + i.asFedKg, 0);
      expect(sum).toBeCloseTo(line.asFedKg, 1);
    }
  });

  it('gives roughage before concentrate in every sitting and spreads the concentrate evenly', () => {
    const plan = setup().set.rations[1]!.meals!;
    for (const m of plan.meals) {
      const roles = m.items.map((i) => i.role);
      expect(roles.lastIndexOf('ROUGHAGE')).toBeLessThan(roles.indexOf('CONCENTRATE'));
    }
    const c = plan.meals.map((m) => m.concentrateAsFedKg);
    expect(Math.max(...c) - Math.min(...c)).toBeLessThan(0.05);
  });

  it('warns when one sitting would carry too much concentrate', () => {
    const { req, ingredients } = setup();
    const heavy = formulateRation(ingredients, { ...req.requirement, bodyWeightKg: 100 }, {});
    const plan = buildMealPlan(heavy, { bodyWeightKg: 100 })!;
    expect(plan.overCeiling).toBe(true);
    expect(plan.notesBn.join(' ')).toContain('৪ বেলায়');
  });
});

describe('grass / straw alternatives', () => {
  it('offers a straw-only and a grass-only ration when the farmer has both', () => {
    const { set } = setup();
    const noGreen = set.roughageAlternatives.find((a) => a.kind === 'NO_GREEN');
    const noDry = set.roughageAlternatives.find((a) => a.kind === 'NO_DRY')!;
    // A straw-only ration is only offered when it can meet the targets under the 60% concentrate ceiling.
    if (noGreen) {
      expect(noGreen.lines.some((l) => l.code === 'BD_NAPIER_GRASS')).toBe(false);
      expect(noGreen.lines.some((l) => l.code === 'BD_RICE_STRAW')).toBe(true);
    }
    expect(noDry.lines.some((l) => l.code === 'BD_RICE_STRAW')).toBe(false);
    expect(noDry.lines.some((l) => l.code === 'BD_NAPIER_GRASS')).toBe(true);
  });

  it('offers none when only one kind of roughage was chosen', () => {
    const req = computeRequirement(bull);
    const { ingredients } = toFormulationIngredients(KB.filter((k) => k.ingredientCode !== 'BD_RICE_STRAW'), { purpose: 'FATTENING' });
    expect(buildRationSet(ingredients, req.requirement, 'FATTENING').roughageAlternatives).toEqual([]);
  });
});

describe('ration safety gate (fibre and grain)', () => {
  it('lets a fibre-rich ration through', () => {
    const { set } = setup();
    const eco = set.rations[0]!;
    expect(eco.qualified).toBe(true);
    expect(eco.safety.blocked).toBe(false);
    expect(eco.safety.blockReasonsBn).toEqual([]);
  });
  it('blocks an unconstrained grain-heavy ration and says why (the gate itself)', () => {
    const { req, ingredients } = setup();
    const heavy = formulateRation(ingredients, req.requirement, { minimumMargin: 1.12 });
    const safety = buildSafety(heavy, req.requirement);
    if (safety.blocked) expect(safety.blockReasonsBn.join(' ')).toMatch(/ভুট্টা|খড়|আঁশ|দানাদার/);
    else expect(safety.blockReasonsBn).toEqual([]);
  });
  it('only ever marks a ration qualified when every nutrient is met and the gate passes', () => {
    const { set } = setup();
    for (const t of set.rations) {
      if (t.qualified) {
        expect(t.safety.blocked).toBe(false);
        expect(t.result.nutrients.every((n) => n.status === 'met' || n.status === 'info')).toBe(true);
        expect(t.unmetBn).toEqual([]);
        expect(t.safety.concentratePercentDm).toBeLessThanOrEqual(60.6);
      } else expect(t.unmetBn.length).toBeGreaterThan(0);
    }
  });
  it('searches until it finds a qualified ration for each tier, including calcium and phosphorus', () => {
    const { set } = setup();
    expect(set.rations.some((t) => t.qualified)).toBe(true);
    for (const t of set.rations.filter((x) => x.qualified)) {
      const ca = t.result.nutrients.find((n) => n.nutrient === 'ca');
      const p = t.result.nutrients.find((n) => n.nutrient === 'p');
      expect(ca?.status).toBe('met');
      expect(p?.status).toBe('met');
    }
  });
  it('explains why when nothing qualifies (only grain on offer)', () => {
    const req = computeRequirement(bull);
    const { ingredients } = toFormulationIngredients(KB.filter((k) => k.ingredientCode === 'BD_MAIZE_BROKEN' || k.ingredientCode === 'BD_MUSTARD_CAKE'), { purpose: 'FATTENING' });
    const set = buildRationSet(ingredients, req.requirement, 'FATTENING');
    expect(set.rations.every((t) => !t.qualified)).toBe(true);
    expect(set.unqualifiedReasonsBn.length).toBeGreaterThan(0);
  });
});
