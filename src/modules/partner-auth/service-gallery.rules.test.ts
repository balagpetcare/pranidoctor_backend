import { describe, expect, it } from 'vitest';

import {
  averageRating,
  buildPendingEdit,
  checkCanRate,
  normalizeIncludes,
  validateReviewInput,
} from './service-gallery.rules.js';

const live = { title: 'ভিজিট', description: 'বিবরণ', includes: ['ক', 'খ'] };

describe('buildPendingEdit', () => {
  it('returns null when nothing changes', () => {
    expect(buildPendingEdit(live, { title: 'ভিজিট', includes: ['ক', 'খ'] })).toBeNull();
  });
  it('merges the patch over the live copy', () => {
    expect(buildPendingEdit(live, { description: 'নতুন' })).toEqual({ ...live, description: 'নতুন' });
  });
  it('detects an includes change', () => {
    expect(buildPendingEdit(live, { includes: ['ক'] })?.includes).toEqual(['ক']);
  });
});

describe('normalizeIncludes', () => {
  it('trims, drops blanks and duplicates', () => {
    expect(normalizeIncludes([' ক ', '', 'ক', 'খ'])).toEqual({ ok: true, value: ['ক', 'খ'] });
  });
  it('rejects too many points', () => {
    expect(normalizeIncludes(Array.from({ length: 11 }, (_, i) => `p${i}`)).ok).toBe(false);
  });
});

describe('validateReviewInput', () => {
  it('accepts a valid review', () => {
    const r = validateReviewInput({ rating: 5, tags: ['on_time'], comment: ' ভালো ' });
    expect(r).toEqual({ ok: true, rating: 5, tags: ['on_time'], comment: 'ভালো' });
  });
  it('rejects out-of-range rating and unknown tags', () => {
    expect(validateReviewInput({ rating: 0 }).ok).toBe(false);
    expect(validateReviewInput({ rating: 6 }).ok).toBe(false);
    expect(validateReviewInput({ rating: 4, tags: ['x'] }).ok).toBe(false);
  });
});

describe('checkCanRate', () => {
  const base = { customerId: 'c1', status: 'COMPLETED', offeringId: 'o1', completedAt: new Date('2026-11-01'), hasReview: false };
  const now = new Date('2026-11-07');
  it('allows the owner of a completed booking', () => {
    expect(checkCanRate(base, 'c1', now).ok).toBe(true);
  });
  it('blocks others, unfinished, duplicate and expired', () => {
    expect(checkCanRate(base, 'c2', now)).toMatchObject({ ok: false, code: 'NOT_FOUND' });
    expect(checkCanRate({ ...base, status: 'ACCEPTED' }, 'c1', now)).toMatchObject({ code: 'NOT_COMPLETED' });
    expect(checkCanRate({ ...base, hasReview: true }, 'c1', now)).toMatchObject({ code: 'ALREADY_REVIEWED' });
    expect(checkCanRate({ ...base, completedAt: new Date('2026-09-01') }, 'c1', now)).toMatchObject({ code: 'WINDOW_CLOSED' });
    expect(checkCanRate({ ...base, offeringId: null }, 'c1', now)).toMatchObject({ code: 'NO_SERVICE' });
  });
});

describe('averageRating', () => {
  it('rounds to two decimals', () => {
    expect(averageRating(14, 3)).toBe(4.67);
    expect(averageRating(0, 0)).toBe(0);
  });
});
