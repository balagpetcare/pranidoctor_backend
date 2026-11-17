import { describe, expect, it } from 'vitest';
import {
  campaignWindow,
  costAndMargin,
  DEFAULT_QURBANI_CONFIG as C,
  estimateWeightFromTape,
  mergeQurbaniConfig,
  midAdg,
  projectPackage,
  validateQurbaniConfig,
  validateTape,
} from './qurbani.js';

describe('qurbani config', () => {
  it('default config is valid', () => {
    expect(validateQurbaniConfig(C)).toEqual([]);
  });
  it('merge fills missing sections from defaults and keeps overrides', () => {
    const m = mergeQurbaniConfig({ nameBn: 'কোরবানি ২০২৮', eidDate: null });
    expect(m.nameBn).toBe('কোরবানি ২০২৮');
    expect(m.eidDate).toBeNull();
    expect(m.packages.HIGH.adgKgPerDay).toEqual({ min: 1.0, max: 1.2 });
    expect(mergeQurbaniConfig(null)).toEqual(C);
  });
  it('rejects bad ranges, dates and mandatory lists', () => {
    expect(validateQurbaniConfig({ ...C, meatYieldPercent: { min: 41, max: 38 } }).length).toBeGreaterThan(0);
    expect(validateQurbaniConfig({ ...C, eidDate: '2027-13-40' }).length).toBeGreaterThan(0);
    expect(validateQurbaniConfig({ ...C, closeBeforeDays: -1 }).length).toBeGreaterThan(0);
    const bad = { ...C, packages: { ...C.packages, HIGH: { ...C.packages.HIGH, mandatory: [{ code: 'A', minPercentDm: 35 }, { code: 'B', minPercentDm: 30 }] } } };
    expect(validateQurbaniConfig(bad).join(' ')).toContain('add up');
    const dup = { ...C, packages: { ...C.packages, HIGH: { ...C.packages.HIGH, mandatory: [{ code: 'A', minPercentDm: 5 }, { code: 'A', minPercentDm: 5 }] } } };
    expect(validateQurbaniConfig(dup).join(' ')).toContain('duplicate');
  });
});

describe('campaign window (Bangladesh time)', () => {
  const cfg = { ...C, eidDate: '2027-05-17', closeBeforeDays: 7 };
  it('counts days to Eid and to the project end', () => {
    const w = campaignWindow(cfg, new Date('2027-02-01T03:00:00Z'));
    expect(w.open).toBe(true);
    expect(w.daysToEid).toBe(105);
    expect(w.daysToEnd).toBe(98);
    expect(w.endDate).toBe('2027-05-10');
  });
  it('uses the Dhaka calendar day (UTC+6), not UTC', () => {
    // 2027-02-01 20:00 UTC is already 2027-02-02 in Dhaka
    expect(campaignWindow(cfg, new Date('2027-02-01T20:00:00Z')).daysToEid).toBe(104);
  });
  it('closes at the end date, when disabled, or without a date', () => {
    expect(campaignWindow(cfg, new Date('2027-05-10T01:00:00Z'))).toMatchObject({ open: false, closedReason: 'ENDED', daysToEnd: 0 });
    expect(campaignWindow(cfg, new Date('2027-05-09T01:00:00Z')).open).toBe(true);
    expect(campaignWindow({ ...cfg, enabled: false }, new Date('2027-02-01')).closedReason).toBe('DISABLED');
    expect(campaignWindow({ ...cfg, eidDate: null }, new Date('2027-02-01')).closedReason).toBe('NO_DATE');
  });
});

describe('tape weight', () => {
  it('Schaeffer in cm with ±5% band', () => {
    const e = estimateWeightFromTape(180, 150, C);
    expect(e.kg).toBeCloseTo(448.4, 1);
    expect(e.minKg).toBeCloseTo(e.kg * 0.95, 0);
    expect(e.maxKg).toBeCloseTo(e.kg * 1.05, 0);
    expect(e.errorPercent).toBe(5);
  });
  it('follows the admin error percent', () => {
    const e = estimateWeightFromTape(180, 150, { ...C, weightErrorPercent: 10 });
    expect(e.maxKg - e.kg).toBeCloseTo(e.kg * 0.1, 0);
  });
  it('rejects impossible measurements', () => {
    expect(validateTape(180, 150)).toEqual([]);
    expect(validateTape(20, 150).length).toBe(1);
    expect(validateTape(180, 400).length).toBe(1);
    expect(validateTape(Number.NaN, 150).length).toBe(1);
  });
});

describe('package projection', () => {
  it('projects weight, meat and medicine for 100 days at 300 kg', () => {
    const p = projectPackage(C, 'HIGH', 300, 100);
    expect(p.gainKg).toEqual({ min: 100, max: 120 });
    expect(p.liveWeightKg).toEqual({ min: 400, max: 420 });
    expect(p.meatKg).toEqual({ min: 152, max: 168 }); // 400*38% , 420*40%
    expect(p.meatValueTk).toEqual({ min: 152 * 650, max: 168 * 800 });
    expect(p.medicineTk.min).toBe(Math.round((800 * 100) / 30));
    expect(p.averageWeightKg).toBe(300 + 55); // mid ADG 1.1 × 100 / 2
  });
  it('high > medium > low in gain and meat', () => {
    const h = projectPackage(C, 'HIGH', 300, 100);
    const m = projectPackage(C, 'MEDIUM', 300, 100);
    const l = projectPackage(C, 'LOW', 300, 100);
    expect(h.meatKg.max).toBeGreaterThan(m.meatKg.max);
    expect(m.meatKg.max).toBeGreaterThan(l.meatKg.max);
  });
  it('cost range = feed + medicine; margin is the conservative band', () => {
    const p = projectPackage(C, 'MEDIUM', 300, 90);
    const { totalCostTk, marginTk } = costAndMargin(p, 20_000);
    expect(totalCostTk.min).toBe(20_000 + p.medicineTk.min);
    expect(totalCostTk.max).toBe(20_000 + p.medicineTk.max);
    expect(marginTk.min).toBe(p.meatValueTk.min - totalCostTk.max);
    expect(marginTk.max).toBe(p.meatValueTk.max - totalCostTk.min);
  });
  it('midAdg follows config changes', () => {
    expect(midAdg(C, 'MEDIUM')).toBe(0.75);
    expect(midAdg({ ...C, packages: { ...C.packages, MEDIUM: { ...C.packages.MEDIUM, adgKgPerDay: { min: 0.6, max: 0.8 } } } }, 'MEDIUM')).toBe(0.7);
  });
});
