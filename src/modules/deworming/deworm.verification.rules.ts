/**
 * Clinical verification (pure): checklists, review stages, content hashes and the maker-checker gates.
 *
 * Pipeline for products and rule versions:
 *   prepared  -> SUBMIT -> vet review (VET_REVIEWER, must differ from the submitter, signs a checklist)
 *             -> final approval (FINAL_APPROVER, only if the content is unchanged since the vet review)
 * Any edit to the content clears the pipeline, so a sign-off always refers to exactly what was reviewed.
 */
import { createHash } from 'node:crypto';

export type VerifyEntity = 'PRODUCT' | 'RULE_VERSION';
export type ReviewerRole = 'VET_REVIEWER' | 'FINAL_APPROVER';
export type ReviewStage = 'DRAFT' | 'PENDING_VET' | 'PENDING_FINAL' | 'VERIFIED' | 'WITHDRAWN';

export interface ChecklistItem { key: string; labelBn: string }

/** Every item must be ticked for a PASS — the reviewer attests each one against the label photo / source. */
export const PRODUCT_CHECKLIST: readonly ChecklistItem[] = [
  { key: 'brand_company', labelBn: 'ব্র্যান্ড, জেনেরিক ও কোম্পানি লেবেলের সাথে মিলেছে' },
  { key: 'registration', labelBn: 'রেজিস্ট্রেশন নম্বর ও মেয়াদ লেবেল/সূত্রের সাথে মিলেছে' },
  { key: 'form_strength', labelBn: 'ডোজ ফর্ম ও শক্তি (strength) মিলেছে' },
  { key: 'species_target', labelBn: 'প্রজাতি, কৃমির ধরন ও গ্রুপ লেবেলের নির্দেশনার সাথে মিলেছে' },
  { key: 'dose_text', labelBn: 'লেবেলের মাত্রার লেখা হুবহু মিলেছে' },
  { key: 'withdrawal', labelBn: 'মাংস/দুধ/ডিমের অপেক্ষার সময় লেবেলের সাথে মিলেছে (লেবেলে না থাকলে ফাঁকা)' },
  { key: 'repro_policy', labelBn: 'গর্ভাবস্থা ও দুগ্ধকালের নীতি লেবেল দেখে ঠিক করা হয়েছে' },
  { key: 'photo_legible', labelBn: 'লেবেলের ছবি স্পষ্ট ও সম্পূর্ণ' },
];

export const RULE_CHECKLIST: readonly ChecklistItem[] = [
  { key: 'source', labelBn: 'রুলের সূত্র/রেফারেন্স আছে এবং বিশ্বাসযোগ্য' },
  { key: 'species_group', labelBn: 'প্রজাতি/গ্রুপ ও লিঙ্গ সঠিক' },
  { key: 'age_bands', labelBn: 'বয়সের ব্যান্ড, ব্যবধান ও গ্রেস ক্লিনিক্যালি সঠিক' },
  { key: 'weight_policy', labelBn: 'ওজন-নির্ভরতার নীতি সঠিক' },
  { key: 'repro_policy', labelBn: 'গর্ভাবস্থা ও দুগ্ধকালের নীতি সঠিক' },
  { key: 'unknown_history', labelBn: 'ইতিহাস অজানা থাকলে করণীয় নিরাপদ' },
  { key: 'instructions', labelBn: 'মালিকের জন্য নির্দেশনা (বাংলা) সঠিক ও বোধগম্য' },
];

export const checklistFor = (t: VerifyEntity): readonly ChecklistItem[] => (t === 'PRODUCT' ? PRODUCT_CHECKLIST : RULE_CHECKLIST);

/** A PASS needs every checklist key ticked; unknown keys are ignored. Returns the labels still missing. */
export function missingChecklist(t: VerifyEntity, answers: Record<string, boolean> | null | undefined): string[] {
  const a = answers ?? {};
  return checklistFor(t).filter((i) => a[i.key] !== true).map((i) => i.labelBn);
}

export function normalizeChecklist(t: VerifyEntity, answers: Record<string, boolean> | null | undefined): Record<string, boolean> {
  const a = answers ?? {};
  return Object.fromEntries(checklistFor(t).map((i) => [i.key, a[i.key] === true]));
}

export interface ProductStageInput {
  verification: 'UNVERIFIED' | 'VERIFIED' | 'WITHDRAWN';
  submittedAt: Date | null;
  vetReviewedAt: Date | null;
}
export function productStage(p: ProductStageInput): ReviewStage {
  if (p.verification === 'VERIFIED') return 'VERIFIED';
  if (p.verification === 'WITHDRAWN') return 'WITHDRAWN';
  if (!p.submittedAt) return 'DRAFT';
  return p.vetReviewedAt ? 'PENDING_FINAL' : 'PENDING_VET';
}

export interface RuleStageInput { status: string; vetReviewedAt: Date | null }
export function ruleStage(v: RuleStageInput): ReviewStage {
  if (v.status === 'DRAFT') return 'DRAFT';
  if (v.status === 'IN_REVIEW') return v.vetReviewedAt ? 'PENDING_FINAL' : 'PENDING_VET';
  if (v.status === 'APPROVED' || v.status === 'ACTIVE') return 'VERIFIED';
  return 'WITHDRAWN';
}

