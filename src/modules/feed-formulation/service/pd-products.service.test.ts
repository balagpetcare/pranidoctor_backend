import { describe, expect, it } from 'vitest';
import { DRAFT_COEFFICIENTS, type FeedIngredientRecord, type MainPrice, type PdProductConfig } from '../core/index.js';
import { generateRationOptions, type FeedStore, type RationRequestInput } from './feed-formulation.service.js';

const rec = (code: string, o: Partial<FeedIngredientRecord> & { dmPercent: number }): FeedIngredientRecord => ({ ingredientCode: code, nameBn: code, ...o });
const RECORDS: FeedIngredientRecord[] = [
  rec('BD_DCP', { dmPercent: 98, caPercent: 22, pPercent: 18, avgPriceBdtPerKg: 110 }),
  rec('BD_NAPIER_GRASS', { dmPercent: 22, cpPercent: 9, tdnPercent: 55, ndfPercent: 65, caPercent: 0.5, pPercent: 0.2, meValueMjPerKg: 8.5, avgPriceBdtPerKg: 3 }),
  rec('BD_RICE_STRAW', { dmPercent: 90, cpPercent: 3.5, tdnPercent: 45, ndfPercent: 75, caPercent: 0.2, pPercent: 0.08, meValueMjPerKg: 6.5, avgPriceBdtPerKg: 10 }),
  rec('BD_MAIZE_BROKEN', { dmPercent: 88, cpPercent: 9, tdnPercent: 82, ndfPercent: 12, caPercent: 0.03, pPercent: 0.3, meValueMjPerKg: 13, avgPriceBdtPerKg: 40 }),
  rec('BD_MUSTARD_CAKE', { dmPercent: 90, cpPercent: 34, tdnPercent: 72, ndfPercent: 28, caPercent: 0.7, pPercent: 1.0, meValueMjPerKg: 11.5, avgPriceBdtPerKg: 45 }),
  rec('BD_RICE_POLISH', { dmPercent: 90, cpPercent: 12, tdnPercent: 80, ndfPercent: 18, caPercent: 0.1, pPercent: 1.3, meValueMjPerKg: 12.5, avgPriceBdtPerKg: 30 }),
  rec('BD_SOYBEAN_MEAL', { dmPercent: 90, cpPercent: 46, tdnPercent: 80, ndfPercent: 15, caPercent: 0.35, pPercent: 0.7, meValueMjPerKg: 12.5, avgPriceBdtPerKg: 66 }),
  rec('BD_MAIZE_SILAGE', { dmPercent: 30, cpPercent: 8, tdnPercent: 65, ndfPercent: 50, caPercent: 0.3, pPercent: 0.2, meValueMjPerKg: 10, avgPriceBdtPerKg: 6 }),
  rec('BD_WHEAT_BRAN', { dmPercent: 89, cpPercent: 15, tdnPercent: 68, ndfPercent: 42, caPercent: 0.12, pPercent: 1.1, meValueMjPerKg: 11, avgPriceBdtPerKg: 35 }),
];
const MAIN: MainPrice[] = ['BD_NAPIER_GRASS:3', 'BD_RICE_STRAW:10', 'BD_MAIZE_BROKEN:40', 'BD_RICE_POLISH:30', 'BD_SOYBEAN_MEAL:66', 'BD_MAIZE_SILAGE:6', 'BD_MUSTARD_CAKE:45', 'BD_WHEAT_BRAN:35'].map((s) => {
  const [code, p] = s.split(':');
  return { code: code!, priceTkPerKg: Number(p), confirmedAt: '2026-11-05', approved: true };
});
const store = (extraPrices: MainPrice[] = [], pdConfig?: PdProductConfig): FeedStore => ({
  getActiveCoefficients: async () => DRAFT_COEFFICIENTS,
  listIngredientRecords: async () => RECORDS,
  listMainPrices: async () => [...MAIN, ...extraPrices],
  ...(pdConfig ? { getPdProductConfig: async () => pdConfig } : {}),
});
const codes = ['BD_NAPIER_GRASS', 'BD_RICE_STRAW', 'BD_MAIZE_BROKEN', 'BD_MUSTARD_CAKE', 'BD_WHEAT_BRAN', 'BD_RICE_POLISH', 'BD_SOYBEAN_MEAL', 'BD_MAIZE_SILAGE'];
const req = (animal: RationRequestInput['animal']): RationRequestInput => ({ animal, ingredientCodes: codes, now: new Date('2026-11-09') });

