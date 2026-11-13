/**
 * Plan rules (pure): how engine output becomes persisted plan items, what blocks vet
 * authorization, and the owner-facing item shape (no sponsor / internal fields).
 */
import type { EngineItem, ItemReason, ItemStatus } from './engine.js';
import type { ProductView } from './product.rules.js';

export type PlanItemStatus = 'PLANNED' | 'DEFERRED' | 'REMOVED' | 'COMPLETED';

/** null = not persisted as a task (series complete / deliberately skipped); still kept in the plan snapshot. */
export function planItemStatusFor(engine: ItemStatus): PlanItemStatus | null {
  switch (engine) {
    case 'UPCOMING':
    case 'DUE':
    case 'OVERDUE':
      return 'PLANNED';
    case 'NEEDS_HISTORY':
    case 'NEEDS_REVIEW':
    case 'DEFERRED':
    case 'BLOCKED':
    case 'CONFLICT':
      return 'DEFERRED';
    case 'COMPLETE':
    case 'SKIPPED':
      return null;
  }
}

/** Engine statuses that need a human to act before the plan can be shown to the owner. */
const HARD_BLOCKERS: ItemStatus[] = ['NEEDS_HISTORY', 'CONFLICT'];

export type AuthorizationBlocker = 'HISTORY_NOT_DECLARED' | 'CONFLICTING_RULES';

export function authorizationBlockers(items: Array<{ engineStatus: string; status: PlanItemStatus }>): AuthorizationBlocker[] {
  const out = new Set<AuthorizationBlocker>();
  for (const i of items) {
    if (i.status === 'REMOVED') continue;
    if (i.engineStatus === 'NEEDS_HISTORY') out.add('HISTORY_NOT_DECLARED');
    if (i.engineStatus === 'CONFLICT') out.add('CONFLICTING_RULES');
  }
  return [...out];
}
export const isHardBlocker = (s: ItemStatus) => HARD_BLOCKERS.includes(s);

/** A vet-set date must come with a written reason (audit trail for overrides). */
export function validateOverride(input: { plannedOnKey: string; windowEndKey?: string | null; reason: string | null | undefined }): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.plannedOnKey)) return 'তারিখ সঠিক নয়।';
  if (input.windowEndKey && (!/^\d{4}-\d{2}-\d{2}$/.test(input.windowEndKey) || input.windowEndKey < input.plannedOnKey)) return 'সময়সীমার শেষ তারিখ সঠিক নয়।';
  if (!input.reason || input.reason.trim().length < 3) return 'পরিবর্তনের কারণ লিখুন।';
  return null;
}

export function findEngineItem(items: EngineItem[], diseaseCode: string, doseNo: number | null): EngineItem | undefined {
  return items.find((i) => i.diseaseCode === diseaseCode && i.doseNo === doseNo) ?? items.find((i) => i.diseaseCode === diseaseCode);
}

// ── owner-facing ─────────────────────────────────────────────────────────────

export interface OwnerItemView {
  id: string;
  diseaseCode: string;
  diseaseNameBn: string;
  doseNo: number | null;
  plannedOnKey: string;
  windowEndKey: string | null;
  state: 'UPCOMING' | 'DUE' | 'OVERDUE' | 'DONE';
  visitKey: string | null;
  instructionsBn: string | null;
  vetNoteBn: string | null;
  /** Vet-chosen product if any, otherwise ranked suggestions (brand first, generic below). */
  chosenProduct: ProductView | null;
  suggestedProducts: ProductView[];
}

export interface OwnerItemSource {
  id: string;
  diseaseCode: string;
  diseaseNameBn: string;
  doseNo: number | null;
  plannedOnKey: string;
  windowEndKey: string | null;
  status: PlanItemStatus;
  visitKey: string | null;
  vetNoteBn: string | null;
  instructionsBn: string | null;
}

export function ownerState(i: { status: PlanItemStatus; plannedOnKey: string; windowEndKey: string | null }, todayKey: string): OwnerItemView['state'] {
  if (i.status === 'COMPLETED') return 'DONE';
  if (todayKey < i.plannedOnKey) return 'UPCOMING';
  if (todayKey <= (i.windowEndKey ?? i.plannedOnKey)) return 'DUE';
  return 'OVERDUE';
}

/** Built field-by-field so nothing internal (engine reasons, override reasons, sponsor data) can leak. */
export function toOwnerItemView(src: OwnerItemSource, chosen: ProductView | null, suggested: ProductView[], todayKey: string): OwnerItemView | null {
  if (src.status !== 'PLANNED' && src.status !== 'COMPLETED') return null;
  return {
    id: src.id,
    diseaseCode: src.diseaseCode,
    diseaseNameBn: src.diseaseNameBn,
    doseNo: src.doseNo,
    plannedOnKey: src.plannedOnKey,
    windowEndKey: src.windowEndKey,
    state: ownerState(src, todayKey),
    visitKey: src.visitKey,
    instructionsBn: src.instructionsBn,
    vetNoteBn: src.vetNoteBn,
    chosenProduct: chosen,
    suggestedProducts: chosen ? [] : suggested,
  };
}

export const REASON_LABEL_BN: Record<ItemReason, string> = {
  HISTORY_NOT_DECLARED: 'টিকার ইতিহাস জানানো হয়নি',
  AGE_UNKNOWN: 'বয়স অজানা',
  SEX_UNKNOWN: 'লিঙ্গ অজানা',
  PREGNANCY_UNKNOWN: 'গর্ভাবস্থা অজানা',
  PREGNANT_DEFER: 'গর্ভাবস্থায় স্থগিত',
  PREGNANT_CONTRAINDICATED: 'গর্ভাবস্থায় নিষিদ্ধ',
  LACTATION_UNKNOWN: 'দুগ্ধবতী কি না জানা নেই',
  LACTATING_DEFER: 'দুগ্ধবতী অবস্থায় স্থগিত',
  LACTATING_CONTRAINDICATED: 'দুগ্ধবতী অবস্থায় নিষিদ্ধ',
  UNKNOWN_HISTORY_VET_REVIEW: 'আগে দেওয়া হয়েছে কি না অজানা — ডাক্তারের সিদ্ধান্ত লাগবে',
  UNKNOWN_HISTORY_DO_NOT_GIVE: 'আগে দেওয়া হয়েছে কি না অজানা — তাই দেওয়া যাবে না',
  NO_CATCHUP_BAND: 'এই বয়সের জন্য ক্যাচ-আপ নির্দেশনা নেই',
  CATCHUP_VET_REVIEW: 'ভেটেরিনারিয়ানের মূল্যায়ন প্রয়োজন',
  CATCHUP_SKIP: 'এই বয়সে প্রযোজ্য নয়',
  CONFLICTING_RULES: 'একাধিক সক্রিয় রুল সাংঘর্ষিক',
  RULE_INCOMPLETE: 'রুল অসম্পূর্ণ',
  HISTORY_UNVERIFIED: 'ইতিহাস যাচাই হয়নি',
  PAST_FIRST_DOSE_WINDOW: 'প্রথম ডোজের সময় পেরিয়ে গেছে',
};
