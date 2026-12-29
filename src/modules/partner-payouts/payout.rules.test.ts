import { describe, expect, it } from 'vitest';

import {
  decidePayout, feesUnderRule, firstTuesdayDay, isPayable, nextPayoutPeriod, payoutDateKey, payoutInstant, payoutReference,
  periodKeyOf, pickRule, checkRuleInput, resolveFees, type RuleLike,
} from './payout.rules.js';

const rule = (o: Partial<RuleLike> = {}): RuleLike => ({
  id: 'r', providerKind: null, providerId: null, offeringId: null, deliveryMode: null, speciesGroup: null,
  platformPct: 20, platformFlatBdt: null, processingPct: 5, minFeeBdt: null, validFrom: new Date('2026-01-01T00:00:00Z'), validTo: null, ...o,
});
const ctx = { providerKind: 'DOCTOR', providerId: 'p1', offeringId: 'o1', deliveryMode: 'HOME_VISIT', speciesGroup: 'pet' };

describe('first Tuesday of the month', () => {
  it('matches the dates in the plan', () => {
    expect(payoutDateKey('2027-01')).toBe('2027-01-05');
    expect(payoutDateKey('2027-02')).toBe('2027-02-02');
    expect(payoutDateKey('2027-03')).toBe('2027-03-02');
  });
  it('is always day 1 to 7', () => {
    for (let m = 1; m <= 12; m++) {
      const d = firstTuesdayDay(`2027-${String(m).padStart(2, '0')}`);
      expect(d).toBeGreaterThanOrEqual(1);
      expect(d).toBeLessThanOrEqual(7);
    }
  });
  it('moves to the next working day on a holiday', () => {
    expect(payoutDateKey('2027-01', new Set(['2027-01-05']))).toBe('2027-01-06');
    expect(payoutDateKey('2027-01', new Set(['2027-01-05', '2027-01-06']))).toBe('2027-01-07');
  });
  it('skips the Friday and Saturday weekend', () => {
    expect(payoutDateKey('2027-01', new Set(['2027-01-05', '2027-01-06', '2027-01-07']))).toBe('2027-01-10');
  });
  it('pays December earnings on 5 January 2027, 10:00 Dhaka', () => {
    expect(payoutInstant('2026-12').toISOString()).toBe('2027-01-05T04:00:00.000Z');
  });
});

describe('next payout period', () => {
  it('before the Tuesday it is last month', () => {
    const n = nextPayoutPeriod(new Date('2027-01-02T10:00:00Z'));
    expect(n.periodKey).toBe('2026-12');
    expect(n.scheduledFor.toISOString()).toBe('2027-01-05T04:00:00.000Z');
  });
  it('after the Tuesday it is the month just ended', () => {
    expect(nextPayoutPeriod(new Date('2027-01-06T00:00:00Z')).periodKey).toBe('2027-01');
  });
  it('uses Dhaka time for the month edge', () => {
    expect(periodKeyOf(new Date('2026-12-31T18:30:00Z'))).toBe('2027-01');
  });
});

describe('commission rule priority', () => {
  it('partner beats service beats mode and species beats partner type', () => {
    const rules = [
      rule({ id: 'default' }),
      rule({ id: 'kind', providerKind: 'DOCTOR' }),
      rule({ id: 'modeSpecies', deliveryMode: 'HOME_VISIT', speciesGroup: 'pet' }),
      rule({ id: 'service', offeringId: 'o1' }),
      rule({ id: 'partner', providerId: 'p1' }),
    ];
    expect(pickRule(rules, ctx, new Date('2026-06-01'))?.id).toBe('partner');
    expect(pickRule(rules.filter((r) => r.id !== 'partner'), ctx, new Date('2026-06-01'))?.id).toBe('service');
    expect(pickRule(rules.filter((r) => !['partner', 'service'].includes(r.id)), ctx, new Date('2026-06-01'))?.id).toBe('modeSpecies');
    expect(pickRule(rules.filter((r) => ['kind', 'default'].includes(r.id)), ctx, new Date('2026-06-01'))?.id).toBe('kind');
  });
  it('ignores rules for other partners or outside their dates', () => {
    expect(pickRule([rule({ providerId: 'other' })], ctx, new Date('2026-06-01'))).toBeNull();
    expect(pickRule([rule({ validFrom: new Date('2027-02-01') })], ctx, new Date('2026-06-01'))).toBeNull();
    expect(pickRule([rule({ validTo: new Date('2026-05-01') })], ctx, new Date('2026-06-01'))).toBeNull();
  });
  it('a newer rule wins a tie', () => {
    const a = rule({ id: 'a', validFrom: new Date('2026-01-01') });
    const b = rule({ id: 'b', validFrom: new Date('2026-05-01') });
    expect(pickRule([a, b], ctx, new Date('2026-06-01'))?.id).toBe('b');
  });
});

