import { describe, expect, it } from 'vitest';

import { deidentify, maskEmail, maskName, maskPhone } from './masking.js';

describe('masking', () => {
  it('masks phone, email and name', () => {
    expect(maskPhone('01712345678')).toBe('017••••••78');
    expect(maskEmail('farmer@example.com')).toBe('f•••••@example.com');
    expect(maskName('Rahim Uddin')).toBe('R•••• U••••');
    expect(maskPhone(null)).toBe('');
  });
  it('removes direct identifiers', () => {
    const r = deidentify({ phone: '017', email: 'a@b.c', name: 'X', disease: 'FMD' });
    expect(r).toEqual({ disease: 'FMD' });
  });
});
