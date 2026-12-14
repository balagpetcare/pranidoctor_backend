import { describe, expect, it } from 'vitest';
import { DEFAULT_PD_CATALOG, planPdProducts } from './pd-products.js';
import {
  EMPTY_PD_CONFIG,
  duplicatePdProfile,
  newPdProfile,
  pdSummaryColumns,
  validateNewPdCode,
  applyPdPatch,
  changedFields,
  computeRecipe,
  describePdChange,
  normalisePdConfig,
  resolveAllPdProducts,
  resolvePdCatalog,
  resolvePdProduct,
  validatePdProduct,
  type PdProductConfig,
  type PdProductProfile,
  type PdProfilePatch,
} from './pd-product-config.js';

const NOW = '2026-11-30T00:00:00.000Z';
const withProfile = (p: PdProductProfile): PdProductConfig => ({ ...EMPTY_PD_CONFIG, items: { [p.code]: p } });
const apply = (code: PdProductProfile['code'], patch: PdProfilePatch, existing?: PdProductProfile, approve = false) => {
  const before = resolvePdProduct(code, existing ? withProfile(existing) : EMPTY_PD_CONFIG);
  const changed = changedFields(before, patch);
  return applyPdPatch(code, existing, patch, changed, { actorId: 'admin1', now: NOW, approve });
};

describe('built-in defaults', () => {
  it('with no admin changes the engine catalogue is identical to the built-in one', () => {
    expect(resolvePdCatalog(null)).toBe(DEFAULT_PD_CATALOG);
    const c = resolvePdCatalog(EMPTY_PD_CONFIG);
    expect(c.fatteningBands.map((b) => [b.minKg, b.gramsPerDay, b.labelBn])).toEqual(DEFAULT_PD_CATALOG.fatteningBands.map((b) => [b.minKg, b.gramsPerDay, b.labelBn]));
    expect(c.dairyBands.map((b) => [b.maxLitres, b.gramsPerDay, b.labelBn])).toEqual(DEFAULT_PD_CATALOG.dairyBands.map((b) => [b.maxLitres, b.gramsPerDay, b.labelBn]));
    expect(c.nonLactatingGrams).toBe(100);
  });
  it('every built-in product passes validation', () => {
    for (const r of resolveAllPdProducts()) expect(validatePdProduct(r), r.code).toEqual([]);
  });
  it('the built-in recipes add up to exactly 1 kg', () => {
    const guru = resolvePdProduct('PD_FATTENING_GURU');
    const g = computeRecipe(guru.recipe, guru.overheadTkPerKg);
    expect(g.totalGrams).toBe(1000);
    expect(g.lines.at(-1)!.grams).toBeGreaterThan(0);
    expect(g.landedCostTkPerKg).toBeCloseTo(g.materialCostTkPerKg + 30, 2);
    const dudh = resolvePdProduct('PD_DUDH_MASTER');
    expect(computeRecipe(dudh.recipe, dudh.overheadTkPerKg).totalGrams).toBe(1000);
    const ca = resolvePdProduct('PD_CALCIUM_MASTER');
    const c = computeRecipe(ca.recipe, ca.overheadTkPerKg);
    expect(c.totalGrams).toBe(1000);
    expect(c.materialCostTkPerKg).toBe(110);
    expect(c.landedCostTkPerKg).toBe(130);
  });
  it('the farmer guide is honest: only Calcium Master (plain feed-grade DCP) is a home job', () => {
    expect(resolvePdProduct('PD_FATTENING_GURU').farmer.canMakeAtHome).toBe(false);
    expect(resolvePdProduct('PD_DUDH_MASTER').farmer.canMakeAtHome).toBe(false);
    expect(resolvePdProduct('PD_CALCIUM_MASTER').farmer.canMakeAtHome).toBe(true);
  });
});

describe('computeRecipe', () => {
  it('the carrier line fills what is left of 1000 g', () => {
    const r = computeRecipe(
      [
        { id: 'a', nameBn: 'ক', gramsPerKg: 300, priceTkPerKg: 100, purposeBn: '' },
        { id: 'c', nameBn: 'বাহক', gramsPerKg: 0, priceTkPerKg: 20, purposeBn: '', carrier: true },
      ],
      10,
    );
    expect(r.lines.map((l) => l.grams)).toEqual([300, 700]);
    expect(r.materialCostTkPerKg).toBe(44); // 30 + 14
    expect(r.landedCostTkPerKg).toBe(54);
  });
});

