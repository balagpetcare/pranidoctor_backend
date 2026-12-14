import { describe, expect, it } from 'vitest';

import { brandIssues, buildCoverage, type CoverageProduct } from './deworm.sponsor.coverage.js';

const P = (id: string, generic: string, form: string, over: Partial<CoverageProduct> = {}): CoverageProduct => ({
  id, brandNameEn: id.toUpperCase(), brandNameBn: id, companyNameBn: null, strengthText: null, genericNameEn: generic, dosageForm: form,
  verification: 'VERIFIED', isActive: true, registrationExpired: false, coversFamily: true, ...over,
});
const L = (genericKey: string, dosageForm: string, ids: string[], over: Record<string, unknown> = {}) => ({
  id: `l-${genericKey}`, genericKey, dosageForm, speciesFamily: 'CATTLE', isActive: true, effectiveFromKey: null, effectiveUntilKey: null,
  noteInternal: null, entries: ids.map((productId, i) => ({ productId, rank: i + 1, isActive: true })), ...over,
});
const TODAY = '2026-11-15';

describe('brandIssues', () => {
  it('is empty for a fully usable brand', () => expect(brandIssues(P('a', 'Albendazole', 'BOLUS'))).toEqual([]));
  it('lists every reason', () =>
    expect(brandIssues(P('a', 'x', 'BOLUS', { verification: 'UNVERIFIED', isActive: false, registrationExpired: true, coversFamily: false })))
      .toEqual(['UNVERIFIED', 'INACTIVE', 'REG_EXPIRED', 'NOT_FAMILY']));
});

describe('buildCoverage', () => {
  const products = [
    P('a1', 'Albendazole', 'BOLUS'), P('a2', 'Albendazole', 'BOLUS'),
    P('l1', 'Levamisole', 'BOLUS'),
    P('lt1', 'Levamisole + Triclabendazole', 'BOLUS', { verification: 'UNVERIFIED' }),
    P('poultry-only', 'Piperazine', 'POWDER', { coversFamily: false }),
  ];

  it('marks READY, NOT_SET and gap correctly', () => {
    const { rows, kpi } = buildCoverage({ products, lists: [L('albendazole', 'BOLUS', ['a2', 'a1'])], speciesFamily: 'CATTLE', todayKey: TODAY });
    const alb = rows.find((r) => r.genericKey === 'albendazole')!;
    expect(alb.status).toBe('READY');
    expect(alb.list!.entries.map((e) => e.productId)).toEqual(['a2', 'a1']);
    const lev = rows.find((r) => r.genericKey === 'levamisole')!;
    expect(lev.status).toBe('NOT_SET');
    expect(lev.gap).toBe(true);
    const lt = rows.find((r) => r.genericKey === 'levamisole+triclabendazole')!;
    expect(lt.status).toBe('NOT_SET');
    expect(lt.gap).toBe(false); // only an unverified brand: nothing usable yet
    expect(kpi).toMatchObject({ total: 3, ready: 1, notSet: 2, gaps: 1 });
  });

  it('skips rows with no brand for the family and no list', () => {
    const { rows } = buildCoverage({ products, lists: [], speciesFamily: 'CATTLE', todayKey: TODAY });
    expect(rows.find((r) => r.genericKey === 'piperazine')).toBeUndefined();
  });

  it('WARN when a ranked brand has an issue or the list is outside its dates', () => {
    const bad = [P('a1', 'Albendazole', 'BOLUS', { registrationExpired: true })];
    expect(buildCoverage({ products: bad, lists: [L('albendazole', 'BOLUS', ['a1'])], speciesFamily: 'CATTLE', todayKey: TODAY }).rows[0]!.status).toBe('WARN');
    const ok = [P('a1', 'Albendazole', 'BOLUS')];
    const expired = buildCoverage({ products: ok, lists: [L('albendazole', 'BOLUS', ['a1'], { effectiveUntilKey: '2026-01-01' })], speciesFamily: 'CATTLE', todayKey: TODAY });
    expect(expired.rows[0]!.status).toBe('WARN');
    expect(expired.rows[0]!.list!.current).toBe(false);
  });

  it('NO_BRANDS when only a stale list remains and no brand covers the family', () => {
    const p = [P('a1', 'Albendazole', 'BOLUS', { coversFamily: false })];
    const r = buildCoverage({ products: p, lists: [L('albendazole', 'BOLUS', [])], speciesFamily: 'CATTLE', todayKey: TODAY }).rows[0]!;
    expect(r.status).toBe('NO_BRANDS');
  });

  it('reports single-ingredient fallback for a combination', () => {
    const { rows } = buildCoverage({ products, lists: [L('levamisole', 'BOLUS', ['l1'])], speciesFamily: 'CATTLE', todayKey: TODAY });
    const lt = rows.find((r) => r.genericKey === 'levamisole+triclabendazole')!;
    expect(lt.components).toEqual([
      { genericKey: 'levamisole', hasBrands: true, hasList: true },
      { genericKey: 'triclabendazole', hasBrands: false, hasList: false },
    ]);
  });

  it('ignores lists of other species families', () => {
    const other = L('albendazole', 'BOLUS', ['a1'], { speciesFamily: 'POULTRY' });
    const { rows } = buildCoverage({ products, lists: [other], speciesFamily: 'CATTLE', todayKey: TODAY });
    expect(rows.find((r) => r.genericKey === 'albendazole')!.status).toBe('NOT_SET');
  });
});
