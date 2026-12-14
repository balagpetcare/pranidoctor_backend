import { describe, expect, it } from 'vitest';
import { SEED_CLASS_MAP } from './adapter.js';
import { PURPOSES } from './requirement.js';
import { validateProfile, applyIngredientLimits, EMPTY_CONFIG, type IngredientConfig } from './ingredient-config.js';
import { buildDraftProfile, DRAFT_INGREDIENT_PROFILES } from './ingredient-profiles-draft.js';

const CODES = new Set(Object.keys(SEED_CLASS_MAP));

describe('draft ingredient profiles', () => {
  it('cover every catalogue feed exactly once', () => {
    const got = DRAFT_INGREDIENT_PROFILES.map((d) => d.code);
    expect(new Set(got).size).toBe(got.length);
    expect([...CODES].filter((c) => !got.includes(c))).toEqual([]);
    expect(got.filter((c) => !CODES.has(c))).toEqual([]);
  });
  it('every profile passes the same validation the admin form uses', () => {
    for (const d of DRAFT_INGREDIENT_PROFILES) expect(validateProfile(buildDraftProfile(d), CODES), d.code).toEqual([]);
  });
  it('limits are caps only and every purpose cap is tighter than or equal to the general cap', () => {
    for (const d of DRAFT_INGREDIENT_PROFILES) {
      const g = d.limits.maxPercentDm!;
      expect(d.limits.minPercentDm, d.code).toBeUndefined();
      for (const [k, v] of Object.entries(d.limits.byPurpose ?? {})) {
        expect(PURPOSES, d.code).toContain(k);
        expect(v!.maxPercentDm!, `${d.code} ${k}`).toBeLessThanOrEqual(g);
      }
    }
  });
  it('safety-critical feeds stay tightly capped', () => {
    const by = Object.fromEntries(DRAFT_INGREDIENT_PROFILES.map((d) => [d.code, d]));
    expect(by.BD_DCP!.limits.maxPercentDm).toBeLessThanOrEqual(2);
    expect(by.BD_SORGHUM_GREEN!.limits.byPurpose?.CALF?.maxPercentDm).toBe(0);
    expect(by.BD_WATER_HYACINTH!.limits.maxPercentDm).toBeLessThanOrEqual(15);
    expect(by.BD_MOLASSES!.limits.maxPercentDm).toBeLessThanOrEqual(10);
    expect(by.BD_GROUNDNUT_CAKE!.limits.maxPercentDm).toBeLessThanOrEqual(12);
  });
  it('an admin edit is never overwritten', () => {
    const d = DRAFT_INGREDIENT_PROFILES.find((x) => x.code === 'BD_DCP')!;
    const mine = { code: 'BD_DCP', limits: { maxPercentDm: 1 }, noteBn: 'আমার নোট' };
    const out = buildDraftProfile(d, mine);
    expect(out.limits).toEqual({ maxPercentDm: 1 });
    expect(out.noteBn).toBe('আমার নোট');
  });
  it('the engine picks the purpose cap up (calf gets none of the sorghum)', () => {
    const cfg: IngredientConfig = { ...EMPTY_CONFIG, items: { BD_SORGHUM_GREEN: buildDraftProfile(DRAFT_INGREDIENT_PROFILES.find((x) => x.code === 'BD_SORGHUM_GREEN')!) } };
    const ing = [{ code: 'BD_SORGHUM_GREEN', nameBn: 'জোয়ার', klass: 'GREEN_FODDER' as const, dmPercent: 28, priceTkPerKgAsFed: 5, composition: {} }];
    const calf = applyIngredientLimits(ing, cfg, { purpose: 'CALF', dmIntakeKg: 3, bodyWeightKg: 60 }).ingredients[0]!;
    expect(calf.maxPercentDm).toBe(0);
  });
});
