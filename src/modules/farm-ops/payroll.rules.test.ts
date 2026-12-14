import { describe, expect, it } from 'vitest';
import { computePayroll, daysInMonthOf } from './payroll.rules.js';

describe('computePayroll', () => {
  it('full pay when nobody is marked absent', () => {
    const r = computePayroll({ salaryTk: 12000, daysInMonth: 30, marks: [{ status: 'PRESENT' }, { status: 'LEAVE' }] });
    expect(r.payableTk).toBe(12000);
    expect(r.unmarked).toBe(28);
  });
  it('deducts absent days and half days', () => {
    const r = computePayroll({ salaryTk: 9000, daysInMonth: 30, marks: [{ status: 'ABSENT' }, { status: 'ABSENT' }, { status: 'HALF' }] });
    expect(r.unpaidDays).toBe(2.5);
    expect(r.deductionTk).toBe(750);
    expect(r.payableTk).toBe(8250);
  });
  it('never goes below zero and has no pay without a salary', () => {
    const all = Array.from({ length: 40 }, () => ({ status: 'ABSENT' }));
    expect(computePayroll({ salaryTk: 3000, daysInMonth: 30, marks: all }).payableTk).toBe(0);
    expect(computePayroll({ salaryTk: null, daysInMonth: 30, marks: [] }).payableTk).toBeNull();
  });
  it('knows month lengths', () => {
    expect(daysInMonthOf('2026-02')).toBe(28);
    expect(daysInMonthOf('2026-13')).toBeNull();
  });
});
