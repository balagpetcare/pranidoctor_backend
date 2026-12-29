import { describe, expect, it } from 'vitest';

import {
  activityBonusCredits,
  combinedRating,
  computeCredits,
  DEFAULT_LIVE_POLICY,
  dhakaMonthKey,
  dhakaWeekStart,
  estimateWaitMinutes,
  parseLivePolicy,
  pendingExpiry,
  reminderDue,
} from './live.rules.js';

// 2026-12-29 is a Tuesday. Dhaka = UTC+6.
const at = (iso: string) => new Date(iso);
const policy = { weeklyBaseCredits: 1, monthlyCap: 4 };

describe('Dhaka calendar', () => {
  it('starts the week on Saturday 00:00 Dhaka', () => {
    expect(dhakaWeekStart(at('2026-12-29T10:00:00+06:00')).toISOString()).toBe(at('2026-12-26T00:00:00+06:00').toISOString());
    // Saturday just after midnight belongs to the new week; Friday night to the old one.
    expect(dhakaWeekStart(at('2026-12-26T00:05:00+06:00')).toISOString()).toBe(at('2026-12-26T00:00:00+06:00').toISOString());
    expect(dhakaWeekStart(at('2026-12-25T23:59:00+06:00')).toISOString()).toBe(at('2026-12-19T00:00:00+06:00').toISOString());
  });
  it('uses the Dhaka month for the key', () => {
    expect(dhakaMonthKey(at('2026-12-31T19:00:00Z'))).toBe('2027-01'); // 01:00 on 1 Jan in Dhaka
  });
});

describe('credits', () => {
  it('gives one base credit a week', () => {
    const now = at('2026-12-29T10:00:00+06:00');
    const fresh = computeCredits({ now, policy, uses: [], bonusEarned: 0 });
    expect(fresh.available).toBe(1);
    expect(fresh.nextSource).toBe('BASE');
    const used = computeCredits({ now, policy, uses: [{ at: at('2026-12-27T09:00:00+06:00'), source: 'BASE' }], bonusEarned: 0 });
    expect(used.available).toBe(0);
    expect(used.nextSource).toBeNull();
    expect(used.nextBaseAt?.toISOString()).toBe(at('2027-01-02T00:00:00+06:00').toISOString());
  });
  it('caps base credits per month', () => {
    const now = at('2026-12-29T10:00:00+06:00');
    const uses = ['2026-12-01', '2026-12-08', '2026-12-15', '2026-12-22'].map((d) => ({ at: at(`${d}T10:00:00+06:00`), source: 'BASE' as const }));
    const r = computeCredits({ now, policy: { weeklyBaseCredits: 2, monthlyCap: 4 }, uses, bonusEarned: 0 });
    expect(r.baseUsedThisMonth).toBe(4);
    expect(r.baseAvailable).toBe(0);
    expect(r.nextBaseAt?.toISOString()).toBe(at('2027-01-01T00:00:00+06:00').toISOString());
  });
  it('falls back to bonus credits when the base one is used', () => {
    const now = at('2026-12-29T10:00:00+06:00');
    const r = computeCredits({ now, policy, uses: [{ at: at('2026-12-28T10:00:00+06:00'), source: 'BASE' }], bonusEarned: 2 });
    expect(r.bonusAvailable).toBe(2);
    expect(r.nextSource).toBe('BONUS');
    const r2 = computeCredits({
      now,
      policy,
      uses: [
        { at: at('2026-12-28T10:00:00+06:00'), source: 'BASE' },
        { at: at('2026-12-28T12:00:00+06:00'), source: 'BONUS' },
        { at: at('2026-12-28T13:00:00+06:00'), source: 'BONUS' },
      ],
      bonusEarned: 2,
    });
    expect(r2.available).toBe(0);
  });
  it('does not count last month\u2019s bonus uses', () => {
    const now = at('2027-01-03T10:00:00+06:00');
    const r = computeCredits({ now, policy, uses: [{ at: at('2026-12-30T10:00:00+06:00'), source: 'BONUS' }], bonusEarned: 1 });
    expect(r.bonusAvailable).toBe(1);
  });
});

describe('policy', () => {
  it('falls back to defaults on bad input', () => {
    expect(parseLivePolicy(null)).toEqual({ ...DEFAULT_LIVE_POLICY, durationOptions: [30, 60, 120, 240], activityBonus: { ...DEFAULT_LIVE_POLICY.activityBonus } });
    const p = parseLivePolicy({ weeklyBaseCredits: 2, monthlyCap: -1, durationOptions: [120, 30, 30, 5000], pendingMaxHours: 24, reminderBeforeHours: 48, ratingWeight: 9 });
    expect(p.weeklyBaseCredits).toBe(2);
    expect(p.monthlyCap).toBe(4);
    expect(p.durationOptions).toEqual([30, 120]);
    expect(p.pendingMaxHours).toBe(24);
    expect(p.reminderBeforeHours).toBe(24);
    expect(p.ratingWeight).toBe(1.5);
  });
});

describe('activity bonus', () => {
  const rule = { enabled: true, postsPerCredit: 5, commentsPerCredit: 20, followersPerCredit: 50, maxPerMonth: 2 };
  it('adds credits per step and caps them', () => {
    expect(activityBonusCredits(rule, { posts: 4, comments: 19, followers: 49 })).toBe(0);
    expect(activityBonusCredits(rule, { posts: 5, comments: 0, followers: 0 })).toBe(1);
    expect(activityBonusCredits(rule, { posts: 50, comments: 100, followers: 500 })).toBe(2);
    expect(activityBonusCredits({ ...rule, enabled: false }, { posts: 50, comments: 0, followers: 0 })).toBe(0);
    expect(activityBonusCredits({ ...rule, postsPerCredit: 0 }, { posts: 50, comments: 0, followers: 0 })).toBe(0);
  });
});

describe('queue, expiry and rating', () => {
  it('estimates the wait from the place in the queue', () => {
    expect(estimateWaitMinutes(1, 8, false)).toBe(0);
    expect(estimateWaitMinutes(1, 8, true)).toBe(8);
    expect(estimateWaitMinutes(3, 8, true)).toBe(24);
  });
  it('expires a pending treatment 72 h after connecting and reminds 12 h before', () => {
    const connected = at('2026-12-29T10:00:00+06:00');
    const exp = pendingExpiry(connected, 72);
    expect(exp.toISOString()).toBe(at('2027-01-01T10:00:00+06:00').toISOString());
    expect(reminderDue(at('2026-12-31T21:00:00+06:00'), exp, 12, false)).toBe(false);
    expect(reminderDue(at('2026-12-31T22:30:00+06:00'), exp, 12, false)).toBe(true);
    expect(reminderDue(at('2026-12-31T22:30:00+06:00'), exp, 12, true)).toBe(false);
    expect(reminderDue(at('2027-01-01T11:00:00+06:00'), exp, 12, false)).toBe(false);
  });
  it('weights Free Zone reviews in the overall rating', () => {
    expect(combinedRating({ paidSum: 0, paidCount: 0, freeSum: 0, freeCount: 0, weight: 1.5 })).toEqual({ avg: 0, count: 0 });
    // paid: 2 reviews of 3 → 6; free: 2 reviews of 5 → 10, weight 1.5 → (6 + 15) / (2 + 3) = 4.2
    expect(combinedRating({ paidSum: 6, paidCount: 2, freeSum: 10, freeCount: 2, weight: 1.5 })).toEqual({ avg: 4.2, count: 4 });
  });
});
