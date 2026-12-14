import { describe, expect, it } from 'vitest';
import { DRAFT_COEFFICIENTS, type FeedIngredientRecord, type MainPrice } from '../core/index.js';
import { generateRationOptions, type FeedStore } from './feed-formulation.service.js';

const rec = (code: string, o: Partial<FeedIngredientRecord> & { dmPercent: number }): FeedIngredientRecord => ({ ingredientCode: code, nameBn: code, ...o });
const RECORDS: FeedIngredientRecord[] = [
  rec('BD_RICE_STRAW', { dmPercent: 90, cpPercent: 4, tdnPercent: 40, ndfPercent: 70, caPercent: 0.3, pPercent: 0.1, meValueMjPerKg: 6, avgPriceBdtPerKg: 10 }),
  rec('BD_NAPIER_GRASS', { dmPercent: 18, cpPercent: 9.7, tdnPercent: 54, ndfPercent: 71, caPercent: 0.36, pPercent: 0.29, meValueMjPerKg: 8.2, avgPriceBdtPerKg: 3 }),
  rec('BD_MAIZE_SILAGE', { dmPercent: 32, cpPercent: 7, tdnPercent: 71, ndfPercent: 44, caPercent: 0.2, pPercent: 0.17, meValueMjPerKg: 10.8, avgPriceBdtPerKg: 6 }),
  rec('BD_MAIZE_BROKEN', { dmPercent: 87, cpPercent: 9.7, tdnPercent: 89, ndfPercent: 13, caPercent: 0.07, pPercent: 0.34, meValueMjPerKg: 13.5, avgPriceBdtPerKg: 40 }),
  rec('BD_MUSTARD_CAKE', { dmPercent: 92, cpPercent: 34, tdnPercent: 86, ndfPercent: 29, caPercent: 0.8, pPercent: 1.2, meValueMjPerKg: 13, avgPriceBdtPerKg: 45 }),
  // looks like the cheapest, perfect feed, but has NO market price: the engine would drop it if the farmer added it
  rec('BD_NO_PRICE_FEED', { dmPercent: 90, cpPercent: 30, tdnPercent: 90, ndfPercent: 20, caPercent: 1, pPercent: 1, meValueMjPerKg: 13.5, avgPriceBdtPerKg: 1 }),
];
const MAIN: MainPrice[] = ['BD_RICE_STRAW:10', 'BD_NAPIER_GRASS:3', 'BD_MAIZE_SILAGE:6', 'BD_MAIZE_BROKEN:40', 'BD_MUSTARD_CAKE:45'].map((s) => {
  const [code, p] = s.split(':');
  return { code: code!, priceTkPerKg: Number(p), confirmedAt: '2026-11-05', approved: true };
});
const store = (): FeedStore => ({ getActiveCoefficients: async () => DRAFT_COEFFICIENTS, listIngredientRecords: async () => RECORDS, listMainPrices: async () => MAIN });

describe('"add these feeds" advice', () => {
  it('only recommends feeds that have a price, and following it gives a ration', async () => {
    let codes = ['BD_RICE_STRAW', 'BD_NAPIER_GRASS', 'BD_MAIZE_SILAGE'];
    const first = await generateRationOptions(store(), { animal: { purpose: 'FATTENING', breedGroup: 'CROSSBRED', bodyWeightKg: 210 }, ingredientCodes: codes, libraryOnly: true, now: new Date('2026-11-09') });
    if (!first.ok) throw new Error('expected ok');
    expect(first.rations.rations.some((r) => r.qualified)).toBe(false);
    expect(first.advice?.kind).toBe('ADD_FEEDS');
    const add = first.advice!.addFeeds.map((f) => f.code);
    expect(add).not.toContain('BD_NO_PRICE_FEED');
    codes = [...codes, ...add];
    const second = await generateRationOptions(store(), { animal: { purpose: 'FATTENING', breedGroup: 'CROSSBRED', bodyWeightKg: 210 }, ingredientCodes: codes, libraryOnly: true, now: new Date('2026-11-09') });
    if (!second.ok) throw new Error('expected ok');
    expect(second.rations.rations.some((r) => r.qualified)).toBe(true);
  });
});
