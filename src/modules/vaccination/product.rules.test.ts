import { describe, expect, it } from 'vitest';

import { buildRankingAudit, ineligibleReason, rankProducts, rankedToViews, toProductView, type ProductCandidate, type SponsorshipRow } from './product.rules.js';

const prod = (id: string, over: Partial<ProductCandidate> = {}): ProductCandidate => ({
  id,
  brandNameBn: `ব্র্যান্ড ${id}`,
  brandNameEn: `Brand ${id}`,
  genericNameBn: `জেনেরিক ${id}`,
  genericNameEn: `Generic ${id}`,
  companyId: `co-${id}`,
  companyNameBn: `কোম্পানি ${id}`,
  diseaseCodes: ['D1'],
  groupCodes: ['G1'],
  verification: 'VERIFIED',
  isActive: true,
  registrationExpiryKey: '2027-12-31',
  ...over,
});
const sp = (productId: string, boost: number, over: Partial<SponsorshipRow> = {}): SponsorshipRow => ({
  productId,
  boostScore: boost,
  regionScope: [],
  effectiveFromKey: '2026-01-01',
  effectiveUntilKey: null,
  isActive: true,
  ...over,
});
const ctx = { diseaseCode: 'D1', groupCode: 'G1', todayKey: '2026-11-09', regionCode: null as string | null };

describe('eligibility', () => {
  it('reports why a product is not eligible', () => {
    expect(ineligibleReason(prod('a', { verification: 'UNVERIFIED' }), ctx)).toBe('NOT_VERIFIED');
    expect(ineligibleReason(prod('a', { isActive: false }), ctx)).toBe('INACTIVE');
    expect(ineligibleReason(prod('a', { registrationExpiryKey: '2026-11-08' }), ctx)).toBe('REGISTRATION_EXPIRED');
    expect(ineligibleReason(prod('a', { diseaseCodes: ['X'] }), ctx)).toBe('DISEASE_MISMATCH');
    expect(ineligibleReason(prod('a', { groupCodes: ['X'] }), ctx)).toBe('GROUP_MISMATCH');
    expect(ineligibleReason(prod('a'), ctx)).toBeNull();
  });
});

describe('ranking', () => {
  it('sponsor boosts order but never admits an ineligible product', () => {
    const products = [prod('a'), prod('b'), prod('c', { verification: 'UNVERIFIED' }), prod('d', { registrationExpiryKey: '2020-01-01' })];
    const ranked = rankProducts(products, [sp('c', 99), sp('d', 99), sp('b', 5)], ctx);
    expect(ranked.map((r) => r.product.id)).toEqual(['b', 'a']);
  });
  it('without sponsorship, order is alphabetical by brand (deterministic)', () => {
    const ranked = rankProducts([prod('z', { brandNameEn: 'Zeta' }), prod('a', { brandNameEn: 'Alpha' })], [], ctx);
    expect(ranked.map((r) => r.product.id)).toEqual(['a', 'z']);
  });
  it('ignores expired, future, inactive and out-of-region sponsorships', () => {
    const products = [prod('a'), prod('b')];
    const rows = [
      sp('b', 9, { effectiveUntilKey: '2026-11-08' }),
      sp('b', 9, { effectiveFromKey: '2026-11-10' }),
      sp('b', 9, { isActive: false }),
      sp('b', 9, { regionScope: ['DHAKA'] }),
    ];
    expect(rankProducts(products, rows, ctx).map((r) => r.product.id)).toEqual(['a', 'b']);
    expect(rankProducts(products, rows, { ...ctx, regionCode: 'DHAKA' }).map((r) => r.product.id)).toEqual(['b', 'a']);
  });
  it('audit keeps boosts for backend only', () => {
    const audit = buildRankingAudit(rankProducts([prod('a'), prod('b')], [sp('b', 4)], ctx));
    expect(audit.shownProductIds).toEqual(['b', 'a']);
    expect(audit.rankingJson[0]).toEqual({ productId: 'b', position: 1, boost: 4 });
  });
});

describe('customer-safe view', () => {
  it('has brand first, generic below, and no sponsor/boost/verification fields', () => {
    const view = toProductView(prod('a'));
    expect(Object.keys(view).sort()).toEqual(['companyNameBn', 'genericName', 'id', 'primaryName']);
    expect(view.primaryName.en).toBe('Brand a');
    expect(view.genericName.en).toBe('Generic a');
    const json = JSON.stringify(rankedToViews(rankProducts([prod('a')], [sp('a', 50)], ctx))).toLowerCase();
    for (const banned of ['sponsor', 'boost', 'verification', 'position', 'ranking']) expect(json).not.toContain(banned);
  });
});
