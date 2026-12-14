import { describe, expect, it } from 'vitest';
import { KB_DAIRY } from './dairy-balance.test.js';
import {
  applySpecs, buildRationSet, caPhosphorusReport, computeRequirement, findDuplicateIdentity, mergeCatalogue, normaliseConfig, pickSpec, toFormulationIngredients,
  validateProfile, validateSpec, type FeedIngredientRecord, type IngredientProfile, type IngredientSpec,
} from './index.js';

/** The profile the admin saves for the new ingredient. Every number lives here (database), none in the engine. */
const CARB: IngredientProfile = {
  code: 'MIN-CAL-CARB',
  custom: true,
  nameEn: 'Calcium Carbonate (Feed Grade)',
  nameBn: 'ক্যালসিয়াম কার্বনেট (ফিড গ্রেড)',
  shortName: 'Feed Calcium',
  chemicalFormula: 'CaCO3',
  categoryLabel: 'Mineral Supplement',
  primaryFunction: 'Calcium supplementation without intentionally adding phosphorus.',
  klass: 'MINERAL',
  selection: 'MANUAL',
  composition: { dmPercent: 99, caPercent: 39, pPercent: 0, cpPercent: 0, tdnPercent: 0, meValueMjPerKg: 0, ndfPercent: 0 },
  compositionRange: { caPercent: { min: 38, max: 40 } },
  evidence: 'PROXY',
  sourceNote: 'Feed-grade limestone, CaCO3 (theoretical Ca 40%); confirm with the supplier COA',
};

const DCP_REC: FeedIngredientRecord = { ingredientCode: 'BD_DCP', nameBn: 'ডাইক্যালসিয়াম ফসফেট', nameEn: 'Dicalcium phosphate (DCP)', dmPercent: 96, caPercent: 22, pPercent: 18, avgPriceBdtPerKg: 110, klass: 'MINERAL' };

describe('MIN-CAL-CARB profile', () => {
  it('is a valid new ingredient (hyphenated code, Ca 39 %, P 0 %)', () => {
    expect(validateProfile(CARB, new Set(['BD_DCP']))).toEqual([]);
  });
  it('rejects a default outside its own range and a calcium value above the physical limit', () => {
    expect(validateProfile({ ...CARB, composition: { ...CARB.composition, caPercent: 45 } }, new Set()).length).toBeGreaterThan(0);
    expect(validateProfile({ ...CARB, composition: { ...CARB.composition, caPercent: 37 } }, new Set()).join(' ')).toMatch(/outside 38–40/);
  });
  it('still rejects a malformed code', () => {
    expect(validateProfile({ ...CARB, code: 'min-cal-carb' }, new Set()).join(' ')).toMatch(/code must be/);
  });
});

describe('duplicate prevention', () => {
  const dcp = { code: 'BD_DCP', names: ['ডাইক্যালসিয়াম ফসফেট', 'Dicalcium phosphate (DCP)', 'DCP'], formula: 'CaHPO4' };
  it('the existing DCP record is not a duplicate of calcium carbonate', () => {
    expect(findDuplicateIdentity(CARB, [dcp])).toEqual([]);
  });
  it('catches the same code written differently', () => {
    expect(findDuplicateIdentity({ ...CARB, code: 'MIN_CAL_CARB' }, [{ code: 'MIN-CAL-CARB', names: [] }]).join(' ')).toMatch(/same as the existing/);
  });
  it('catches the same name, an alias or the same formula under another code', () => {
    const existing = { code: 'BD_LIMESTONE', names: ['Limestone', 'Calcium Carbonate (Feed Grade)'], formula: 'CaCO3' };
    const msgs = findDuplicateIdentity(CARB, [existing]).join(' ');
    expect(msgs).toMatch(/name "Calcium Carbonate \(Feed Grade\)"/);
    expect(msgs).toMatch(/chemical formula CaCO3/);
    expect(findDuplicateIdentity({ ...CARB, nameEn: 'Feed lime', aliases: ['Limestone'], chemicalFormula: undefined }, [existing]).join(' ')).toMatch(/"Limestone"/);
  });
  it('never flags the profile against itself', () => {
    expect(findDuplicateIdentity(CARB, [{ code: 'MIN-CAL-CARB', names: ['Feed Calcium'], formula: 'CaCO3' }])).toEqual([]);
  });
});

