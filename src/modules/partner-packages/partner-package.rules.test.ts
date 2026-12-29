import { describe, expect, it } from 'vitest';

import { DEFAULT_AI_FEE_SETTINGS } from '../partner-auth/partner-fee-policy.js';
import {
  addDhakaMonths,
  billableMonths,
  billDueAt,
  billOverdue,
  cleanTrxRef,
  DEFAULT_PACKAGE_SETTINGS,
  dhakaDateKey,
  doctorState,
  isDateKey,
  monthRange,
  nextPackagePeriod,
  parsePackageSettings,
  shiftMonth,
  technicianBill,
  technicianState,
} from './partner-package.rules.js';
import { hiddenCondition } from './partner-package.visibility.js';

const at = (iso: string) => new Date(iso);
const on = { ...DEFAULT_PACKAGE_SETTINGS, doctorRequiredFrom: '2027-01-01', technicianBillingFrom: '2027-01' };

describe('package settings', () => {
  it('is off by default and stays off when the stored value is broken', () => {
    expect(parsePackageSettings(null)).toEqual(DEFAULT_PACKAGE_SETTINGS);
    expect(parsePackageSettings({ doctorRequiredFrom: 'yes', technicianBillingFrom: '2027-13' })).toMatchObject({
      doctorRequiredFrom: null,
      technicianBillingFrom: null,
    });
    expect(isDateKey('2027-02-30')).toBe(false);
  });

  it('keeps only usable payment accounts', () => {
    const parsed = parsePackageSettings({ manualAccounts: [{ method: 'BKASH', number: ' 01 ' }, { method: 'X', number: '1' }, null] });
    expect(parsed.manualAccounts).toEqual([{ method: 'BKASH', number: '01', note: '' }]);
  });
});

describe('Dhaka calendar', () => {
  it('counts a month from Dhaka midnight', () => {
    expect(monthRange('2027-01').start.toISOString()).toBe('2026-12-31T18:00:00.000Z');
    expect(shiftMonth('2027-01', -1)).toBe('2026-12');
  });

  it('moves the 31st to the last day of a short month', () => {
    expect(dhakaDateKey(addDhakaMonths(at('2027-01-31T06:00:00Z'), 1))).toBe('2027-02-28');
    // 20:00 UTC on the 30th is already the 31st in Dhaka.
    expect(dhakaDateKey(addDhakaMonths(at('2027-01-30T20:00:00Z'), 1))).toBe('2027-02-28');
  });
});

describe('doctor package', () => {
  const now = at('2027-02-10T06:00:00Z');

  it('adds a renewal after the days already paid', () => {
    const until = at('2027-02-20T06:00:00Z');
    expect(nextPackagePeriod(now, until, 1)).toEqual({ start: until, end: at('2027-03-20T06:00:00Z') });
    expect(nextPackagePeriod(now, at('2027-01-01T00:00:00Z'), 1).start).toEqual(now);
  });

  it('hides nobody before the rule starts', () => {
    expect(doctorState(on, null, at('2026-12-31T17:59:00Z'))).toBe('NOT_REQUIRED');
    expect(hiddenCondition('DOCTOR', on, at('2026-12-31T17:59:00Z'))).toBeNull();
    expect(hiddenCondition('DOCTOR', on, at('2026-12-31T18:00:00Z'))).not.toBeNull();
    expect(hiddenCondition('HEALTH_WORKER', on, now)).toBeNull();
  });

  it('allows the grace days, then expires', () => {
    const sub = (visibleUntil: string, freeUntil: string | null = null) => ({ visibleUntil: at(visibleUntil), freeUntil: freeUntil ? at(freeUntil) : null });
    expect(doctorState(on, null, now)).toBe('NONE');
    expect(doctorState(on, sub('2027-02-11T00:00:00Z'), now)).toBe('ACTIVE');
    expect(doctorState(on, sub('2027-02-08T00:00:00Z'), now)).toBe('GRACE');
    expect(doctorState(on, sub('2027-02-01T00:00:00Z'), now)).toBe('EXPIRED');
    expect(doctorState(on, sub('2027-02-01T00:00:00Z', '2027-03-01T00:00:00Z'), now)).toBe('FREE');
  });
});

