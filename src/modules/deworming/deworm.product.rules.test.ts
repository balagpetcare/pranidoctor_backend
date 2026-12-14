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

import { classifyBulkRow, currentPrice, parseBulkPriceCsv, validatePack, validatePriceAmount, validateVocab } from './deworm.product.rules.js';

describe('currentPrice', () => {
  const rows = [
    { priceKind: 'MRP', amountBdt: 7, effectiveFromKey: '2023-09-01' },
    { priceKind: 'MRP', amountBdt: 8, effectiveFromKey: '2026-01-01' },
    { priceKind: 'MRP', amountBdt: 9, effectiveFromKey: '2027-01-01' },
    { priceKind: 'TRADE', amountBdt: 5, effectiveFromKey: '2026-01-01' },
  ] as const;
  it('picks the latest price not in the future, per kind', () => {
    expect(currentPrice([...rows], '2026-11-14')?.amountBdt).toBe(8);
    expect(currentPrice([...rows], '2026-11-14', 'TRADE')?.amountBdt).toBe(5);
  });
  it('null when nothing is in force yet', () => expect(currentPrice([...rows], '2020-01-01')).toBeNull());
  it('price effective today counts', () => expect(currentPrice([...rows], '2027-01-01')?.amountBdt).toBe(9));
});

describe('validators', () => {
  it('validatePack', () => {
    expect(validatePack({ packType: 'VIAL', quantity: 100, unit: 'ML' })).toBeNull();
    expect(validatePack({ packType: 'X', quantity: 1, unit: 'ML' })).not.toBeNull();
    expect(validatePack({ packType: 'VIAL', quantity: 0, unit: 'ML' })).not.toBeNull();
    expect(validatePack({ packType: 'VIAL', quantity: 1, unit: 'LITRE' })).not.toBeNull();
  });
  it('validatePriceAmount', () => {
    expect(validatePriceAmount(7.67)).toBeNull();
    for (const v of [0, -1, NaN, 1e9]) expect(validatePriceAmount(v)).not.toBeNull();
  });
  it('validateVocab', () => {
    expect(validateVocab({ useCategories: ['POULTRY'], parasiteClasses: ['NEMATODE'], dosageForm: 'BOLUS', pregnancyPolicy: 'ALLOWED' })).toBeNull();
    expect(validateVocab({ useCategories: ['COW'] })).not.toBeNull();
    expect(validateVocab({ dosageForm: 'PILL' })).not.toBeNull();
    expect(validateVocab({ lactationPolicy: 'MAYBE' })).not.toBeNull();
  });
});

describe('parseBulkPriceCsv', () => {
  const head = 'productCode,packType,quantity,unit,amountBdt,effectiveFrom,priceKind,source';
  it('parses valid rows, BOM and quotes', () => {
    const r = parseBulkPriceCsv(`﻿${head}\nDW_A,vial,100,ml,"1,150",2026-11-01,,"Company list, Nov"\n`.replace('"1,150"', '1150'));
    expect(r.errors).toEqual([]);
    expect(r.rows[0]).toMatchObject({ productCode: 'DW_A', packType: 'VIAL', quantity: 100, unit: 'ML', amountBdt: 1150, priceKind: 'MRP', source: 'Company list, Nov' });
  });
  it('reports row errors with line numbers and keeps good rows', () => {
    const r = parseBulkPriceCsv(`${head}\nDW_A,VIAL,100,ML,10,2026-11-01\nDW_B,VIAL,0,ML,10,2026-11-01\nDW_C,VIAL,5,ML,abc,2026-11-01\nDW_D,VIAL,5,ML,10,01/11/2026`);
    expect(r.rows).toHaveLength(1);
    expect(r.errors.map((e) => e.line)).toEqual([3, 4, 5]);
  });
  it('rejects a wrong header or empty file', () => {
    expect(parseBulkPriceCsv('a,b,c\n1,2,3').rows).toEqual([]);
    expect(parseBulkPriceCsv('a,b,c\n1,2,3').errors).toHaveLength(1);
    expect(parseBulkPriceCsv('').errors).toHaveLength(1);
  });
});

describe('classifyBulkRow', () => {
  const row = { amountBdt: 10, effectiveFromKey: '2026-11-01', priceKind: 'MRP' } as const;
  it('unknown product', () => expect(classifyBulkRow(false, false, [], row)).toBe('UNKNOWN_PRODUCT'));
  it('new pack', () => expect(classifyBulkRow(true, false, [], row)).toBe('NEW_PACK_AND_PRICE'));
  it('adds a changed price; skips an identical latest one', () => {
    expect(classifyBulkRow(true, true, [{ priceKind: 'MRP', amountBdt: 9, effectiveFromKey: '2026-01-01' }], row)).toBe('ADD_PRICE');
    expect(classifyBulkRow(true, true, [{ priceKind: 'MRP', amountBdt: 10, effectiveFromKey: '2026-01-01' }], row)).toBe('UNCHANGED');
  });
  it('same date: same amount unchanged, different amount refused', () => {
    expect(classifyBulkRow(true, true, [{ priceKind: 'MRP', amountBdt: 10, effectiveFromKey: '2026-11-01' }], row)).toBe('UNCHANGED');
    expect(classifyBulkRow(true, true, [{ priceKind: 'MRP', amountBdt: 11, effectiveFromKey: '2026-11-01' }], row)).toBe('PRICE_EXISTS_DIFFERENT');
  });
});
