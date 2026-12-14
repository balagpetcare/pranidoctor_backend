/**
 * Deworming plan rules (pure): how deworming-engine output becomes persisted plan items, what blocks
 * vet authorization, and the owner-facing item shape (no internal reasons, no sponsor data).
 * The plan/override helpers are shared with the vaccination plan layer (same statuses, same audit rule).
 */
import { addDays, type DateKey } from '../vaccination/flock-age.rules.js';
import { validateOverride, type PlanItemStatus } from '../vaccination/plan.rules.js';

import type { DewormEngineItem, DewormItemReason, DewormItemStatus } from './deworming.engine.js';

export { validateOverride };
export type { PlanItemStatus };

/**
 * null = not persisted as a task (series complete / no routine calendar); it stays in the plan snapshot.
 * NEEDS_WEIGHT is still a real, due treatment — it is shown (and reminded) with a "weigh first" hint.
 */
export function dewormPlanItemStatusFor(engine: DewormItemStatus): PlanItemStatus | null {
  switch (engine) {
    case 'UPCOMING':
    case 'DUE':
    case 'OVERDUE':
    case 'NEEDS_WEIGHT':
      return 'PLANNED';
    case 'NEEDS_HISTORY':
    case 'NEEDS_REVIEW':
    case 'DEFERRED':
    case 'BLOCKED':
    case 'CONFLICT':
      return 'DEFERRED';
    case 'COMPLETE':
    case 'NOT_ROUTINE':
      return null;
  }
}

export type DewormAuthorizationBlocker = 'HISTORY_NOT_DECLARED' | 'CONFLICTING_RULES';

export function dewormAuthorizationBlockers(items: Array<{ engineStatus: string; status: PlanItemStatus }>): DewormAuthorizationBlocker[] {
  const out = new Set<DewormAuthorizationBlocker>();
  for (const i of items) {
    if (i.status === 'REMOVED') continue;
    if (i.engineStatus === 'NEEDS_HISTORY') out.add('HISTORY_NOT_DECLARED');
    if (i.engineStatus === 'CONFLICT') out.add('CONFLICTING_RULES');
  }
  return [...out];
}

export const DEWORM_BLOCKER_LABEL_BN: Record<DewormAuthorizationBlocker, string> = {
  HISTORY_NOT_DECLARED: 'কৃমিনাশকের ইতিহাস জানানো হয়নি',
  CONFLICTING_RULES: 'রুলে সংঘাত আছে',
};

export function findDewormEngineItem(items: DewormEngineItem[], ruleVersionId: string | null, targetCode: string, treatmentNo: number | null): DewormEngineItem | undefined {
  return (
    items.find((i) => i.ruleVersionId === ruleVersionId && i.treatmentNo === treatmentNo) ??
    items.find((i) => i.ruleVersionId === ruleVersionId) ??
    items.find((i) => i.targetCode === targetCode && i.treatmentNo === treatmentNo)
  );
}

export const DEWORM_REASON_LABEL_BN: Record<DewormItemReason, string> = {
  HISTORY_NOT_DECLARED: 'কৃমিনাশকের ইতিহাস জানানো হয়নি',
  AGE_UNKNOWN: 'বয়স অজানা',
  SEX_UNKNOWN: 'লিঙ্গ অজানা',
  PREGNANCY_UNKNOWN: 'গর্ভাবস্থা অজানা',
  PREGNANT_VET_REVIEW: 'গর্ভাবস্থায় ডাক্তারের মূল্যায়ন লাগবে',
  PREGNANT_DEFER: 'গর্ভাবস্থায় স্থগিত',
  PREGNANT_CONTRAINDICATED: 'গর্ভাবস্থায় নিষিদ্ধ',
  CHECK_PRODUCT_PREGNANCY: 'ওষুধের লেবেলে গর্ভাবস্থার নির্দেশ দেখে নিন',
  LACTATION_UNKNOWN: 'দুগ্ধবতী কি না জানা নেই',
  LACTATING_VET_REVIEW: 'দুগ্ধবতী অবস্থায় ডাক্তারের মূল্যায়ন লাগবে',
  LACTATING_DEFER: 'দুগ্ধবতী অবস্থায় স্থগিত',
  LACTATING_CONTRAINDICATED: 'দুগ্ধবতী অবস্থায় নিষিদ্ধ',
  CHECK_PRODUCT_MILK_WITHDRAWAL: 'দুধ বিক্রির আগে ওষুধের লেবেলের অপেক্ষার সময় দেখে নিন',
  UNKNOWN_HISTORY_VET_REVIEW: 'আগে দেওয়া হয়েছে কি না অজানা — ডাক্তারের সিদ্ধান্ত লাগবে',
  PAST_FIRST_DOSE_WINDOW: 'প্রথম কৃমিনাশকের নির্ধারিত সময় পেরিয়ে গেছে',
  NO_BAND_FOR_AGE: 'এই বয়সের জন্য রুলে ব্যান্ড নেই',
  WEIGHT_MISSING: 'ওজন জানা নেই — আগে ওজন নিন',
  WEIGHT_STALE: 'ওজন পুরোনো — আবার ওজন নিন',
  CONFLICTING_RULES: 'একাধিক সক্রিয় রুল সাংঘর্ষিক',
  RULE_INCOMPLETE: 'রুল অসম্পূর্ণ',
  ON_INDICATION_ONLY: 'নিয়মিত সূচি নেই — লক্ষণ/পরীক্ষা দেখে ডাক্তারের সিদ্ধান্ত',
  HISTORY_UNVERIFIED: 'ইতিহাস যাচাই হয়নি',
  PREGNANCY_NO_DEWORM_WINDOW: 'গর্ভের প্রথম ৪৫ দিন ও প্রসবের আগের ৪৫ দিনে কৃমিনাশক দেওয়া যায় না',
  PREGNANCY_DATE_UNKNOWN: 'গর্ভের কত মাস চলছে জানা নেই — মাস জানান',
  NEW_ANIMAL_WAIT: 'নতুন নিবন্ধিত প্রাণী — অন্তত ৩ দিন পর কৃমিনাশক',
};