describe('technician bill', () => {
  const period = monthRange('2027-01');
  const base = {
    fees: DEFAULT_AI_FEE_SETTINGS,
    isDoctor: false,
    joinedAt: at('2026-06-01T00:00:00Z'),
    freeUntil: null,
    customFeeBdt: null,
    period,
    servicePrices: [500, 700],
    waiverCount: 2,
  };

  it('is the monthly fee plus the fee of each service', () => {
    expect(technicianBill(base)).toMatchObject({ monthlyFeeBdt: 1500, serviceFeeBdt: 100, totalBdt: 1600, waived: null });
  });

  it('drops only the monthly fee for a doctor, a joining month, free time and the service target', () => {
    for (const [change, waived] of [
      [{ isDoctor: true }, 'DOCTOR'],
      [{ joinedAt: at('2027-01-15T00:00:00Z') }, 'JOINING_MONTH'],
      [{ freeUntil: period.end }, 'FREE'],
      [{ waiverCount: 60 }, 'TARGET'],
    ] as const) {
      expect(technicianBill({ ...base, ...change })).toMatchObject({ monthlyFeeBdt: 0, serviceFeeBdt: 100, waived });
    }
    expect(technicianBill({ ...base, freeUntil: at('2027-01-20T00:00:00Z') }).waived).toBeNull();
  });

  it('uses a custom fee and a percentage', () => {
    const fees = { ...DEFAULT_AI_FEE_SETTINGS, perServiceFeePercent: 10 };
    expect(technicianBill({ ...base, fees, customFeeBdt: 1000 }).totalBdt).toBe(1000 + 50 + 70);
  });

  it('bills finished months only, from the chosen month', () => {
    expect(billableMonths('2027-01', at('2027-01-31T17:00:00Z'))).toEqual([]);
    expect(billableMonths('2027-01', at('2027-01-31T18:00:00Z'))).toEqual(['2027-01']);
    expect(billableMonths('2027-01', at('2027-03-05T00:00:00Z'))).toEqual(['2027-01', '2027-02']);
    expect(billableMonths(null, at('2027-03-05T00:00:00Z'))).toEqual([]);
  });

  it('is due at the end of the 10th, and never without notice', () => {
    expect(billDueAt('2027-01', 10, 3, at('2027-02-01T00:00:00Z')).toISOString()).toBe('2027-02-10T18:00:00.000Z');
    expect(billDueAt('2027-01', 10, 3, at('2027-02-15T06:00:00Z')).toISOString()).toBe('2027-02-18T18:00:00.000Z');
  });

  it('does not punish a payment sent in time', () => {
    const dueAt = at('2027-02-10T18:00:00Z');
    const later = at('2027-02-12T00:00:00Z');
    expect(billOverdue({ status: 'DUE', dueAt, submittedAt: null }, later)).toBe(true);
    expect(billOverdue({ status: 'SUBMITTED', dueAt, submittedAt: at('2027-02-10T10:00:00Z') }, later)).toBe(false);
    expect(billOverdue({ status: 'SUBMITTED', dueAt, submittedAt: later }, later)).toBe(true);
    expect(technicianState(on, null, [{ status: 'DUE', dueAt, submittedAt: null }], later)).toBe('OVERDUE');
    expect(technicianState(on, null, [{ status: 'PAID', dueAt, submittedAt: null }], later)).toBe('CLEAR');
  });
});

it('reads a typed transaction number the way wallets print it', () => {
  expect(cleanTrxRef(' 9ab c12xyz ')).toBe('9ABC12XYZ');
  expect(cleanTrxRef('১২৩৪৫৬')).toBeNull();
  expect(cleanTrxRef('ab')).toBeNull();
});