describe('admin changes reach the engine', () => {
  it('a changed fattening dose table changes the dose AND the band label', () => {
    const cfg = withProfile({
      code: 'PD_FATTENING_GURU',
      fatteningBands: [
        { minKg: 100, gramsPerDay: 100 },
        { minKg: 300, gramsPerDay: 180 },
      ],
    });
    const cat = resolvePdCatalog(cfg);
    const plan = planPdProducts({ purpose: 'FATTENING', bodyWeightKg: 320 }, cat);
    expect(plan.fixed[0]).toMatchObject({ gramsPerDay: 180, bandBn: '৩০০ কেজির বেশি' });
    expect(planPdProducts({ purpose: 'FATTENING', bodyWeightKg: 120 }, cat).fixed[0]).toMatchObject({ gramsPerDay: 100, bandBn: '১০০–৩০০ কেজি' });
    const low = planPdProducts({ purpose: 'FATTENING', bodyWeightKg: 80 }, cat);
    expect(low.fixed).toEqual([]);
    expect(low.warnings[0]!.messageBn).toContain('১০০ কেজির কম');
  });
  it('a changed dairy table drives the dose and the Hi-tier warning threshold', () => {
    const cfg = withProfile({
      code: 'PD_DUDH_MASTER',
      dairyBands: [
        { maxLitres: 10, gramsPerDay: 110 },
        { maxLitres: null, gramsPerDay: 190 },
      ],
      nonLactatingGrams: 80,
    });
    const cat = resolvePdCatalog(cfg);
    const at = (kg: number) => planPdProducts({ purpose: 'DAIRY', bodyWeightKg: 400, milkKgPerDay: kg }, cat);
    expect(at(9).fixed[0]!.gramsPerDay).toBe(110);
    expect(at(15).fixed[0]).toMatchObject({ gramsPerDay: 190, bandBn: '১০ লিটারের বেশি' });
    expect(at(15).warnings.map((w) => w.code)).toEqual(['PD_HI_TIER_NEEDED']);
    expect(planPdProducts({ purpose: 'DRY_PREGNANT', bodyWeightKg: 450 }, cat).fixed[0]!.gramsPerDay).toBe(80);
  });
  it('switching a product off removes it from the plan; the others stay', () => {
    const cat = resolvePdCatalog(withProfile({ code: 'PD_CALCIUM_MASTER', status: 'DISABLED' }));
    const p = planPdProducts({ purpose: 'DAIRY', bodyWeightKg: 400, milkKgPerDay: 12 }, cat);
    expect(p.fixed.map((f) => f.product.code)).toEqual(['PD_DUDH_MASTER']);
    expect(p.gapFill).toEqual([]);
    const cat2 = resolvePdCatalog(withProfile({ code: 'PD_FATTENING_GURU', status: 'DISABLED' }));
    expect(planPdProducts({ purpose: 'FATTENING', bodyWeightKg: 300 }, cat2).fixed).toEqual([]);
  });
  it('renamed products and a new Ca/P and price flow into the plan', () => {
    const cat = resolvePdCatalog(withProfile({ code: 'PD_CALCIUM_MASTER', nameBn: 'প্রাণী ডাক্তার ক্যালসিয়াম মাস্টার প্লাস', caPercentAsFed: 24, pPercentAsFed: 16, defaultPriceTkPerKg: 175 }));
    const ca = planPdProducts({ purpose: 'DAIRY', bodyWeightKg: 400, milkKgPerDay: 12 }, cat).gapFill[0]!;
    expect(ca).toMatchObject({ nameBn: 'প্রাণী ডাক্তার ক্যালসিয়াম মাস্টার প্লাস', caPercentAsFed: 24, pPercentAsFed: 16, defaultPriceTkPerKg: 175 });
  });
  it('a vet-approved dry-cow dose is no longer flagged for review', () => {
    const none = planPdProducts({ purpose: 'DRY_PREGNANT', bodyWeightKg: 450 }, resolvePdCatalog(EMPTY_PD_CONFIG));
    expect(none.fixed[0]!.needsVetReview).toBe(true);
    expect(none.warnings.map((w) => w.code)).toEqual(['PD_NON_LACTATING_DOSE_DRAFT']);
    const ok = planPdProducts({ purpose: 'DRY_PREGNANT', bodyWeightKg: 450 }, resolvePdCatalog(withProfile({ code: 'PD_DUDH_MASTER', vetStatus: 'VET_APPROVED' })));
    expect(ok.fixed[0]!.needsVetReview).toBe(false);
    expect(ok.warnings).toEqual([]);
  });
});