describe('catalogue merge — DCP untouched, carbonate manual-only', () => {
  const config = normaliseConfig({ items: { 'MIN-CAL-CARB': CARB } });
  const merged = mergeCatalogue([DCP_REC], config);
  it('keeps the DCP record exactly as it was', () => {
    expect(merged.find((r) => r.ingredientCode === 'BD_DCP')).toEqual(DCP_REC);
  });
  it('adds the carbonate with database numbers and the manual-only flag', () => {
    const c = merged.find((r) => r.ingredientCode === 'MIN-CAL-CARB')!;
    expect(c).toMatchObject({ caPercent: 39, pPercent: 0, klass: 'MINERAL', manualOnly: true, dmPercent: 99 });
    expect(merged.find((r) => r.ingredientCode === 'BD_DCP')!.manualOnly).toBeUndefined();
  });
});

describe('Ca:P report', () => {
  it('bands', () => {
    expect(caPhosphorusReport(0.6, 0.4, 10).status).toBe('IDEAL'); // 1.5
    expect(caPhosphorusReport(0.5, 0.5, 10).status).toBe('BELOW_IDEAL'); // 1.0
    expect(caPhosphorusReport(0.3, 0.5, 10).status).toBe('LOW');
    expect(caPhosphorusReport(1.2, 0.4, 10).status).toBe('ABOVE_IDEAL'); // 3
    expect(caPhosphorusReport(2.5, 0.4, 10).status).toBe('HIGH');
    expect(caPhosphorusReport(0.6, 0, 10)).toMatchObject({ status: 'NO_PHOSPHORUS', ratio: null });
  });
  it('grams per day follow the dry matter', () => {
    expect(caPhosphorusReport(0.6, 0.3, 10)).toMatchObject({ caGramsPerDay: 60, pGramsPerDay: 30, ratio: 2 });
  });
});

describe('every solved ration carries a Ca:P report that follows its Ca / P sources', () => {
  const req = (() => {
    const r = computeRequirement({ purpose: 'DAIRY', breedGroup: 'CROSSBRED', bodyWeightKg: 380, milkKgPerDay: 8, milkFatPercent: 4, gestationDay: 160 }).requirement;
    return { ...r };
  })();
  const config = normaliseConfig({ items: { 'MIN-CAL-CARB': CARB } });
  const withCarb = mergeCatalogue([...KB_DAIRY, DCP_REC], config);
  const run = (records: FeedIngredientRecord[], prices: Record<string, number>) => {
    const { ingredients } = toFormulationIngredients(records, { purpose: 'DAIRY', priceOverrides: prices });
    return buildRationSet(ingredients, req, 'DAIRY');
  };
  const prices = { BD_DCP: 110, 'MIN-CAL-CARB': 12 };
  it('matches the lines of each ration (Ca and P recomputed from what is actually in it)', () => {
    const set = run(withCarb, prices);
    const comp = Object.fromEntries(toFormulationIngredients(withCarb, { purpose: 'DAIRY', priceOverrides: prices }).ingredients.map((i) => [i.code, i.composition]));
    for (const t of set.rations.filter((x) => x.qualified)) {
      const ca = t.result.lines.reduce((a, l) => a + (l.dmKg * (comp[l.code]?.ca ?? 0)) / 100, 0);
      const p = t.result.lines.reduce((a, l) => a + (l.dmKg * (comp[l.code]?.p ?? 0)) / 100, 0);
      expect(t.result.caPhosphorus, t.tier).toBeDefined();
      expect(Math.abs(t.result.caPhosphorus!.caGramsPerDay - ca * 1000)).toBeLessThanOrEqual(t.result.lines.length + 2);
      expect(Math.abs(t.result.caPhosphorus!.pGramsPerDay - p * 1000)).toBeLessThanOrEqual(t.result.lines.length + 2);
    }
  });
  it('a carbonate-only calcium source adds calcium and no phosphorus', () => {
    const only = [...KB_DAIRY.filter((r) => r.ingredientCode !== 'BD_GRAM_HUSK'), mergeCatalogue([], config)[0]!];
    const { ingredients } = toFormulationIngredients(only, { purpose: 'DAIRY', priceOverrides: { 'MIN-CAL-CARB': 12 } });
    const carb = ingredients.find((i) => i.code === 'MIN-CAL-CARB')!;
    expect(carb.composition.ca).toBe(39);
    expect(carb.composition.p).toBe(0);
    expect(carb.klass).toBe('MINERAL');
  });
});

