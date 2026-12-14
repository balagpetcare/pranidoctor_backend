import { describe, expect, it } from 'vitest';

import { grantCovers, type GrantRow } from './grants.service.js';

const now = new Date('2026-12-20T00:00:00Z');
const base: GrantRow = { id: 'g', level: 'AGGREGATE', validFrom: new Date('2026-12-01'), validUntil: null, revokedAt: null, caseRef: null };

describe('grantCovers', () => {
  it('aggregate grant covers aggregate only', () => {
    expect(grantCovers(base, 'AGGREGATE', null, now)).toBe(true);
    expect(grantCovers(base, 'DEIDENTIFIED', null, now)).toBe(false);
  });
  it('rejects revoked, expired and not-yet-valid grants', () => {
    expect(grantCovers({ ...base, revokedAt: new Date('2026-12-10') }, 'AGGREGATE', null, now)).toBe(false);
    expect(grantCovers({ ...base, validUntil: new Date('2026-12-10') }, 'AGGREGATE', null, now)).toBe(false);
    expect(grantCovers({ ...base, validFrom: new Date('2027-01-01') }, 'AGGREGATE', null, now)).toBe(false);
  });
  it('rejects grants whose validity window exceeds 90 days', () => {
    const g: GrantRow = { ...base, level: 'IDENTIFIED', validUntil: new Date('2027-04-01'), caseRef: 'C-1' };
    expect(grantCovers(g, 'IDENTIFIED', 'C-1', now)).toBe(false);
  });

  it('identified access needs an expiry and the matching case', () => {
    const g: GrantRow = { ...base, level: 'IDENTIFIED', validUntil: new Date('2027-01-01'), caseRef: 'C-1' };
    expect(grantCovers(g, 'IDENTIFIED', 'C-1', now)).toBe(true);
    expect(grantCovers(g, 'IDENTIFIED', 'C-2', now)).toBe(false);
    expect(grantCovers({ ...g, validUntil: null }, 'IDENTIFIED', 'C-1', now)).toBe(false);
    expect(grantCovers(g, 'DEIDENTIFIED', null, now)).toBe(true);
  });
});