describe('validation', () => {
  const v = (code: PdProductProfile['code'], patch: Omit<PdProductProfile, 'code'>) => validatePdProduct(resolvePdProduct(code, withProfile({ code, ...patch })));
  it('blocks calcium in the dry-cow product and phosphorus in the fattening premix', () => {
    expect(v('PD_DUDH_MASTER', { caPercentAsFed: 5 }).join()).toContain('১%-এর বেশি');
    expect(v('PD_FATTENING_GURU', { pPercentAsFed: 8 }).join()).toContain('ফসফরাস');
  });
  it('dose tables must be ordered and non-decreasing', () => {
    expect(v('PD_FATTENING_GURU', { fatteningBands: [{ minKg: 300, gramsPerDay: 150 }, { minKg: 200, gramsPerDay: 160 }] }).join()).toContain('larger than the row above');
    expect(v('PD_FATTENING_GURU', { fatteningBands: [{ minKg: 100, gramsPerDay: 200 }, { minKg: 300, gramsPerDay: 150 }] }).join()).toContain('smaller dose');
    expect(v('PD_DUDH_MASTER', { dairyBands: [{ maxLitres: 10, gramsPerDay: 100 }, { maxLitres: 20, gramsPerDay: 150 }] }).join()).toContain('no upper limit');
    expect(v('PD_DUDH_MASTER', { dairyBands: [{ maxLitres: null, gramsPerDay: 100 }] })).toEqual([]);
    expect(v('PD_DUDH_MASTER', { nonLactatingGrams: 900 }).join()).toContain('nonLactatingGrams');
  });
  it('recipe: total above 1 kg, two carriers, missing carrier with short total are all rejected', () => {
    const l = (id: string, g: number, carrier = false) => ({ id, nameBn: id, gramsPerKg: g, priceTkPerKg: 10, purposeBn: '', ...(carrier ? { carrier } : {}) });
    expect(v('PD_CALCIUM_MASTER', { recipe: [l('a', 700), l('b', 400)] }).join()).toContain('more than 1000 g');
    expect(v('PD_CALCIUM_MASTER', { recipe: [l('a', 100), l('c1', 0, true), l('c2', 0, true)] }).join()).toContain('only one carrier');
    expect(v('PD_CALCIUM_MASTER', { recipe: [l('a', 600)] }).join()).toContain('total must be 1000 g');
    expect(v('PD_CALCIUM_MASTER', { recipe: [l('a', 600), l('c', 0, true)] })).toEqual([]);
  });
  it('names, price and pack sizes are required', () => {
    expect(v('PD_DUDH_MASTER', { nameBn: ' ' }).join()).toContain('nameBn');
    expect(v('PD_DUDH_MASTER', { defaultPriceTkPerKg: 0 }).join()).toContain('defaultPriceTkPerKg');
    expect(v('PD_DUDH_MASTER', { packSizesKg: [] }).join()).toContain('packSizesKg');
  });
});

