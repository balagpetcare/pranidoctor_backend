/**
 * Vaccine product eligibility, backend-only sponsor ranking, and customer-safe views (pure).
 *
 * Invariants (test enforced):
 *  - Only clinically eligible products (VERIFIED, active, registration not expired, matches
 *    disease + group) are ever considered. A sponsor can NEVER make an ineligible product appear.
 *  - Sponsorship only changes ORDER among eligible products.
 *  - Customer/vet views contain brand first and generic below, and no sponsor fields at all.
 */
import type { DateKey } from './flock-age.rules.js';

export interface ProductCandidate {
  id: string;
  brandNameBn: string;
  brandNameEn: string;
  genericNameBn: string;
  genericNameEn: string;
  companyId: string | null;
  companyNameBn: string | null;
  diseaseCodes: string[];
  groupCodes: string[];
  verification: 'UNVERIFIED' | 'VERIFIED' | 'WITHDRAWN';
  isActive: boolean;
  registrationExpiryKey: DateKey | null;
}

export interface SponsorshipRow {
  productId: string;
  boostScore: number;
  regionScope: string[];
  effectiveFromKey: DateKey;
  effectiveUntilKey: DateKey | null;
  isActive: boolean;
}

export interface RankContext {
  diseaseCode: string;
  groupCode: string;
  todayKey: DateKey;
  /** Subject's region code, if known; sponsorships with a region scope only apply inside it. */
  regionCode: string | null;
}

export type IneligibleReason = 'NOT_VERIFIED' | 'INACTIVE' | 'REGISTRATION_EXPIRED' | 'DISEASE_MISMATCH' | 'GROUP_MISMATCH';

export function ineligibleReason(p: ProductCandidate, ctx: RankContext): IneligibleReason | null {
  if (p.verification !== 'VERIFIED') return 'NOT_VERIFIED';
  if (!p.isActive) return 'INACTIVE';
  if (p.registrationExpiryKey && p.registrationExpiryKey < ctx.todayKey) return 'REGISTRATION_EXPIRED';
  if (!p.diseaseCodes.includes(ctx.diseaseCode)) return 'DISEASE_MISMATCH';
  if (!p.groupCodes.includes(ctx.groupCode)) return 'GROUP_MISMATCH';
  return null;
}

function activeBoost(rows: SponsorshipRow[], productId: string, ctx: RankContext): number {
  let best = 0;
  for (const s of rows) {
    if (s.productId !== productId || !s.isActive) continue;
    if (ctx.todayKey < s.effectiveFromKey) continue;
    if (s.effectiveUntilKey && ctx.todayKey > s.effectiveUntilKey) continue;
    if (s.regionScope.length > 0 && (!ctx.regionCode || !s.regionScope.includes(ctx.regionCode))) continue;
    if (Number.isFinite(s.boostScore) && s.boostScore > best) best = s.boostScore;
  }
  return best;
}

/** INTERNAL (backend only). Includes the boost so it can be audited; never serialize to clients. */
export interface RankedProduct {
  product: ProductCandidate;
  boost: number;
  position: number;
}

export function rankProducts(products: ProductCandidate[], sponsorships: SponsorshipRow[], ctx: RankContext): RankedProduct[] {
  const eligible = products.filter((p) => ineligibleReason(p, ctx) === null);
  const scored = eligible.map((product) => ({ product, boost: activeBoost(sponsorships, product.id, ctx) }));
  scored.sort((a, b) => {
    if (b.boost !== a.boost) return b.boost - a.boost;
    const byBrand = a.product.brandNameEn.localeCompare(b.product.brandNameEn);
    return byBrand !== 0 ? byBrand : a.product.id.localeCompare(b.product.id);
  });
  return scored.map((s, i) => ({ ...s, position: i + 1 }));
}

/** Audit payload for VaccineProductSuggestionLog (backend only). */
export function buildRankingAudit(ranked: RankedProduct[]): { shownProductIds: string[]; rankingJson: Array<{ productId: string; position: number; boost: number }> } {
  return {
    shownProductIds: ranked.map((r) => r.product.id),
    rankingJson: ranked.map((r) => ({ productId: r.product.id, position: r.position, boost: r.boost })),
  };
}

// ── customer / vet facing view ───────────────────────────────────────────────

export interface ProductView {
  id: string;
  /** Shown first. */
  primaryName: { bn: string; en: string };
  /** Shown below the brand. */
  genericName: { bn: string; en: string };
  companyNameBn: string | null;
}

/** The ONLY shape that may leave the backend for a product. Built field-by-field on purpose. */
export function toProductView(p: ProductCandidate): ProductView {
  return {
    id: p.id,
    primaryName: { bn: p.brandNameBn, en: p.brandNameEn },
    genericName: { bn: p.genericNameBn, en: p.genericNameEn },
    companyNameBn: p.companyNameBn,
  };
}

export function rankedToViews(ranked: RankedProduct[]): ProductView[] {
  return ranked.map((r) => toProductView(r.product));
}
