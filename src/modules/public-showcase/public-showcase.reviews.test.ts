import { describe, expect, it } from 'vitest';

import { providerKindSchema, reviewsQuerySchema, toPublicProviderReview, type ReviewRow } from './public-showcase.reviews.js';

describe('reviewsQuerySchema', () => {
  it('applies public defaults', () => {
    expect(reviewsQuerySchema.parse({})).toEqual({ locale: 'bn', page: 1, limit: 10, sort: 'newest' });
  });

  it('rejects oversized pages and unknown keys', () => {
    expect(reviewsQuerySchema.safeParse({ limit: '31' }).success).toBe(false);
    expect(reviewsQuerySchema.safeParse({ page: '0' }).success).toBe(false);
    expect(reviewsQuerySchema.safeParse({ offerngId: 'x' }).success).toBe(false);
  });

  it('accepts the three provider kinds only', () => {
    expect(providerKindSchema.safeParse('DOCTOR').success).toBe(true);
    expect(providerKindSchema.safeParse('doctor').success).toBe(false);
    expect(providerKindSchema.safeParse('CLINIC').success).toBe(false);
  });
});

describe('toPublicProviderReview', () => {
  const row: ReviewRow & { customer?: { displayName: string }; customerId?: string } = {
    id: 'r1',
    rating: 5,
    comment: 'সময়মতো এসেছেন',
    tags: ['punctual'],
    reply: 'ধন্যবাদ',
    createdAt: new Date('2026-12-01T10:00:00Z'),
    offeringId: 'o1',
    offering: { title: 'খামার পরিদর্শন' },
    customer: { displayName: 'নমুনা গ্রাহক' },
    customerId: 'c1',
  };

  it('projects only approved public fields', () => {
    expect(toPublicProviderReview(row)).toEqual({
      id: 'r1',
      rating: 5,
      comment: 'সময়মতো এসেছেন',
      tags: ['punctual'],
      reply: 'ধন্যবাদ',
      createdAt: row.createdAt,
      offeringId: 'o1',
      offeringTitle: 'খামার পরিদর্শন',
    });
  });

  it('never exposes customer identity or request identifiers', () => {
    const item = toPublicProviderReview(row) as unknown as Record<string, unknown>;
    expect(item).not.toHaveProperty('customer');
    expect(item).not.toHaveProperty('customerId');
    expect(item).not.toHaveProperty('serviceRequestId');
    expect(item).not.toHaveProperty('status');
  });
});
