import { describe, expect, it } from 'vitest';
import { directionOf, monthRange, resolveAmount, summarizeLedger } from './ledger.rules.js';

describe('resolveAmount', () => {
  it('computes a milk sale from liters and price', () => {
    expect(resolveAmount({ category: 'MILK_SALE', quantity: 40, unitPriceTk: 62.5 })).toEqual({ ok: true, amountTk: 2500 });
  });
  it('takes a direct amount', () => expect(resolveAmount({ category: 'FEED', amountTk: 1234.567 })).toEqual({ ok: true, amountTk: 1234.57 }));
  it('rejects missing, zero, negative, absurd and unknown', () => {
    expect(resolveAmount({ category: 'FEED' }).ok).toBe(false);
    expect(resolveAmount({ category: 'FEED', amountTk: 0 }).ok).toBe(false);
    expect(resolveAmount({ category: 'FEED', amountTk: -5 }).ok).toBe(false);
    expect(resolveAmount({ category: 'FEED', amountTk: 1e12 }).ok).toBe(false);
    expect(resolveAmount({ category: 'WHATEVER', amountTk: 10 }).ok).toBe(false);
  });
  it('knows directions', () => {
    expect(directionOf('MILK_SALE')).toBe('INCOME');
    expect(directionOf('WAGE')).toBe('EXPENSE');
    expect(directionOf('X')).toBeNull();
  });
});

describe('summarizeLedger', () => {
  const rows = [
    { direction: 'INCOME', category: 'MILK_SALE', amountTk: 60000, stage: null },
    { direction: 'INCOME', category: 'ANIMAL_SALE', amountTk: 90000, stage: 'FATTENING' },
    { direction: 'EXPENSE', category: 'FEED', amountTk: 40000, stage: 'DAIRY_MILKING' },
    { direction: 'EXPENSE', category: 'WAGE', amountTk: 20000, stage: null },
  ];
  it('totals income, expense and net', () => {
    const s = summarizeLedger(rows, 1000);
    expect(s).toMatchObject({ incomeTk: 150000, expenseTk: 60000, netTk: 90000, costPerLiterTk: 60, feedCostPerLiterTk: 40 });
    expect(s.byCategory[0]?.category).toBe('ANIMAL_SALE');
  });
  it('shows no per-liter cost when no milk was recorded', () => {
    const s = summarizeLedger(rows, 0);
    expect(s.costPerLiterTk).toBeNull();
    expect(s.feedCostPerLiterTk).toBeNull();
  });
  it('a loss is negative', () => expect(summarizeLedger([{ direction: 'EXPENSE', category: 'FEED', amountTk: 500, stage: null }], 0).netTk).toBe(-500));
});

describe('monthRange', () => {
  it('handles month lengths and bad input', () => {
    expect(monthRange('2026-02')).toEqual({ from: '2026-02-01', to: '2026-02-28' });
    expect(monthRange('2028-02')?.to).toBe('2028-02-29');
    expect(monthRange('2026-13')).toBeNull();
    expect(monthRange('x')).toBeNull();
  });
});
