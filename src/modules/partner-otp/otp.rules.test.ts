import { describe, expect, it } from 'vitest';

import { cleanCode, isOtpPurpose, otpSmsText, phoneHint, SIGNED_IN_PURPOSES } from './otp.rules.js';

describe('partner otp rules', () => {
  it('turns Bengali digits and spaces into a six digit code', () => {
    expect(cleanCode('১২৩ ৪৫৬')).toBe('123456');
    expect(cleanCode(' 098765 ')).toBe('098765');
  });
  it('refuses anything that is not six digits', () => {
    for (const bad of ['12345', '1234567', 'abcdef', '12 34 5a', '']) expect(cleanCode(bad)).toBeNull();
  });
  it('knows its purposes, and sign-in is not one a signed-in partner can ask for', () => {
    expect(isOtpPurpose('LOGOUT')).toBe(true);
    expect(isOtpPurpose('DELETE_EVERYTHING')).toBe(false);
    expect(SIGNED_IN_PURPOSES).not.toContain('LOGIN');
    expect(SIGNED_IN_PURPOSES).toContain('PAYOUT_ACCOUNT_ADD');
  });
  it('writes plain ASCII text with the code and the minutes', () => {
    const text = otpSmsText('PAYOUT_AUTO', '482913');
    expect(text).toContain('482913');
    expect(text).toContain('5 min');
    expect(/^[\x20-\x7E]+$/.test(text)).toBe(true);
  });
  it('shows only the edges of the phone number', () => {
    expect(phoneHint('8801712345678')).toBe('88017•••••678');
    expect(phoneHint('123')).toBe('****');
  });
});
