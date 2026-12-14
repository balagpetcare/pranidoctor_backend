import { describe, expect, it } from 'vitest';
import { genericKeyOf, rankProducts, speciesFamilyOf, validateSponsorListInput, type SponsorListRow } from './deworm.sponsor.rules.js';

const P = (id: string, brand: string, generic: string, form: string | null = 'BOLUS') => ({ id, brandNameEn: brand, genericNameEn: generic, dosageForm: form });
const list = (over: Partial<SponsorListRow> = {}): SponsorListRow => ({
  genericKey: 'albendazole', dosageForm: 'BOLUS', speciesFamily: 'CATTLE', isActive: true, effectiveFromKey: null, effectiveUntilKey: null,
  entries: [{ productId: 'b', rank: 1, isActive: true }, { productId: 'c', rank: 2, isActive: true }, { productId: 'a', rank: 3, isActive: true }], ...over,
});
const ctx = { speciesFamily: 'CATTLE', todayKey: '2026-11-15' };
const ids = (xs: Array<{ id: string }>) => xs.map((x) => x.id).join(',');

describe('genericKeyOf', () => {
  it('sorts and normalizes combinations', () => {
    expect(genericKeyOf('Triclabendazole + Levamisole')).toBe('levamisole+triclabendazole');
    expect(genericKeyOf('Levamisole HCl & Triclabendazole')).toBe('levamisole+triclabendazole');
    expect(genericKeyOf('Albendazole')).toBe('albendazole');
  });
});
describe('speciesFamilyOf', () => {
  it('groups species', () => {
    expect(speciesFamilyOf('CATTLE')).toBe('CATTLE');
    expect(speciesFamilyOf('buffalo')).toBe('CATTLE');
    expect(speciesFamilyOf('CHICKEN')).toBe('POULTRY');
    expect(speciesFamilyOf('DUCK')).toBe('POULTRY');
    expect(speciesFamilyOf('GOAT')).toBe('SMALL_RUMINANT');
  });
});
describe('rankProducts', () => {
  const prods = [P('a', 'Alpha', 'Albendazole'), P('b', 'Bravo', 'Albendazole'), P('c', 'Charlie', 'Albendazole'), P('d', 'Delta', 'Albendazole')];
  it('ranked first by rank, then the rest alphabetically', () => expect(ids(rankProducts(prods, [list()], ctx))).toBe('b,c,a,d'));
  it('no list -> alphabetical', () => expect(ids(rankProducts(prods, [], ctx))).toBe('a,b,c,d'));
  it('local shop does not have rank 1 -> rank 2 moves up', () => expect(ids(rankProducts(prods, [list()], { ...ctx, excludeProductIds: ['b'] }))).toBe('c,a,d'));
  it('ineligible products are never added (only input products are returned)', () => expect(ids(rankProducts([P('a', 'Alpha', 'Albendazole')], [list()], ctx))).toBe('a'));
  it('other species family is not affected', () => expect(ids(rankProducts(prods, [list()], { ...ctx, speciesFamily: 'POULTRY' }))).toBe('a,b,c,d'));
  it('inactive or expired list ignored', () => {
    expect(ids(rankProducts(prods, [list({ isActive: false })], ctx))).toBe('a,b,c,d');
    expect(ids(rankProducts(prods, [list({ effectiveUntilKey: '2026-11-01' })], ctx))).toBe('a,b,c,d');
    expect(ids(rankProducts(prods, [list({ effectiveFromKey: '2026-12-01' })], ctx))).toBe('a,b,c,d');
  });
  it('inactive entry is skipped', () => {
    const l = list({ entries: [{ productId: 'b', rank: 1, isActive: false }, { productId: 'c', rank: 2, isActive: true }] });
    expect(ids(rankProducts(prods, [l], ctx))).toBe('c,a,b,d');
  });
  it('does not mix ingredients or forms', () => {
    const mixed = [P('a', 'Alpha', 'Albendazole'), P('x', 'Xeno', 'Fenbendazole'), P('s', 'Susp', 'Albendazole', 'SUSPENSION')];
    expect(ids(rankProducts(mixed, [list({ entries: [{ productId: 'x', rank: 1, isActive: true }, { productId: 's', rank: 2, isActive: true }] })], ctx))).toBe('a,s,x');
  });
  it('combination list: combo brand first, single-ingredient products follow', () => {
    const combo = list({ genericKey: 'levamisole+triclabendazole', entries: [{ productId: 'lt', rank: 1, isActive: true }, { productId: 'tz', rank: 2, isActive: true }] });
    const mix = [P('lv', 'Levo', 'Levamisole'), P('tz', 'Trilev', 'Triclabendazole + Levamisole'), P('lt', 'LT Vet', 'Triclabendazole + Levamisole')];
    expect(ids(rankProducts(mix, [combo], ctx))).toBe('lt,tz,lv');
  });
  it('product with no dosage form is never ranked', () => expect(ids(rankProducts([P('b', 'Bravo', 'Albendazole', null), P('a', 'Alpha', 'Albendazole')], [list()], ctx))).toBe('a,b'));
});
describe('validateSponsorListInput', () => {
  const ok = { genericKey: 'albendazole', dosageForm: 'BOLUS', speciesFamily: 'CATTLE', productIds: ['a', 'b'] };
  it('accepts a normal list', () => expect(validateSponsorListInput(ok)).toBeNull());
  it('rejects empty, duplicate, long and bad dates', () => {
    expect(validateSponsorListInput({ ...ok, productIds: [] })).not.toBeNull();
    expect(validateSponsorListInput({ ...ok, productIds: ['a', 'a'] })).not.toBeNull();
    expect(validateSponsorListInput({ ...ok, productIds: Array.from({ length: 21 }, (_, n) => `p${n}`) })).not.toBeNull();
    expect(validateSponsorListInput({ ...ok, effectiveFromKey: '2026-12-01', effectiveUntilKey: '2026-11-01' })).not.toBeNull();
    expect(validateSponsorListInput({ ...ok, effectiveFromKey: 'x' })).not.toBeNull();
  });
});
