import { describe, expect, it } from 'vitest';

import { checkWithdrawal, suggestDrugClasses, type ProductWithdrawal } from './deworming.safety.js';

// SYNTHETIC numbers — not label values.
const wd = (over: Partial<ProductWithdrawal> = {}): ProductWithdrawal => ({ meatDays: 10, milkHours: 48, eggDays: 5, ...over });

describe('checkWithdrawal', () => {
  it('no treatments → clear', () => {
    expect(checkWithdrawal([], 'SLAUGHTER', '2026-11-09')).toEqual({ status: 'CLEAR' });
  });
  it('blocks until treatment day + N + 1 (conservative)', () => {
    const t = [{ administeredOnKey: '2026-11-01', withdrawal: wd() }];
    expect(checkWithdrawal(t, 'SLAUGHTER', '2026-11-11')).toEqual({ status: 'BLOCKED', earliestAllowedKey: '2026-11-12' });
    expect(checkWithdrawal(t, 'SLAUGHTER', '2026-11-12')).toEqual({ status: 'CLEAR' });
  });
  it('milk hours are rounded up to whole days then +1', () => {
    const t = [{ administeredOnKey: '2026-11-01', withdrawal: wd({ milkHours: 60 }) }];
    expect(checkWithdrawal(t, 'MILK', '2026-11-04')).toEqual({ status: 'BLOCKED', earliestAllowedKey: '2026-11-05' });
    expect(checkWithdrawal(t, 'MILK', '2026-11-05')).toEqual({ status: 'CLEAR' });
  });
  it('zero-day withdrawal still needs the +1 day margin', () => {
    const t = [{ administeredOnKey: '2026-11-01', withdrawal: wd({ eggDays: 0 }) }];
    expect(checkWithdrawal(t, 'EGG', '2026-11-01')).toEqual({ status: 'BLOCKED', earliestAllowedKey: '2026-11-02' });
  });
  it('unknown product or unknown value → UNKNOWN, never clear', () => {
    expect(checkWithdrawal([{ administeredOnKey: '2026-01-01', withdrawal: null }], 'SLAUGHTER', '2026-11-09')).toEqual({ status: 'UNKNOWN' });
    expect(checkWithdrawal([{ administeredOnKey: '2026-01-01', withdrawal: wd({ meatDays: null }) }], 'SLAUGHTER', '2026-11-09')).toEqual({ status: 'UNKNOWN' });
  });
  it('PROHIBITED wins over everything', () => {
    const t = [
      { administeredOnKey: '2026-01-01', withdrawal: wd() },
      { administeredOnKey: '2026-02-01', withdrawal: wd({ milkHours: 'PROHIBITED' }) },
    ];
    expect(checkWithdrawal(t, 'MILK', '2026-11-09')).toEqual({ status: 'NOT_PERMITTED' });
  });
  it('uses the latest clear date across several treatments', () => {
    const t = [
      { administeredOnKey: '2026-11-01', withdrawal: wd({ meatDays: 3 }) },
      { administeredOnKey: '2026-11-05', withdrawal: wd({ meatDays: 10 }) },
    ];
    expect(checkWithdrawal(t, 'SLAUGHTER', '2026-11-15')).toEqual({ status: 'BLOCKED', earliestAllowedKey: '2026-11-16' });
  });
});

describe('suggestDrugClasses', () => {
  it('drops the most recently used class when alternatives exist', () => {
    const r = suggestDrugClasses(
      [
        { administeredOnKey: '2026-01-01', drugClassCode: 'A' },
        { administeredOnKey: '2026-06-01', drugClassCode: 'B' },
      ],
      ['A', 'B', 'C'],
    );
    expect(r).toEqual({ classes: ['A', 'C'], avoidedClass: 'B' });
  });
  it('does not drop the only candidate', () => {
    expect(suggestDrugClasses([{ administeredOnKey: '2026-01-01', drugClassCode: 'A' }], ['A'])).toEqual({ classes: ['A'], avoidedClass: null });
  });
  it('unknown class on the latest treatment → nothing avoided', () => {
    const r = suggestDrugClasses(
      [
        { administeredOnKey: '2026-01-01', drugClassCode: 'A' },
        { administeredOnKey: '2026-06-01', drugClassCode: null },
      ],
      ['A', 'B'],
    );
    expect(r).toEqual({ classes: ['A', 'B'], avoidedClass: null });
  });
  it('no history → all candidates', () => {
    expect(suggestDrugClasses([], ['A', 'B'])).toEqual({ classes: ['A', 'B'], avoidedClass: null });
  });
  it('last class not among candidates → unchanged', () => {
    expect(suggestDrugClasses([{ administeredOnKey: '2026-01-01', drugClassCode: 'Z' }], ['A', 'B'])).toEqual({ classes: ['A', 'B'], avoidedClass: null });
  });
});
