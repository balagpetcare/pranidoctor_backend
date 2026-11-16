/** Pure workflow rules for the feed engine (no DB). */
export type RequirementSetStatus = 'DRAFT' | 'IN_REVIEW' | 'ACTIVE' | 'SUPERSEDED' | 'WITHDRAWN';

const NEXT: Record<RequirementSetStatus, RequirementSetStatus[]> = {
  DRAFT: ['IN_REVIEW', 'WITHDRAWN'],
  IN_REVIEW: ['DRAFT', 'ACTIVE', 'WITHDRAWN'],
  ACTIVE: ['SUPERSEDED'],
  SUPERSEDED: [],
  WITHDRAWN: [],
};

export function canMoveSet(from: RequirementSetStatus, to: RequirementSetStatus): boolean {
  return NEXT[from].includes(to);
}

/** A price proposal must be sane before it is queued for the admin. */
export function checkPriceProposal(price: number, current: number | null): string | null {
  if (!Number.isFinite(price) || price <= 0) return 'দাম অবশ্যই ধনাত্মক সংখ্যা হতে হবে।';
  if (price > 100_000) return 'দাম অস্বাভাবিক বেশি।';
  if (current !== null && current > 0 && (price > current * 5 || price < current / 5)) {
    return 'প্রস্তাবিত দাম বর্তমান দামের ৫ গুণের বেশি বা ৫ ভাগের কম — অনুগ্রহ করে যাচাই করুন।';
  }
  return null;
}

/** Region-specific rows win over the nationwide ('') row for the same ingredient. */
export function pickRegionalPrices<T extends { ingredientCode: string; regionKey: string }>(rows: T[], regionKey: string): T[] {
  const best = new Map<string, T>();
  for (const r of rows) {
    if (r.regionKey !== '' && r.regionKey !== regionKey) continue;
    const cur = best.get(r.ingredientCode);
    if (!cur || (cur.regionKey === '' && r.regionKey !== '')) best.set(r.ingredientCode, r);
  }
  return [...best.values()];
}

/**
 * An ingredient is offered by the engine only when its composition is not marked `EVIDENCE:UNVERIFIED`
 * in `sourceAttributionsJson` (set by scripts/knowledge/feed/bd-feed-verified-composition.ts).
 */
export function isEngineUsableIngredient(sourceAttributionsJson: unknown): boolean {
  if (!Array.isArray(sourceAttributionsJson)) return true;
  return !sourceAttributionsJson.some((s) => s === 'EVIDENCE:UNVERIFIED');
}
