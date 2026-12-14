import { describe, expect, it } from 'vitest';
import {
  DUDH_MASTER_BANDS,
  FATTENING_GURU_BANDS,
  PD_PRODUCTS,
  pdFixedIngredient,
  pdGapFillRecord,
  planPdProducts,
  summarizeFixedDose,
} from './pd-products.js';

const animal = (purpose: Parameters<typeof planPdProducts>[0]['purpose'], bodyWeightKg = 350, milkKgPerDay?: number) => ({
  purpose,
  bodyWeightKg,
  ...(milkKgPerDay !== undefined ? { milkKgPerDay } : {}),
});

describe('planPdProducts — which product for which animal', () => {
  it('fattening: ফ্যাটেনিং গুরু only, dose by body weight band', () => {
    const grams = (w: number) => planPdProducts(animal('FATTENING', w)).fixed.map((f) => [f.product.code, f.gramsPerDay]);
    expect(grams(200)).toEqual([['PD_FATTENING_GURU', 125]]);
    expect(grams(250)).toEqual([['PD_FATTENING_GURU', 150]]);
    expect(grams(349)).toEqual([['PD_FATTENING_GURU', 150]]);
    expect(grams(350)).toEqual([['PD_FATTENING_GURU', 200]]);
    expect(grams(449)).toEqual([['PD_FATTENING_GURU', 200]]);
    expect(grams(450)).toEqual([['PD_FATTENING_GURU', 225]]);
    expect(planPdProducts(animal('FATTENING', 300)).gapFill.map((g) => g.code)).toEqual(['PD_CALCIUM_MASTER']);
  });
  it('fattening below 150 kg: nothing is set, and it says so', () => {
    const p = planPdProducts(animal('FATTENING', 120));
    expect(p.fixed).toEqual([]);
    expect(p.warnings.map((w) => w.code)).toEqual(['PD_BELOW_WEIGHT_RANGE']);
  });
  it('lactating cow: দুধ মাস্টার by milk litres + ক্যালসিয়াম মাস্টার as a gap-filler', () => {
    const grams = (kg: number) => planPdProducts(animal('DAIRY', 400, kg)).fixed[0]!.gramsPerDay;
    expect(grams(0)).toBe(100);
    expect(grams(6)).toBe(100); // 5.8 L
    expect(grams(8)).toBe(125); // 7.8 L
    expect(grams(12)).toBe(125); // 11.7 L
    expect(grams(14)).toBe(175); // 13.6 L
    expect(grams(18)).toBe(175); // 17.5 L
    const p = planPdProducts(animal('DAIRY', 400, 12));
    expect(p.fixed.map((f) => f.product.code)).toEqual(['PD_DUDH_MASTER']);
    expect(p.gapFill.map((g) => g.code)).toEqual(['PD_CALCIUM_MASTER']);
  });
  it('more than 18 litres: 200 g and a Hi-tier warning', () => {
    const p = planPdProducts(animal('DAIRY', 450, 22));
    expect(p.fixed[0]!.gramsPerDay).toBe(200);
    expect(p.warnings.map((w) => w.code)).toContain('PD_HI_TIER_NEEDED');
  });
  it('dry / pregnant cows and heifers: দুধ মাস্টার (smallest dose) plus ক্যালসিয়াম মাস্টার as the Ca/P gap-fill', () => {
    for (const purpose of ['DRY_PREGNANT', 'DRY_OPEN', 'HEIFER'] as const) {
      const p = planPdProducts(animal(purpose, 250));
      expect(p.fixed.map((f) => [f.product.code, f.gramsPerDay])).toEqual([['PD_DUDH_MASTER', 100]]);
      expect(p.fixed[0]!.needsVetReview).toBe(true);
      expect(p.gapFill.map((g) => g.code)).toEqual(['PD_CALCIUM_MASTER']);
    }
  });
  it('growing (male) animals: ফ্যাটেনিং গুরু by weight band plus ক্যালসিয়াম মাস্টার — never দুধ মাস্টার', () => {
    const p = planPdProducts(animal('GROWING', 200));
    expect(p.fixed.map((f) => [f.product.code, f.gramsPerDay])).toEqual([['PD_FATTENING_GURU', 125]]);
    expect(p.gapFill.map((g) => g.code)).toEqual(['PD_CALCIUM_MASTER']);
    const small = planPdProducts(animal('GROWING', 100));
    expect(small.fixed).toEqual([]);
    expect(small.warnings.map((w) => w.code)).toContain('PD_BELOW_WEIGHT_RANGE');
  });
  it('calves get no fixed-dose PD product, only the calcium master as gap-fill', () => {
    const p = planPdProducts(animal('CALF', 120));
    expect(p.fixed).toEqual([]);
    expect(p.gapFill.map((g) => g.code)).toEqual(['PD_CALCIUM_MASTER']);
  });
  it('the dose tables are in ascending order (so a higher weight / milk never gets less)', () => {
    const f = FATTENING_GURU_BANDS.map((b) => b.gramsPerDay);
    const d = DUDH_MASTER_BANDS.map((b) => b.gramsPerDay);
    expect([...f].sort((a, b) => a - b)).toEqual(f);
    expect([...d].sort((a, b) => a - b)).toEqual(d);
  });
});

describe('pdFixedIngredient', () => {
  it('fixes the share of the dry matter so the ration carries exactly the daily dose', () => {
    const dose = planPdProducts(animal('FATTENING', 300)).fixed[0]!; // 150 g
    const ing = pdFixedIngredient(dose, 8, 300);
    // 0.150 kg as-fed × 95% DM = 0.1425 kg DM of an 8 kg DM intake
    expect(ing.minPercentDm).toBeCloseTo((0.1425 / 8) * 100, 6);
    expect(ing.maxPercentDm).toBe(ing.minPercentDm);
    expect(ing.klass).toBe('ADDITIVE');
    // composition is on a DRY-MATTER basis: 10.1 % Ca as fed → 10.63 % of DM
    expect(ing.composition.ca).toBeCloseTo(10.1 / 0.95, 6);
    // no protein / energy / fibre — but zeros, not unknown, so a fibre limit never drops it
    expect(ing.composition.cp).toBe(0);
    expect(ing.composition.ndf).toBe(0);
  });
  it('দুধ মাস্টার adds no calcium (dry cows)', () => {
    const dose = planPdProducts(animal('DRY_PREGNANT', 400)).fixed[0]!;
    expect(pdFixedIngredient(dose, 9, 400).composition.ca).toBe(0);
  });
});

describe('pdGapFillRecord / summarizeFixedDose', () => {
  it('ক্যালসিয়াম মাস্টার is a MINERAL record with Ca and P', () => {
    const r = pdGapFillRecord(PD_PRODUCTS.PD_CALCIUM_MASTER);
    expect(r.klass).toBe('MINERAL');
    expect(Number(r.caPercent)).toBeCloseTo(22 / 0.95, 6);
    expect(Number(r.pPercent)).toBeCloseTo(18 / 0.95, 6);
  });
  it('monthly kg and cost for the farmer', () => {
    const dose = planPdProducts(animal('FATTENING', 300)).fixed[0]!; // 150 g/day
    const s = summarizeFixedDose(dose, 300, true);
    expect(s.kgPerMonth).toBe(4.5);
    expect(s.costTkPerDay).toBe(45);
    expect(s.costTkPerMonth).toBe(1350);
    expect(s.priceEstimated).toBe(true);
  });
});