describe('applying a change', () => {
  it('only fields that really differ are changed; a no-op patch changes nothing', () => {
    const before = resolvePdProduct('PD_DUDH_MASTER');
    expect(changedFields(before, { nameBn: before.nameBn, defaultPriceTkPerKg: before.defaultPriceTkPerKg })).toEqual([]);
    expect(changedFields(before, { defaultPriceTkPerKg: 450, nameEn: before.nameEn })).toEqual(['defaultPriceTkPerKg']);
  });
  it('the order of keys inside a saved object does not matter (a form that re-sends the same recipe is NOT a change)', () => {
    const before = resolvePdProduct('PD_CALCIUM_MASTER');
    const l = before.recipe[0]!;
    const reordered = [{ purposeBn: l.purposeBn, priceTkPerKg: l.priceTkPerKg, gramsPerKg: l.gramsPerKg, nameBn: l.nameBn, id: l.id }];
    expect(changedFields(before, { recipe: reordered })).toEqual([]);
    expect(changedFields(before, { recipe: [{ ...reordered[0]!, priceTkPerKg: 120 }] })).toEqual(['recipe']);
    const dudh = resolvePdProduct('PD_DUDH_MASTER');
    expect(changedFields(dudh, { dairyBands: dudh.dairyBands!.map((b) => ({ gramsPerDay: b.gramsPerDay, maxLitres: b.maxLitres })) })).toEqual([]);
  });
  it('revision counts up, and the actor and time are recorded', () => {
    const a = apply('PD_DUDH_MASTER', { defaultPriceTkPerKg: 450 });
    expect(a).toMatchObject({ code: 'PD_DUDH_MASTER', defaultPriceTkPerKg: 450, revision: 1, updatedBy: 'admin1', updatedAt: NOW });
    const b = apply('PD_DUDH_MASTER', { nameEn: 'X' }, a);
    expect(b).toMatchObject({ defaultPriceTkPerKg: 450, nameEn: 'X', revision: 2 });
  });
  it('a vet sign-off is voided by a safety-relevant change, but not by a text-only change', () => {
    const signed = apply('PD_DUDH_MASTER', { nonLactatingGrams: 100 }, undefined, true);
    expect(signed).toMatchObject({ vetStatus: 'VET_APPROVED', vetApprovedBy: 'admin1', vetApprovedAt: NOW });
    const textOnly = apply('PD_DUDH_MASTER', { taglineBn: 'নতুন' }, signed);
    expect(textOnly.vetStatus).toBe('VET_APPROVED');
    const dose = apply('PD_DUDH_MASTER', { nonLactatingGrams: 90 }, signed);
    expect(dose).toMatchObject({ vetStatus: 'DRAFT', vetApprovedBy: null, vetApprovedAt: null });
    const resigned = apply('PD_DUDH_MASTER', { nonLactatingGrams: 90 }, signed, true);
    expect(resigned.vetStatus).toBe('VET_APPROVED');
  });
  it('the change text is readable Bangla', () => {
    expect(describePdChange(['defaultPriceTkPerKg', 'recipe'], true)).toBe('ডিফল্ট দাম, ১ কেজির রেসিপি, পশুচিকিৎসকের অনুমোদন');
    expect(describePdChange([], false)).toBe('(কোনো পরিবর্তন নেই)');
  });
  it('a damaged saved config is read safely', () => {
    expect(normalisePdConfig(null)).toEqual(EMPTY_PD_CONFIG);
    expect(normalisePdConfig({ items: 5, audit: 'x' })).toEqual(EMPTY_PD_CONFIG);
  });
});

describe('catalogue products', () => {
  const cfgOf = (p: PdProductProfile) => ({ version: 1 as const, items: { [p.code]: p }, audit: [] });

  it('accepts new codes and rejects bad or reserved ones', () => {
    expect(validateNewPdCode('PD_VITA_BOOST')).toEqual([]);
    expect(validateNewPdCode('vita')).not.toEqual([]);
    expect(validateNewPdCode('PD_DUDH_MASTER')).not.toEqual([]);
  });

  it('a new product is a catalogue product: not engine-linked, no recipe needed', () => {
    const p = newPdProfile({ code: 'PD_VITA_BOOST', nameBn: 'ভিটা', nameEn: 'Vita', category: 'VITAMIN', defaultPriceTkPerKg: 450 }, 'u1', '2026-11-30T00:00:00.000Z');
    const r = resolvePdProduct(p.code, cfgOf(p));
    expect(r.kind).toBe('CATALOG');
    expect(r.engineLinked).toBe(false);
    expect(validatePdProduct(r)).toEqual([]);
    const c = pdSummaryColumns(r);
    expect(c.costTkPerKg).toBeNull();
    expect(c.priceTkPerKg).toBe(450);
  });

  it('rejects an unknown category', () => {
    const p = newPdProfile({ code: 'PD_X1', nameBn: 'এ', nameEn: 'A', category: 'NOPE', defaultPriceTkPerKg: 1 }, 'u1', 'now');
    expect(validatePdProduct(resolvePdProduct(p.code, cfgOf(p)))).toContain('unknown category');
  });

  it('a copy of a built-in product keeps recipe and guide but is disabled, draft and not engine-linked', () => {
    const src = resolvePdProduct('PD_CALCIUM_MASTER');
    const copy = duplicatePdProfile(src, 'PD_CALCIUM_PLUS', 'u1', 'now');
    const r = resolvePdProduct(copy.code, cfgOf(copy));
    expect(r.engineLinked).toBe(false);
    expect(r.status).toBe('DISABLED');
    expect(r.vetStatus).toBe('DRAFT');
    expect(r.recipe.length).toBe(src.recipe.length);
    expect(pdSummaryColumns(r).costTkPerKg).not.toBeNull();
  });
});