describe('supplier COA and batch specs', () => {
  const spec = (o: Partial<IngredientSpec>): IngredientSpec => ({
    id: 's1', ingredientCode: 'MIN-CAL-CARB', scope: 'SUPPLIER', supplierCode: 'SUP-A', supplierName: 'Supplier A', batchNo: null,
    composition: { caPercent: 38.4 }, coaRef: 'COA-2026-001', analysedOn: '2026-11-20', validFrom: '2026-11-01', validUntil: '2027-05-01', status: 'ACTIVE', note: null, ...o,
  });
  const today = '2026-12-03';
  const specs = [spec({}), spec({ id: 'b1', scope: 'BATCH', batchNo: 'B-77', composition: { caPercent: 39.6, pPercent: 0.02 }, coaRef: 'COA-B77' })];

  it('batch beats supplier beats default', () => {
    expect(pickSpec(specs, 'MIN-CAL-CARB', { supplierCode: 'SUP-A', batchNo: 'B-77' }, today).level).toBe('BATCH');
    expect(pickSpec(specs, 'MIN-CAL-CARB', { supplierCode: 'SUP-A' }, today).level).toBe('SUPPLIER');
    expect(pickSpec(specs, 'MIN-CAL-CARB', undefined, today).level).toBe('DEFAULT');
  });
  it('falls back with a warning when the batch is unknown, archived or out of date', () => {
    const r1 = pickSpec(specs, 'MIN-CAL-CARB', { supplierCode: 'SUP-A', batchNo: 'B-99' }, today);
    expect(r1.level).toBe('SUPPLIER');
    expect(r1.warnings[0]?.code).toBe('BATCH_NOT_FOUND');
    const expired = [spec({ id: 'b1', scope: 'BATCH', batchNo: 'B-77', validUntil: '2026-12-01' })];
    expect(pickSpec(expired, 'MIN-CAL-CARB', { batchNo: 'B-77' }, today)).toMatchObject({ level: 'DEFAULT', warnings: [{ code: 'BATCH_EXPIRED' }] });
    const archived = [spec({ status: 'ARCHIVED' })];
    expect(pickSpec(archived, 'MIN-CAL-CARB', { supplierCode: 'SUP-A' }, today).warnings[0]?.code).toBe('SUPPLIER_SPEC_NOT_FOUND');
  });
  it('overrides only the analysed fields; everything else keeps the profile value', () => {
    const base = mergeCatalogue([DCP_REC], normaliseConfig({ items: { 'MIN-CAL-CARB': CARB } }));
    const out = applySpecs(base, specs, { 'MIN-CAL-CARB': { supplierCode: 'SUP-A', batchNo: 'B-77' } }, today, { 'MIN-CAL-CARB': CARB.compositionRange });
    const c = out.records.find((r) => r.ingredientCode === 'MIN-CAL-CARB')!;
    expect(c.caPercent).toBe(39.6);
    expect(c.pPercent).toBe(0.02);
    expect(c.dmPercent).toBe(99);
    expect(out.applied[0]).toMatchObject({ level: 'BATCH', batchNo: 'B-77', coaRef: 'COA-B77' });
    expect(out.records.find((r) => r.ingredientCode === 'BD_DCP')).toEqual(DCP_REC);
  });
  it('flags a COA outside the typical band but still applies it', () => {
    const base = mergeCatalogue([], normaliseConfig({ items: { 'MIN-CAL-CARB': CARB } }));
    const out = applySpecs(base, [spec({ composition: { caPercent: 36 } })], { 'MIN-CAL-CARB': { supplierCode: 'SUP-A' } }, today, { 'MIN-CAL-CARB': CARB.compositionRange });
    expect(out.records[0]!.caPercent).toBe(36);
    expect(out.warnings.map((w) => w.code)).toContain('SPEC_OUTSIDE_RANGE');
  });
  it('no selection → records pass through untouched', () => {
    const base = mergeCatalogue([DCP_REC], normaliseConfig({ items: { 'MIN-CAL-CARB': CARB } }));
    expect(applySpecs(base, specs, undefined, today).records).toEqual(base);
    expect(applySpecs(base, specs, {}, today).applied).toEqual([]);
  });
  it('validation', () => {
    expect(validateSpec(spec({}))).toEqual([]);
    expect(validateSpec(spec({ coaRef: '' })).join(' ')).toMatch(/coaRef/);
    expect(validateSpec(spec({ scope: 'BATCH', batchNo: null })).join(' ')).toMatch(/batchNo/);
    expect(validateSpec(spec({ composition: {} })).join(' ')).toMatch(/at least one/);
    expect(validateSpec(spec({ composition: { caPercent: 55 } })).length).toBeGreaterThan(0);
    expect(validateSpec(spec({ validFrom: '2027-01-01', validUntil: '2026-01-01' })).join(' ')).toMatch(/after/);
  });
});

