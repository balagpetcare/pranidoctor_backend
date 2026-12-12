import { describe, expect, it } from 'vitest';

import { dhakaDate, isInPayoutWindow, payoutPeriodFor } from './payout-window.js';

describe('payout window (Asia/Dhaka)', () => {
  it('uses Dhaka calendar date, not UTC', () => {
    // 2026-12-01 00:30 Dhaka == 2026-11-30 18:30 UTC
    expect(dhakaDate(new Date('2026-11-30T18:30:00Z'))).toEqual({ year: 2026, month: 12, day: 1 });
  });

  it('opens on the 1st to 7th by default and closes after', () => {
    expect(isInPayoutWindow(new Date('2026-12-03T06:00:00Z'))).toBe(true); // 3 Dec Dhaka
    expect(isInPayoutWindow(new Date('2026-12-08T06:00:00Z'))).toBe(false); // 8 Dec Dhaka
  });

  it('pays the previous calendar month, including January -> December of last year', () => {
    expect(payoutPeriodFor(new Date('2026-12-03T06:00:00Z'))).toEqual({ year: 2026, month: 11 });
    expect(payoutPeriodFor(new Date('2027-01-02T06:00:00Z'))).toEqual({ year: 2026, month: 12 });
  });

  it('rejects an invalid configured window', () => {
    expect(() => isInPayoutWindow(new Date(), 5, 2)).toThrow(RangeError);
  });
});
