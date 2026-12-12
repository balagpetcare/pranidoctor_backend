import { describe, expect, it } from 'vitest';

import { buildMonthlyPayoutPlan, monthBounds, type EarningRow } from './monthly-payout.js';

const base = (over: Partial<EarningRow>): EarningRow => ({
  earningId: 'e',
  doctorId: 'd1',
  consultationId: 'c',
  amountPoisha: 38000n,
  completedAt: new Date('2026-11-15T10:00:00Z'),
  disputeWindowEndsAt: new Date('2026-11-16T10:00:00Z'),
  hasOpenDispute: false,
  alreadyPaid: false,
  ...over,
});

describe('monthly payout plan', () => {
  const now = new Date('2026-12-01T00:00:00Z');

  it('groups eligible earnings per doctor for the month', () => {
    const plan = buildMonthlyPayoutPlan({
      rows: [base({ earningId: 'a' }), base({ earningId: 'b', consultationId: 'c2' })],
      year: 2026,
      month: 11,
      minPayoutPoisha: 50000n,
      now,
    });
    expect(plan.payouts).toEqual([{ doctorId: 'd1', amountPoisha: 76000n, earningIds: ['a', 'b'] }]);
  });

  it('carries forward doctors below the minimum instead of paying them', () => {
    const plan = buildMonthlyPayoutPlan({ rows: [base({})], year: 2026, month: 11, minPayoutPoisha: 100000n, now });
    expect(plan.payouts).toHaveLength(0);
    expect(plan.carriedForward).toEqual([{ doctorId: 'd1', amountPoisha: 38000n }]);
  });

  it('excludes open disputes and rows still inside the dispute window', () => {
    const plan = buildMonthlyPayoutPlan({
      rows: [
        base({ earningId: 'disputed', hasOpenDispute: true }),
        base({ earningId: 'fresh', disputeWindowEndsAt: new Date('2026-12-05T00:00:00Z') }),
      ],
      year: 2026,
      month: 11,
      minPayoutPoisha: 0n,
      now,
    });
    expect(plan.excludedEarningIds.sort()).toEqual(['disputed', 'fresh']);
    expect(plan.payouts).toHaveLength(0);
  });

  it('never pays already-paid or out-of-period earnings twice', () => {
    const plan = buildMonthlyPayoutPlan({
      rows: [
        base({ earningId: 'paid', alreadyPaid: true }),
        base({ earningId: 'oct', completedAt: new Date('2026-10-31T23:00:00Z') }),
      ],
      year: 2026,
      month: 11,
      minPayoutPoisha: 0n,
      now,
    });
    expect(plan.payouts).toHaveLength(0);
    expect(plan.excludedEarningIds).toEqual([]);
  });

  it('validates month input and returns UTC month bounds', () => {
    expect(() => monthBounds(2026, 13)).toThrow(RangeError);
    const b = monthBounds(2026, 12);
    expect(b.start.toISOString()).toBe('2026-12-01T00:00:00.000Z');
    expect(b.end.toISOString()).toBe('2027-01-01T00:00:00.000Z');
  });
});
