import { describe, expect, it } from 'vitest';
import {
  adgAtWeight,
  buildBands,
  curveShare,
  DEFAULT_GROWTH_CONFIG as G,
  mergeGrowthConfig,
  resolveGrowthBreed,
  projectGrowth,
  validateGrowthConfig,
} from './qurbani-growth.js';
import { DEFAULT_QURBANI_CONFIG as C, projectPackage, validateQurbaniConfig } from './qurbani.js';

describe('growth defaults', () => {
  it('default tables are valid for every cattle catalogue breed', () => {
    expect(validateGrowthConfig(G)).toEqual([]);
    expect(validateQurbaniConfig(C)).toEqual([]);
    expect(Object.keys(G.breeds).sort()).toEqual(['CROSSBRED', 'HOLSTEIN_CROSS', 'JERSEY_CROSS', 'LOCAL', 'RED_CHITTAGONG', 'SAHIWAL_CROSS']);
  });
  it('every band keeps high >= medium >= low and min <= max', () => {
    for (const b of Object.keys(G.breeds)) {
      for (const band of G.breeds[b]!.bands) {
        expect(band.adg.HIGH.max).toBeGreaterThanOrEqual(band.adg.MEDIUM.max);
        expect(band.adg.MEDIUM.max).toBeGreaterThanOrEqual(band.adg.LOW.max);
        for (const k of ['HIGH', 'MEDIUM', 'LOW'] as const) expect(band.adg[k].min).toBeLessThanOrEqual(band.adg[k].max);
      }
    }
  });
  it('curve peaks mid-way and falls near mature weight', () => {
    expect(curveShare(0.5)).toBe(1);
    expect(curveShare(0.2)).toBeLessThan(curveShare(0.5));
    expect(curveShare(1.0)).toBeLessThan(curveShare(0.5));
    expect(curveShare(2)).toBeLessThan(0.2);
  });
});

describe('gain depends on weight and breed', () => {
  it('a heavier animal of the same breed gains less than a mid-size one past its peak', () => {
    const c = G.breeds.CROSSBRED!;
    expect(adgAtWeight(c, 'HIGH', 300, 'max')).toBeGreaterThan(adgAtWeight(c, 'HIGH', 520, 'max'));
    expect(adgAtWeight(c, 'HIGH', 300, 'max')).toBeGreaterThan(adgAtWeight(c, 'HIGH', 90, 'max'));
  });
  it('a native animal gains less than a Holstein-cross at the same weight', () => {
    expect(adgAtWeight(G.breeds.LOCAL!, 'HIGH', 250, 'max')).toBeLessThan(adgAtWeight(G.breeds.HOLSTEIN_CROSS!, 'HIGH', 250, 'max'));
    expect(adgAtWeight(G.breeds.LOCAL!, 'HIGH', 250, 'max')).toBeLessThan(adgAtWeight(G.breeds.CROSSBRED!, 'HIGH', 250, 'max'));
  });
  it('a 345 kg native is already near mature size, so it gains little', () => {
    const p = projectGrowth(G, 'LOCAL', 'HIGH', 345, 160);
    expect(p.nearMatureWeight).toBe(true);
    expect(p.gainKg.max).toBeLessThan(60);
  });
  it('gain interpolates smoothly between bands (no jump at a band edge)', () => {
    const c = G.breeds.CROSSBRED!;
    const a = adgAtWeight(c, 'MEDIUM', 299.9, 'max');
    const b = adgAtWeight(c, 'MEDIUM', 300.1, 'max');
    expect(Math.abs(a - b)).toBeLessThan(0.01);
  });
});

