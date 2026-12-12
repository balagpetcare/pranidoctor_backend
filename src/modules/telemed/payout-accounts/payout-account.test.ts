import { describe, expect, it } from 'vitest';

import { PayoutAccountError, maskAccountNumber, normaliseBdMobile, validatePayoutAccount } from './payout-account.js';
import { decryptAccountNumber, encryptAccountNumber, PayoutCryptoError } from './account-crypto.js';

const KEY = Buffer.alloc(32, 7).toString('base64');

describe('payout destinations', () => {
  it('accepts bKash/Nagad mobile numbers in common forms', () => {
    expect(normaliseBdMobile('01712345678')).toBe('01712345678');
    expect(normaliseBdMobile('+880 1712-345678')).toBe('01712345678');
    expect(normaliseBdMobile('০১৭১২৩৪৫৬৭৮')).toBe('01712345678');
  });

  it('rejects invalid mobile numbers', () => {
    for (const bad of ['0161234567', '017123456', '02123456789']) {
      expect(() => normaliseBdMobile(bad)).toThrow(PayoutAccountError);
    }
  });

  it('validates bank accounts and requires a bank name', () => {
    const ok = validatePayoutAccount({ method: 'BANK', accountName: 'Dr Rahim', bankName: 'Sonali Bank', accountNumber: '1234 5678 9012' });
    expect(ok.accountNumber).toBe('123456789012');
    expect(() => validatePayoutAccount({ method: 'BANK', accountName: 'Dr Rahim', bankName: 'S', accountNumber: '123456789' })).toThrow(PayoutAccountError);
    expect(() => validatePayoutAccount({ method: 'BANK', accountName: 'Dr Rahim', bankName: 'Sonali', accountNumber: 'abc' })).toThrow(PayoutAccountError);
  });

  it('masks account numbers for display', () => {
    expect(maskAccountNumber('123456789012')).toBe('********9012');
  });
});

describe('account number encryption', () => {
  it('round-trips and never stores plain text', () => {
    const enc = encryptAccountNumber('01712345678', KEY);
    expect(enc).not.toContain('01712345678');
    expect(decryptAccountNumber(enc, KEY)).toBe('01712345678');
  });

  it('uses a fresh IV each time', () => {
    expect(encryptAccountNumber('123', KEY)).not.toBe(encryptAccountNumber('123', KEY));
  });

  it('fails on tampering and on a wrong key', () => {
    const enc = encryptAccountNumber('123456', KEY);
    const tampered = enc.slice(0, -2) + (enc.endsWith('A') ? 'B' : 'A') + enc.slice(-1);
    expect(() => decryptAccountNumber(tampered, KEY)).toThrow();
    expect(() => decryptAccountNumber(enc, Buffer.alloc(32, 9).toString('base64'))).toThrow();
  });

  it('refuses a missing or wrong-length key', () => {
    expect(() => encryptAccountNumber('1', undefined)).toThrow(PayoutCryptoError);
    expect(() => encryptAccountNumber('1', Buffer.alloc(16).toString('base64'))).toThrow(PayoutCryptoError);
  });
});