describe('PD products inside the ration engine', () => {
  it('fattening: ফ্যাটেনিং গুরু is in EVERY ration at the exact weight-band dose, with its calcium counted', async () => {
    const o = await generateRationOptions(store(), req({ purpose: 'FATTENING', breedGroup: 'CROSSBRED', bodyWeightKg: 300 }));
    if (!o.ok) throw new Error('expected ok');
    expect(o.pdProducts?.fixed.map((f) => [f.code, f.gramsPerDay])).toEqual([['PD_FATTENING_GURU', 150]]);
    expect(o.pdProducts?.gapFillCodes).toEqual(['PD_CALCIUM_MASTER']);
    for (const t of o.rations.rations) {
      expect(t.qualified, `tier ${t.tier} must solve`).toBe(true);
      const line = t.result.lines.find((l) => l.code === 'PD_FATTENING_GURU');
      expect(line, `tier ${t.tier}`).toBeDefined();
      expect(line!.asFedKg).toBeCloseTo(0.15, 3);
      expect(line!.nameBn).toBe('প্রাণী ডাক্তার ফ্যাটেনিং গুরু');
    }
    expect(o.pdProducts?.fixed[0]?.priceEstimated).toBe(true);
    expect(o.pdProducts?.fixed[0]?.costTkPerMonth).toBe(1350);
  });

  it('an approved admin price for the product code wins over the default', async () => {
    const o = await generateRationOptions(store([{ code: 'PD_FATTENING_GURU', priceTkPerKg: 280, confirmedAt: '2026-11-05', approved: true }]), req({ purpose: 'FATTENING', breedGroup: 'CROSSBRED', bodyWeightKg: 300 }));
    if (!o.ok) throw new Error('expected ok');
    expect(o.pdProducts?.fixed[0]?.priceTkPerKg).toBe(280);
    expect(o.pdProducts?.fixed[0]?.priceEstimated).toBe(false);
  });

  it('lactating cow: দুধ মাস্টার at the milk-band dose, generic DCP replaced by ক্যালসিয়াম মাস্টার', async () => {
    const o = await generateRationOptions(store(), req({ purpose: 'DAIRY', breedGroup: 'CROSSBRED', bodyWeightKg: 400, milkKgPerDay: 12 })); // ~11.7 L
    if (!o.ok) throw new Error('expected ok');
    expect(o.pdProducts?.fixed.map((f) => [f.code, f.gramsPerDay])).toEqual([['PD_DUDH_MASTER', 125]]);
    expect(o.pdProducts?.gapFillCodes).toEqual(['PD_CALCIUM_MASTER']);
    expect(o.autoAdded.map((a) => a.code)).toContain('PD_CALCIUM_MASTER');
    expect(o.autoAdded.map((a) => a.code)).not.toContain('BD_DCP');
    for (const t of o.rations.rations) {
      expect(t.result.lines.find((l) => l.code === 'BD_DCP')).toBeUndefined();
      expect(t.qualified, `tier ${t.tier} must solve`).toBe(true);
      expect(t.result.lines.find((l) => l.code === 'PD_DUDH_MASTER')?.asFedKg).toBeCloseTo(0.125, 3);
      // the Ca / P shortfall is filled by ক্যালসিয়াম মাস্টার (quantity decided by the optimiser)
      expect(t.result.lines.find((l) => l.code === 'PD_CALCIUM_MASTER')?.asFedKg ?? 0).toBeGreaterThan(0);
    }
  });

  it('dry / pregnant cow: দুধ মাস্টার plus ক্যালসিয়াম মাস্টার as the Ca/P gap-fill (no generic DCP)', async () => {
    const o = await generateRationOptions(store(), req({ purpose: 'DRY_PREGNANT', breedGroup: 'CROSSBRED', bodyWeightKg: 380, gestationDay: 230 }));
    if (!o.ok) throw new Error('expected ok');
    expect(o.pdProducts?.fixed.map((f) => [f.code, f.gramsPerDay])).toEqual([['PD_DUDH_MASTER', 100]]);
    expect(o.pdProducts?.gapFillCodes).toEqual(['PD_CALCIUM_MASTER']);
    expect(o.autoAdded.map((a) => a.code)).not.toContain('BD_DCP');
    for (const t of o.rations.rations) expect(t.qualified, `tier ${t.tier} must solve`).toBe(true);
  });

  it('heifer: দুধ মাস্টার plus ক্যালসিয়াম মাস্টার as the Ca/P gap-fill', async () => {
    const o = await generateRationOptions(store(), req({ purpose: 'HEIFER', breedGroup: 'CROSSBRED', bodyWeightKg: 380 }));
    if (!o.ok) throw new Error('expected ok');
    expect(o.pdProducts?.fixed.map((f) => [f.code, f.gramsPerDay])).toEqual([['PD_DUDH_MASTER', 100]]);
    expect(o.pdProducts?.gapFillCodes).toEqual(['PD_CALCIUM_MASTER']);
    expect(o.autoAdded.map((a) => a.code)).not.toContain('BD_DCP');
  });

  it('can be switched off (usePdProducts: false) — the ration is the old one', async () => {
    const o = await generateRationOptions(store(), { ...req({ purpose: 'FATTENING', breedGroup: 'CROSSBRED', bodyWeightKg: 300 }), usePdProducts: false });
    if (!o.ok) throw new Error('expected ok');
    expect(o.pdProducts).toBeNull();
    for (const t of o.rations.rations) expect(t.result.lines.find((l) => l.code.startsWith('PD_'))).toBeUndefined();
  });

  it("the admin's saved changes drive the live ration: new dose table, new name, new default price", async () => {
    const cfg: PdProductConfig = {
      version: 1,
      audit: [],
      items: {
        PD_FATTENING_GURU: {
          code: 'PD_FATTENING_GURU',
          nameBn: 'প্রাণী ডাক্তার ফ্যাটেনিং গুরু প্লাস',
          defaultPriceTkPerKg: 320,
          fatteningBands: [
            { minKg: 100, gramsPerDay: 110 },
            { minKg: 280, gramsPerDay: 170 },
          ],
        },
      },
    };
    const o = await generateRationOptions(store([], cfg), req({ purpose: 'FATTENING', breedGroup: 'CROSSBRED', bodyWeightKg: 300 }));
    if (!o.ok) throw new Error('expected ok');
    expect(o.pdProducts?.fixed.map((f) => [f.code, f.gramsPerDay, f.priceTkPerKg])).toEqual([['PD_FATTENING_GURU', 170, 320]]);
    for (const t of o.rations.rations) {
      expect(t.qualified).toBe(true);
      const line = t.result.lines.find((l) => l.code === 'PD_FATTENING_GURU');
      expect(line?.asFedKg).toBeCloseTo(0.17, 3);
      expect(line?.nameBn).toBe('প্রাণী ডাক্তার ফ্যাটেনিং গুরু প্লাস');
    }
  });

  it('a product an admin switched off is not in any ration', async () => {
    const cfg: PdProductConfig = { version: 1, audit: [], items: { PD_FATTENING_GURU: { code: 'PD_FATTENING_GURU', status: 'DISABLED' } } };
    const o = await generateRationOptions(store([], cfg), req({ purpose: 'FATTENING', breedGroup: 'CROSSBRED', bodyWeightKg: 300 }));
    if (!o.ok) throw new Error('expected ok');
    expect(o.pdProducts?.fixed ?? []).toEqual([]);
    for (const t of o.rations.rations) expect(t.result.lines.find((l) => l.code.startsWith('PD_'))).toBeUndefined();
  });
});