// ── owner-facing ─────────────────────────────────────────────────────────────

export interface OwnerDewormItemView {
  id: string;
  targetCode: string;
  targetNameBn: string;
  treatmentNo: number | null;
  plannedOnKey: string;
  windowEndKey: string | null;
  state: 'UPCOMING' | 'DUE' | 'OVERDUE' | 'DONE';
  instructionsBn: string | null;
  vetNoteBn: string | null;
  /** Dose depends on weight and no fresh weight is on file — the app asks the owner to weigh the animal. */
  needsWeight: boolean;
  /** Label-check reminders only (pregnancy / milk withdrawal). No other engine reasons reach the owner. */
  labelChecksBn: string[];
}

export interface OwnerDewormItemSource {
  id: string;
  targetCode: string;
  targetNameBn: string;
  treatmentNo: number | null;
  plannedOnKey: string;
  windowEndKey: string | null;
  status: PlanItemStatus;
  vetNoteBn: string | null;
  instructionsBn: string | null;
  engineReasons: DewormItemReason[];
}

/** A system-made plan starts today and allows this many days before it counts as late. */
export const FIRST_START_GRACE_DAYS = 3;

/**
 * The system's own (not vet-authorized) schedule is a guideline made today: it never starts in the past.
 * An animal first set up today is not "late" because the age-based date was long ago; the first dose is due
 * from today, with a short grace window, and only after that does it count as late.
 */
export function startNotInPast(i: { plannedOnKey: DateKey; windowEndKey: DateKey | null }, today: DateKey, graceDays: number = FIRST_START_GRACE_DAYS): { plannedOnKey: DateKey; windowEndKey: DateKey | null } {
  if (i.plannedOnKey >= today) return { plannedOnKey: i.plannedOnKey, windowEndKey: i.windowEndKey };
  const end = addDays(today, graceDays) ?? today;
  return { plannedOnKey: today, windowEndKey: i.windowEndKey !== null && i.windowEndKey >= end ? i.windowEndKey : end };
}

export function dewormOwnerState(i: { status: PlanItemStatus; plannedOnKey: string; windowEndKey: string | null }, todayKey: string): OwnerDewormItemView['state'] {
  if (i.status === 'COMPLETED') return 'DONE';
  if (todayKey < i.plannedOnKey) return 'UPCOMING';
  if (todayKey <= (i.windowEndKey ?? i.plannedOnKey)) return 'DUE';
  return 'OVERDUE';
}

const LABEL_CHECKS: DewormItemReason[] = ['CHECK_PRODUCT_PREGNANCY', 'CHECK_PRODUCT_MILK_WITHDRAWAL'];

/** Built field-by-field so nothing internal can leak to the owner. */
export function toOwnerDewormItemView(src: OwnerDewormItemSource, todayKey: string): OwnerDewormItemView | null {
  if (src.status !== 'PLANNED' && src.status !== 'COMPLETED') return null;
  const done = src.status === 'COMPLETED';
  return {
    id: src.id,
    targetCode: src.targetCode,
    targetNameBn: src.targetNameBn,
    treatmentNo: src.treatmentNo,
    plannedOnKey: src.plannedOnKey,
    windowEndKey: src.windowEndKey,
    state: dewormOwnerState(src, todayKey),
    instructionsBn: src.instructionsBn,
    vetNoteBn: src.vetNoteBn,
    needsWeight: !done && (src.engineReasons.includes('WEIGHT_MISSING') || src.engineReasons.includes('WEIGHT_STALE')),
    labelChecksBn: LABEL_CHECKS.filter((r) => src.engineReasons.includes(r)).map((r) => DEWORM_REASON_LABEL_BN[r]),
  };
}

// ── weight selection ─────────────────────────────────────────────────────────

export interface WeightCandidate {
  kg: number;
  measuredOnKey: string;
}

/** Newest valid weight wins; zero/negative/NaN weights and impossible dates are ignored (never guessed). */
export function pickLatestWeight(candidates: Array<WeightCandidate | null | undefined>): WeightCandidate | null {
  let best: WeightCandidate | null = null;
  for (const c of candidates) {
    if (!c || !Number.isFinite(c.kg) || c.kg <= 0 || !/^\d{4}-\d{2}-\d{2}$/.test(c.measuredOnKey)) continue;
    if (!best || c.measuredOnKey > best.measuredOnKey) best = c;
  }
  return best;
}
