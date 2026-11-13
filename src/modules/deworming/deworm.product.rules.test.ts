import { describe, expect, it } from 'vitest';
import { productEligibility, toProductWithdrawal, validateWithdrawalInput, type DewormProductRow } from './deworm.product.rules.js';

const base: DewormProductRow = { verification: 'VERIFIED', isActive: true, registrationExpiryKey: '2030-01-01', targetCodes: ['T1'], groupCodes: ['G1'], meatDays: null, meatProhibited: false, milkHours: null, milkProhibited: false, eggDays: null, eggProhibited: false };
const ctx = { targetCode: 'T1', groupCode: 'G1', todayKey: '2026-11-13' } as const;

describe('productEligibility', () => {
  it('OK when verified, active, in date and matching', () => expect(productEligibility(base, ctx)).toBe('OK'));
  it('rejects unverified / withdrawn', () => {
    expect(productEligibility({ ...base, verification: 'UNVERIFIED' }, ctx)).toBe('NOT_VERIFIED');
    expect(productEligibility({ ...base, verification: 'WITHDRAWN' }, ctx)).toBe('NOT_VERIFIED');
  });
  it('rejects inactive, expired, missing expiry', () => {
    expect(productEligibility({ ...base, isActive: false }, ctx)).toBe('INACTIVE');
    expect(productEligibility({ ...base, registrationExpiryKey: '2026-11-12' }, ctx)).toBe('REGISTRATION_EXPIRED');
    expect(productEligibility({ ...base, registrationExpiryKey: null }, ctx)).toBe('REGISTRATION_EXPIRED');
  });
  it('expiry on today is still valid', () => expect(productEligibility({ ...base, registrationExpiryKey: '2026-11-13' }, ctx)).toBe('OK'));
  it('rejects target / group mismatch and unresolved group', () => {
    expect(productEligibility(base, { ...ctx, targetCode: 'X' })).toBe('TARGET_MISMATCH');
    expect(productEligibility(base, { ...ctx, groupCode: 'X' })).toBe('GROUP_MISMATCH');
    expect(productEligibility(base, { ...ctx, groupCode: null })).toBe('GROUP_MISMATCH');
  });
});

describe('toProductWithdrawal', () => {
  it('keeps unknown as null, never zero', () => expect(toProductWithdrawal(base)).toEqual({ meatDays: null, milkHours: null, eggDays: null }));
  it('maps numbers and prohibited flags (prohibited wins)', () => {
    expect(toProductWithdrawal({ ...base, meatDays: 0, milkHours: 48, milkProhibited: true, eggDays: 7 })).toEqual({ meatDays: 0, milkHours: 'PROHIBITED', eggDays: 7 });
  });
});

describe('validateWithdrawalInput', () => {
  it('accepts null and whole non-negative numbers', () => expect(validateWithdrawalInput({ meatDays: null, milkHours: 0, eggDays: 10 })).toBeNull());
  it('rejects negatives, fractions, absurd values', () => {
    expect(validateWithdrawalInput({ meatDays: -1, milkHours: null, eggDays: null })).not.toBeNull();
    expect(validateWithdrawalInput({ meatDays: 1.5, milkHours: null, eggDays: null })).not.toBeNull();
    expect(validateWithdrawalInput({ meatDays: 99999, milkHours: null, eggDays: null })).not.toBeNull();
  });
});