describe('projection over the period', () => {
  it('gain per day falls through the period instead of staying flat', () => {
    const p = projectGrowth(G, 'CROSSBRED', 'HIGH', 300, 160);
    const first = (p.monthly[0]!.weightKg.max - 300) / p.monthly[0]!.day;
    const lastPt = p.monthly[p.monthly.length - 1]!;
    const prev = p.monthly[p.monthly.length - 2]!;
    const lastRate = (lastPt.weightKg.max - prev.weightKg.max) / (lastPt.day - prev.day);
    expect(lastRate).toBeLessThan(first + 0.3);
    expect(p.endWeightKg.max).toBeGreaterThan(p.endWeightKg.min);
  });
  it('adaptation period lowers early gain', () => {
    const slow = projectGrowth({ ...G, adaptationDays: 30, adaptationFactor: 0.5 }, 'CROSSBRED', 'HIGH', 300, 60);
    const fast = projectGrowth({ ...G, adaptationDays: 0, adaptationFactor: 1 }, 'CROSSBRED', 'HIGH', 300, 60);
    expect(slow.gainKg.max).toBeLessThan(fast.gainKg.max);
  });
  it('high > medium > low gain for the same animal', () => {
    const h = projectGrowth(G, 'CROSSBRED', 'HIGH', 250, 120);
    const m = projectGrowth(G, 'CROSSBRED', 'MEDIUM', 250, 120);
    const l = projectGrowth(G, 'CROSSBRED', 'LOW', 250, 120);
    expect(h.gainKg.max).toBeGreaterThan(m.gainKg.max);
    expect(m.gainKg.max).toBeGreaterThan(l.gainKg.max);
  });
  it('zero days means no change', () => {
    const p = projectGrowth(G, 'RED_CHITTAGONG', 'HIGH', 300, 0);
    expect(p.gainKg).toEqual({ min: 0, max: 0 });
    expect(p.monthly).toEqual([]);
  });
  it('projectPackage with a breed uses the table; without one it keeps the flat typical gain', () => {
    const withBreed = projectPackage(C, 'HIGH', 300, 100, 'LOCAL');
    const flat = projectPackage(C, 'HIGH', 300, 100);
    expect(flat.gainKg).toEqual({ min: 100, max: 120 });
    expect(withBreed.gainKg.max).toBeLessThan(flat.gainKg.max);
    expect(withBreed.growth).toBeDefined();
    expect(withBreed.midAdgKgPerDay).toBeGreaterThan(0);
  });
});

describe('validation and merge', () => {
  it('rejects non-contiguous or mis-ordered bands', () => {
    const bad = structuredClone(G);
    bad.breeds.LOCAL!.bands[1]!.fromKg = 120;
    expect(validateGrowthConfig(bad).join(' ')).toContain('touch');
    const bad2 = structuredClone(G);
    bad2.breeds.LOCAL!.bands[3]!.adg.LOW = { min: 0.9, max: 0.95 };
    expect(validateGrowthConfig(bad2).join(' ')).toContain('high >= medium >= low');
  });
  it('merge fills missing breeds from the defaults and keeps an edited breed', () => {
    const edited = structuredClone(G.breeds.RED_CHITTAGONG!);
    edited.matureWeightKg = 410;
    const m = mergeGrowthConfig({ breeds: { RED_CHITTAGONG: edited } as never });
    expect(m.breeds.RED_CHITTAGONG!.matureWeightKg).toBe(410);
    expect(m.breeds.LOCAL).toEqual(G.breeds.LOCAL);
    expect(mergeGrowthConfig(null)).toEqual(G);
  });
  it('buildBands covers 0 up to at least 1000 without gaps', () => {
    const b = buildBands(400, 1);
    expect(b[0]!.fromKg).toBe(0);
    expect(b[b.length - 1]!.toKg).toBeGreaterThanOrEqual(1000);
    for (let i = 1; i < b.length; i++) expect(b[i]!.fromKg).toBe(b[i - 1]!.toKg);
  });
});

describe('one table per catalogue breed', () => {
  it('finds a table by catalogue code and ignores unknown codes', () => {
    expect(resolveGrowthBreed(G, 'LOCAL')).toBe('LOCAL');
    expect(resolveGrowthBreed(G, 'red_chittagong')).toBe('RED_CHITTAGONG');
    expect(resolveGrowthBreed(G, 'JERSEY_CROSS')).toBe('JERSEY_CROSS');
    expect(resolveGrowthBreed(G, 'NOT_A_BREED')).toBeUndefined();
    expect(resolveGrowthBreed(G, undefined)).toBeUndefined();
  });
  it('turns the early group names into catalogue codes and drops Pabna', () => {
    const m = mergeGrowthConfig({ breeds: { NATIVE: { ...G.breeds.LOCAL!, matureWeightKg: 360 }, PABNA: G.breeds.LOCAL! } as never });
    expect(m.breeds.LOCAL!.matureWeightKg).toBe(360);
    expect(m.breeds.NATIVE).toBeUndefined();
    expect(m.breeds.PABNA).toBeUndefined();
  });
  it('requires the fallback table', () => {
    const { CROSSBRED: _c, ...rest } = G.breeds;
    void _c;
    expect(validateGrowthConfig({ ...G, breeds: rest }).length).toBeGreaterThan(0);
  });
});