describe('calf ration: a calcium source that was asked for really enters it', () => {
  const cfg = normaliseConfig({ items: { 'MIN-CAL-CARB': CARB } });
  const recs = mergeCatalogue(KB_DAIRY, cfg);
  const req = computeRequirement({ purpose: 'CALF', breedGroup: 'CROSSBRED', bodyWeightKg: 120, ageMonths: 5 } as never).requirement;
  const prices = { 'MIN-CAL-CARB': 85, BD_RICE_STRAW: 10, BD_NAPIER_GRASS: 3, BD_WHEAT_BRAN: 38 };
  const solve = (min?: number) => {
    const { ingredients } = toFormulationIngredients(recs, { purpose: 'CALF', priceOverrides: prices });
    return buildRationSet(ingredients.map((i) => (min !== undefined && i.code === 'MIN-CAL-CARB' ? { ...i, minPercentDm: min } : i)), req, 'CALF');
  };
  it.each([0.1, 0.5])('a required %s %% of carbonate is in every tier', (min) => {
    for (const t of solve(min).rations) {
      const line = t.result.lines.find((l) => l.code === 'MIN-CAL-CARB');
      expect(line, t.tier).toBeDefined();
      expect(line!.percentDm).toBeGreaterThanOrEqual(min - 0.05);
    }
  });
  it('without a request the carbonate is never added on cost alone', () => {
    for (const t of solve().rations) expect(t.result.lines.some((l) => l.code === 'MIN-CAL-CARB'), t.tier).toBe(false);
  });
  it('the Ca:P report moves with it', () => {
    const base = solve().rations[0]!.result.caPhosphorus!;
    const withCarb = solve(0.5).rations[0]!.result.caPhosphorus!;
    expect(withCarb.caPercentDm).toBeGreaterThan(base.caPercentDm);
    expect(withCarb.pPercentDm).toBeLessThanOrEqual(base.pPercentDm + 0.02);
  });
});