describe('fees', () => {
  it('1000 taka online pays the partner 750 under 20% + 5%', () => {
    const f = feesUnderRule(1000, rule());
    expect([f.platformFeeBdt, f.processingFeeBdt, f.providerNetBdt]).toEqual([200, 50, 750]);
  });
  it('a flat fee is capped at the amount and a minimum raises a percent fee', () => {
    expect(feesUnderRule(1000, rule({ platformPct: null, platformFlatBdt: 50 })).providerNetBdt).toBe(900);
    expect(feesUnderRule(20, rule({ platformPct: null, platformFlatBdt: 500 })).providerNetBdt).toBe(0);
    expect(feesUnderRule(100, rule({ minFeeBdt: 50 })).platformFeeBdt).toBe(50);
  });
  it('falls back to the service policy when no rule matches', () => {
    expect(resolveFees(1000, null, { processingPct: 5, platformPct: 20 }).providerNetBdt).toBe(750);
    expect(resolveFees(1000, rule({ platformPct: 15 }), { processingPct: 5, platformPct: 20 }).providerNetBdt).toBe(800);
  });
  it('validates admin input', () => {
    expect(checkRuleInput({ platformPct: 20, platformFlatBdt: null, processingPct: 5, minFeeBdt: null })).toBeNull();
    expect(checkRuleInput({ platformPct: 20, platformFlatBdt: 50, processingPct: 5, minFeeBdt: null })).not.toBeNull();
    expect(checkRuleInput({ platformPct: null, platformFlatBdt: null, processingPct: 5, minFeeBdt: null })).not.toBeNull();
    expect(checkRuleInput({ platformPct: 80, platformFlatBdt: null, processingPct: 5, minFeeBdt: null })).not.toBeNull();
  });
});

describe('what goes into a batch', () => {
  const scheduledFor = new Date('2027-01-05T04:00:00Z');
  const o = { scheduledFor, waitHours: 72, held: new Set<string>(), disputed: new Set<string>() };
  const pay = (settledAt: string, id = 'a') => ({ id, providerNetBdt: 750, amountBdt: 1000, settledAt: new Date(settledAt) });

  it('takes last month and anything older that was missed', () => {
    expect(isPayable(pay('2026-12-20T00:00:00Z'), o)).toBe(true);
    expect(isPayable(pay('2026-09-01T00:00:00Z'), o)).toBe(true);
  });
  it('leaves this month for next time, and anything inside the Dhaka month edge', () => {
    expect(isPayable(pay('2027-01-02T00:00:00Z'), o)).toBe(false);
    expect(isPayable(pay('2026-12-31T18:30:00Z'), o)).toBe(false); // 1 Jan 00:30 in Dhaka
  });
  it('respects the wait, holds and disputes', () => {
    expect(isPayable(pay('2026-12-31T17:00:00Z'), { ...o, waitHours: 72 })).toBe(true);
    expect(isPayable(pay('2026-12-20T00:00:00Z'), { ...o, held: new Set(['a']) })).toBe(false);
    expect(isPayable(pay('2026-12-20T00:00:00Z'), { ...o, disputed: new Set(['a']) })).toBe(false);
    expect(isPayable({ ...pay('2026-12-20T00:00:00Z'), settledAt: null }, o)).toBe(false);
  });
});

describe('what happens to a partner total', () => {
  const base = { netBdt: 17550, minPayoutBdt: 500, autoEnabled: true, partnerHeld: false, suspended: false, hasUsableAccount: true };
  it('pays a normal partner', () => expect(decidePayout(base).status).toBe('READY'));
  it('waits quietly below the minimum', () => expect(decidePayout({ ...base, netBdt: 499.99 }).status).toBe('SKIP'));
  it('does not pay when the partner switched auto off', () => expect(decidePayout({ ...base, autoEnabled: false }).status).toBe('SKIP'));
  it('shows holds and missing accounts', () => {
    expect(decidePayout({ ...base, partnerHeld: true }).status).toBe('HELD');
    expect(decidePayout({ ...base, suspended: true }).status).toBe('HELD');
    expect(decidePayout({ ...base, hasUsableAccount: false }).status).toBe('NO_ACCOUNT');
  });
});

it('builds a readable reference', () => expect(payoutReference('2026-12', 42)).toBe('PD-202612-0042'));