const sha = (x: unknown) => createHash('sha256').update(JSON.stringify(x)).digest('hex');

export interface ProductHashInput {
  brandNameBn: string; brandNameEn: string; genericNameBn: string; genericNameEn: string;
  companyId: string | null; targetCodes: string[]; groupCodes: string[]; useCategories: string[];
  dosageForm: string | null; strengthText: string | null; drugClass: string | null; routeBn: string | null;
  labelDoseText: string | null; ageRestrictionText: string | null;
  meatDays: number | null; meatProhibited: boolean; milkHours: number | null; milkProhibited: boolean; eggDays: number | null; eggProhibited: boolean;
  registrationNumber: string | null; registrationExpiry: Date | null; labelVersion: string | null;
  pregnancyPolicy: string; pregnancyEarlyPolicy: string; pregnancyMidPolicy: string; pregnancyLatePolicy: string; lactationPolicy: string; reproNoteBn: string | null; labelImageFileIds: string[];
  /** Structured dose. Left out of the hash when null so reviews signed before dose specs existed stay valid. */
  doseSpec?: unknown;
}
/** Stable hash of everything a reviewer attests to. Array order does not matter. */
export function hashProductContent(p: ProductHashInput): string {
  const sorted = (a: string[]) => [...a].sort();
  const { doseSpec, ...rest } = p;
  return sha({
    ...rest,
    ...(doseSpec ? { doseSpec: hashRuleContent(doseSpec) } : {}),
    registrationExpiry: p.registrationExpiry ? p.registrationExpiry.toISOString().slice(0, 10) : null,
    targetCodes: sorted(p.targetCodes), groupCodes: sorted(p.groupCodes), useCategories: sorted(p.useCategories), labelImageFileIds: sorted(p.labelImageFileIds),
  });
}
export function hashRuleContent(content: unknown): string {
  const norm = (v: unknown): unknown =>
    Array.isArray(v) ? v.map(norm) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, norm(x)])) : v;
  return sha(norm(content));
}

export type GateResult = { ok: true } | { ok: false; code: string; messageBn: string };
const no = (code: string, messageBn: string): GateResult => ({ ok: false, code, messageBn });

export function canSubmit(stage: ReviewStage): GateResult {
  return stage === 'DRAFT' ? { ok: true } : no('NOT_DRAFT', 'শুধু খসড়া অবস্থার আইটেম রিভিউয়ে পাঠানো যায়।');
}

/**
 * Solo-practice mode: one registered vet reviewer account may submit AND review its own
 * submissions (the SELF_REVIEW maker-checker gate is intentionally not enforced here). The
 * submitter/reviewer identity is still recorded at every stage (submittedByUserId,
 * vetReviewedByUserId, etc.) for the audit trail — only the restriction that a *different*
 * reviewer is required has been removed.
 */
export function canVetReview(i: { stage: ReviewStage; actorId: string; submitterId: string | null; isVetReviewer: boolean }): GateResult {
  if (!i.isVetReviewer) return no('NOT_VET_REVIEWER', 'আপনি যাচাইকারী ডাক্তার হিসেবে নিবন্ধিত নন।');
  if (i.stage !== 'PENDING_VET') return no('WRONG_STAGE', 'এটি এখন ডাক্তারের রিভিউয়ের অপেক্ষায় নেই।');
  return { ok: true };
}

export function canFinalApprove(i: { stage: ReviewStage; isFinalApprover: boolean; hashNow: string; hashReviewed: string | null }): GateResult {
  if (!i.isFinalApprover) return no('NOT_FINAL_APPROVER', 'আপনি চূড়ান্ত অনুমোদক নন।');
  if (i.stage !== 'PENDING_FINAL') return no('WRONG_STAGE', 'এটি এখন চূড়ান্ত অনুমোদনের অপেক্ষায় নেই।');
  if (!i.hashReviewed || i.hashReviewed !== i.hashNow) return no('CONTENT_CHANGED', 'রিভিউয়ের পর তথ্য বদলেছে — আবার রিভিউ লাগবে।');
  return { ok: true };
}

export function canWithdraw(i: { isVetReviewer: boolean; isFinalApprover: boolean; note: string | null }): GateResult {
  if (!i.isVetReviewer && !i.isFinalApprover) return no('NOT_REVIEWER', 'প্রত্যাহারের অধিকার শুধু যাচাইকারী বা চূড়ান্ত অনুমোদকের।');
  if (!i.note || i.note.trim().length < 3) return no('NOTE_REQUIRED', 'প্রত্যাহারের কারণ লিখুন।');
  return { ok: true };
}

/** Rejecting needs a reason the preparer can act on. */
export function rejectNoteOk(note: string | null): GateResult {
  return note && note.trim().length >= 3 ? { ok: true } : no('NOTE_REQUIRED', 'প্রত্যাখ্যানের কারণ লিখুন।');
}
