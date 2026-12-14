import { describe, expect, it } from 'vitest';
import { adviseFeeds, canCompleteRation, computeRequirement, toFormulationIngredients, type FeedIngredientRecord } from './index.js';
import { KB_DAIRY } from './dairy-balance.test.js';

const rec = (code: string, o: Partial<FeedIngredientRecord> & { dmPercent: number }): FeedIngredientRecord => ({ ingredientCode: code, nameBn: code, ...o });

describe('advice when only calcium is short', () => {
  it('names the mineral product, not a cheap feed that happens to carry calcium', () => {
    const purpose = 'GROWING' as const;
    const req = computeRequirement({ purpose, breedGroup: 'CROSSBRED', bodyWeightKg: 130, ageMonths: 7 }).requirement;
    const base = toFormulationIngredients(KB_DAIRY, { purpose }).ingredients;
    expect(canCompleteRation(base, req, purpose)).toBe(false); // calcium 0.5% cannot be met from these feeds
    const cand = toFormulationIngredients(
      [
        rec('BD_BANANA_STEM', { dmPercent: 6, cpPercent: 4, tdnPercent: 50, ndfPercent: 60, caPercent: 1.6, pPercent: 0.2, meValueMjPerKg: 7.5, avgPriceBdtPerKg: 2 }),
        rec('BD_DCP', { dmPercent: 98, cpPercent: 0, tdnPercent: 0, ndfPercent: 0, caPercent: 24, pPercent: 18, meValueMjPerKg: 0, avgPriceBdtPerKg: 110, klass: 'MINERAL' }),
      ],
      { purpose },
    ).ingredients;
    const advice = adviseFeeds(base, cand, req, purpose);
    expect(advice.feasible).toBe(true);
    expect(advice.addCodes).toEqual(['BD_DCP']);
  });
});
