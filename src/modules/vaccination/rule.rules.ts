/**
 * Vaccine rule content: shape, validation, status workflow and bulk-import parsing (pure, no I/O).
 *
 * This file never contains clinical values. It only enforces that a rule is COMPLETE and
 * INTERNALLY CONSISTENT before it can be approved/activated. The numbers come from the owner's
 * reviewed rule packs (see parseRulePack) and are stored as DRAFT versions.
 */

export type RuleStatus = 'DRAFT' | 'IN_REVIEW' | 'APPROVED' | 'ACTIVE' | 'SUPERSEDED' | 'WITHDRAWN';
export type RuleSex = 'ALL' | 'MALE' | 'FEMALE';
export type PregnancyPolicy = 'NO_RESTRICTION' | 'DEFER' | 'CONTRAINDICATED';
export type LactationPolicy = 'NO_RESTRICTION' | 'DEFER' | 'CONTRAINDICATED';
/** When it is unknown whether this vaccine was given before: use catch-up bands, ask a vet, or do not give. */
export type UnknownHistoryPolicy = 'ALLOW_CATCH_UP' | 'VET_REVIEW' | 'DO_NOT_GIVE';
export type CatchUpAction = 'START_PRIMARY' | 'BOOSTER_ONLY' | 'SKIP' | 'VET_REVIEW';

export interface RuleDose {
  doseNo: number;
  /** Days after the previous dose. Must be null for dose 1. */
  offsetDays: number | null;
  graceDays: number;
}

export interface CatchUpBand {
  minAgeDays: number;
  maxAgeDays: number | null;
  action: CatchUpAction;
  doseNo?: number | null;
  noteBn?: string | null;
}

export interface RuleContent {
  groupCodes: string[];
  sex: RuleSex;
  minAgeDays: number | null;
  maxAgeDays: number | null;
  doses: RuleDose[];
  recurringIntervalDays: number | null;
  recurringGraceDays: number | null;
  pregnancyPolicy: PregnancyPolicy | null;
  lactationPolicy: LactationPolicy | null;
  unknownHistoryPolicy: UnknownHistoryPolicy | null;
  instructionsBn: string | null;
  sourceNote: string | null;
  catchUps: CatchUpBand[];
}

export type RuleIssueCode =
  | 'GROUPS_REQUIRED'
  | 'MIN_AGE_REQUIRED'
  | 'AGE_RANGE_INVALID'
  | 'DOSES_REQUIRED'
  | 'DOSE_SEQUENCE_INVALID'
  | 'DOSE_OFFSET_INVALID'
  | 'GRACE_INVALID'
  | 'RECURRING_INVALID'
  | 'SOURCE_REQUIRED'
  | 'CATCHUP_RANGE_INVALID'
  | 'CATCHUP_OVERLAP'
  | 'CATCHUP_DOSE_INVALID'
  | 'FEMALE_ONLY_NEEDS_PREGNANCY_POLICY'
  | 'MALE_ONLY_LACTATION_INVALID';

export interface RuleIssue {
  code: RuleIssueCode;
  path: string;
  messageBn: string;
}

const isInt = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n);

/** Parse the JSON column defensively. Anything malformed becomes an empty list (and fails validation). */
export function parseDoses(raw: unknown): RuleDose[] {
  if (!Array.isArray(raw)) return [];
  const out: RuleDose[] = [];
  for (const r of raw) {
    if (!r || typeof r !== 'object') continue;
    const o = r as Record<string, unknown>;
    if (!isInt(o.doseNo)) continue;
    out.push({
      doseNo: o.doseNo,
      offsetDays: isInt(o.offsetDays) ? o.offsetDays : null,
      graceDays: isInt(o.graceDays) ? o.graceDays : 0,
    });
  }
  return out;
}

/** Completeness + consistency check. An empty result is required before IN_REVIEW → APPROVED. */
export function validateRuleContent(c: RuleContent): RuleIssue[] {
  const issues: RuleIssue[] = [];
  const add = (code: RuleIssueCode, path: string, messageBn: string) => issues.push({ code, path, messageBn });

  if (c.groupCodes.length === 0) add('GROUPS_REQUIRED', 'groupCodes', 'কমপক্ষে একটি গ্রুপ নির্বাচন করুন');

  if (c.minAgeDays === null) add('MIN_AGE_REQUIRED', 'minAgeDays', 'প্রথম ডোজের সর্বনিম্ন বয়স (দিন) দেওয়া হয়নি');
  else if (!isInt(c.minAgeDays) || c.minAgeDays < 0) add('AGE_RANGE_INVALID', 'minAgeDays', 'সর্বনিম্ন বয়স ০ বা তার বেশি পূর্ণসংখ্যা হতে হবে');
  if (c.maxAgeDays !== null && (!isInt(c.maxAgeDays) || (c.minAgeDays !== null && c.maxAgeDays < c.minAgeDays))) {
    add('AGE_RANGE_INVALID', 'maxAgeDays', 'সর্বোচ্চ বয়স সর্বনিম্ন বয়সের চেয়ে কম হতে পারবে না');
  }

  if (c.doses.length === 0) {
    add('DOSES_REQUIRED', 'doses', 'কমপক্ষে একটি ডোজ দিতে হবে');
  } else {
    c.doses.forEach((d, i) => {
      if (d.doseNo !== i + 1) add('DOSE_SEQUENCE_INVALID', `doses[${i}].doseNo`, 'ডোজ নম্বর ১ থেকে ক্রমানুসারে হতে হবে');
      if (i === 0) {
        if (d.offsetDays !== null) add('DOSE_OFFSET_INVALID', `doses[0].offsetDays`, 'প্রথম ডোজে ব্যবধান থাকবে না');
      } else if (d.offsetDays === null || !isInt(d.offsetDays) || d.offsetDays < 1) {
        add('DOSE_OFFSET_INVALID', `doses[${i}].offsetDays`, 'পরবর্তী ডোজের ব্যবধান কমপক্ষে ১ দিন হতে হবে');
      }
      if (!isInt(d.graceDays) || d.graceDays < 0) add('GRACE_INVALID', `doses[${i}].graceDays`, 'গ্রেস দিন ০ বা তার বেশি হতে হবে');
    });
  }

  const hasInterval = c.recurringIntervalDays !== null;
  if (hasInterval) {
    if (!isInt(c.recurringIntervalDays) || (c.recurringIntervalDays as number) < 1) {
      add('RECURRING_INVALID', 'recurringIntervalDays', 'পুনরাবৃত্তির ব্যবধান কমপক্ষে ১ দিন');
    }
    if (c.recurringGraceDays !== null && (!isInt(c.recurringGraceDays) || c.recurringGraceDays < 0)) {
      add('RECURRING_INVALID', 'recurringGraceDays', 'গ্রেস দিন ০ বা তার বেশি হতে হবে');
    }
  } else if (c.recurringGraceDays !== null) {
    add('RECURRING_INVALID', 'recurringGraceDays', 'ব্যবধান ছাড়া গ্রেস দেওয়া যাবে না');
  }

  if (!c.sourceNote || c.sourceNote.trim().length === 0) add('SOURCE_REQUIRED', 'sourceNote', 'সূত্র/রেফারেন্স নোট আবশ্যক');

  if (c.sex === 'FEMALE' && c.pregnancyPolicy === null) {
    add('FEMALE_ONLY_NEEDS_PREGNANCY_POLICY', 'pregnancyPolicy', 'স্ত্রী-নির্দিষ্ট নিয়মে গর্ভাবস্থা নীতি নির্ধারণ করুন');
  }

  if (c.sex === 'MALE' && c.lactationPolicy !== null && c.lactationPolicy !== 'NO_RESTRICTION') {
    add('MALE_ONLY_LACTATION_INVALID', 'lactationPolicy', 'শুধু পুরুষ প্রাণীর নিয়মে দুগ্ধবতী নীতি প্রযোজ্য নয়');
  }

  const bands = [...c.catchUps].sort((a, b) => a.minAgeDays - b.minAgeDays);
  bands.forEach((b, i) => {
    if (!isInt(b.minAgeDays) || b.minAgeDays < 0 || (b.maxAgeDays !== null && (!isInt(b.maxAgeDays) || b.maxAgeDays < b.minAgeDays))) {
      add('CATCHUP_RANGE_INVALID', `catchUps[${i}]`, 'ক্যাচ-আপ বয়সসীমা সঠিক নয়');
    }
    if (b.action === 'START_PRIMARY' || b.action === 'BOOSTER_ONLY') {
      const n = b.doseNo ?? 1;
      if (!isInt(n) || n < 1 || n > Math.max(c.doses.length, 1)) {
        add('CATCHUP_DOSE_INVALID', `catchUps[${i}].doseNo`, 'ক্যাচ-আপ ডোজ নম্বর রুলের ডোজ তালিকার মধ্যে হতে হবে');
      }
    }
    const prev = bands[i - 1];
    if (prev && (prev.maxAgeDays === null || prev.maxAgeDays >= b.minAgeDays)) {
      add('CATCHUP_OVERLAP', `catchUps[${i}]`, 'ক্যাচ-আপ বয়সসীমা একটি আরেকটির সাথে মিলে গেছে');
    }
  });

  return issues;
}

// ── status workflow ──────────────────────────────────────────────────────────

const TRANSITIONS: Record<RuleStatus, RuleStatus[]> = {
  DRAFT: ['IN_REVIEW', 'WITHDRAWN'],
  IN_REVIEW: ['APPROVED', 'DRAFT', 'WITHDRAWN'],
  APPROVED: ['ACTIVE', 'DRAFT', 'WITHDRAWN'],
  ACTIVE: ['SUPERSEDED', 'WITHDRAWN'],
  SUPERSEDED: [],
  WITHDRAWN: [],
};

export function canTransition(from: RuleStatus, to: RuleStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

/** Content is editable only while nobody has signed it off. */
export function isEditable(status: RuleStatus): boolean {
  return status === 'DRAFT';
}

export interface TransitionContext {
  from: RuleStatus;
  to: RuleStatus;
  content: RuleContent;
  reviewerUserId: string | null;
  actorUserId: string;
}

export type TransitionCheck = { ok: true } | { ok: false; code: string; messageBn: string; issues?: RuleIssue[] };

export function checkTransition(ctx: TransitionContext): TransitionCheck {
  if (!canTransition(ctx.from, ctx.to)) {
    return { ok: false, code: 'TRANSITION_NOT_ALLOWED', messageBn: 'এই স্ট্যাটাস পরিবর্তন অনুমোদিত নয়' };
  }
  if (ctx.to === 'IN_REVIEW' || ctx.to === 'APPROVED' || ctx.to === 'ACTIVE') {
    const issues = validateRuleContent(ctx.content);
    if (issues.length > 0) {
      return { ok: false, code: 'RULE_INCOMPLETE', messageBn: 'রুলটি অসম্পূর্ণ বা অসঙ্গত — আগে ঠিক করুন', issues };
    }
  }
  if (ctx.to === 'APPROVED' && !ctx.actorUserId) {
    return { ok: false, code: 'REVIEWER_REQUIRED', messageBn: 'অনুমোদনকারী ভেটেরিনারিয়ান আবশ্যক' };
  }
  if (ctx.to === 'ACTIVE' && !ctx.reviewerUserId) {
    return { ok: false, code: 'REVIEWER_REQUIRED', messageBn: 'অনুমোদন ছাড়া সক্রিয় করা যাবে না' };
  }
  return { ok: true };
}

// ── effective dating ─────────────────────────────────────────────────────────

/** ACTIVE and inside its effective window on `dateKey` ("YYYY-MM-DD"). */
export function isEffectiveOn(
  v: { status: RuleStatus; effectiveFromKey: string | null; effectiveUntilKey: string | null },
  dateKey: string,
): boolean {
  if (v.status !== 'ACTIVE') return false;
  if (v.effectiveFromKey && dateKey < v.effectiveFromKey) return false;
  if (v.effectiveUntilKey && dateKey > v.effectiveUntilKey) return false;
  return true;
}

// ── bulk import (rule pack) ──────────────────────────────────────────────────

/**
 * Rule-pack file shape (the owner's reviewed schedule data). Import only ever creates DRAFT
 * versions; nothing becomes ACTIVE without the workflow above.
 */
export interface RulePackEntry {
  ruleCode: string;
  diseaseCode: string;
  groupCodes: string[];
  sex?: RuleSex;
  minAgeDays: number | null;
  maxAgeDays?: number | null;
  doses: Array<{ doseNo: number; offsetDays?: number | null; graceDays?: number }>;
  recurringIntervalDays?: number | null;
  recurringGraceDays?: number | null;
  pregnancyPolicy?: PregnancyPolicy | null;
  lactationPolicy?: LactationPolicy | null;
  unknownHistoryPolicy?: UnknownHistoryPolicy | null;
  instructionsBn?: string | null;
  sourceNote?: string | null;
  catchUps?: CatchUpBand[];
}

export interface ParsedRulePackEntry {
  index: number;
  ruleCode: string;
  diseaseCode: string;
  content: RuleContent;
  /** Content problems — entry is still importable as DRAFT, but cannot pass review until fixed. */
  contentIssues: RuleIssue[];
}

export interface RulePackParseResult {
  entries: ParsedRulePackEntry[];
  /** Structural errors — these entries are rejected outright. */
  errors: Array<{ index: number; messageBn: string }>;
}

const SEXES: RuleSex[] = ['ALL', 'MALE', 'FEMALE'];

export function parseRulePack(raw: unknown): RulePackParseResult {
  const result: RulePackParseResult = { entries: [], errors: [] };
  const list = Array.isArray(raw) ? raw : raw && typeof raw === 'object' && Array.isArray((raw as { rules?: unknown }).rules) ? (raw as { rules: unknown[] }).rules : null;
  if (!list) {
    result.errors.push({ index: -1, messageBn: 'ফাইলে রুলের তালিকা (rules) পাওয়া যায়নি' });
    return result;
  }
  const seen = new Set<string>();
  list.forEach((item, index) => {
    if (!item || typeof item !== 'object') {
      result.errors.push({ index, messageBn: 'এন্ট্রি অবজেক্ট নয়' });
      return;
    }
    const e = item as Partial<RulePackEntry>;
    if (typeof e.ruleCode !== 'string' || !/^[A-Z0-9_]{3,96}$/.test(e.ruleCode)) {
      result.errors.push({ index, messageBn: 'ruleCode আবশ্যক (বড় হাতের ইংরেজি/সংখ্যা/_)' });
      return;
    }
    if (typeof e.diseaseCode !== 'string' || e.diseaseCode.length === 0) {
      result.errors.push({ index, messageBn: 'diseaseCode আবশ্যক' });
      return;
    }
    if (seen.has(e.ruleCode)) {
      result.errors.push({ index, messageBn: `ruleCode "${e.ruleCode}" ফাইলে দুবার আছে` });
      return;
    }
    if (e.sex !== undefined && !SEXES.includes(e.sex)) {
      result.errors.push({ index, messageBn: 'sex মান ভুল' });
      return;
    }
    seen.add(e.ruleCode);
    const content: RuleContent = {
      groupCodes: Array.isArray(e.groupCodes) ? e.groupCodes.filter((g): g is string => typeof g === 'string') : [],
      sex: e.sex ?? 'ALL',
      minAgeDays: isInt(e.minAgeDays) ? e.minAgeDays : null,
      maxAgeDays: isInt(e.maxAgeDays) ? e.maxAgeDays : null,
      doses: parseDoses(e.doses),
      recurringIntervalDays: isInt(e.recurringIntervalDays) ? e.recurringIntervalDays : null,
      recurringGraceDays: isInt(e.recurringGraceDays) ? e.recurringGraceDays : null,
      pregnancyPolicy: e.pregnancyPolicy ?? null,
      lactationPolicy: e.lactationPolicy ?? null,
      unknownHistoryPolicy: e.unknownHistoryPolicy ?? null,
      instructionsBn: typeof e.instructionsBn === 'string' ? e.instructionsBn : null,
      sourceNote: typeof e.sourceNote === 'string' ? e.sourceNote : null,
      catchUps: Array.isArray(e.catchUps) ? e.catchUps : [],
    };
    result.entries.push({ index, ruleCode: e.ruleCode, diseaseCode: e.diseaseCode, content, contentIssues: validateRuleContent(content) });
  });
  return result;
}

// ── activation conflicts ─────────────────────────────────────────────────────

export interface RuleScope {
  groupCodes: string[];
  sex: RuleSex;
  effectiveFromKey: string | null;
  effectiveUntilKey: string | null;
}

/**
 * Two ACTIVE rules for the same disease must never both apply to one animal.
 * Overlap = shared group AND compatible sex AND overlapping effective dates.
 */
export function scopesOverlap(a: RuleScope, b: RuleScope): boolean {
  if (!a.groupCodes.some((g) => b.groupCodes.includes(g))) return false;
  if (a.sex !== 'ALL' && b.sex !== 'ALL' && a.sex !== b.sex) return false;
  const aEndsBeforeBStarts = a.effectiveUntilKey !== null && b.effectiveFromKey !== null && a.effectiveUntilKey < b.effectiveFromKey;
  const bEndsBeforeAStarts = b.effectiveUntilKey !== null && a.effectiveFromKey !== null && b.effectiveUntilKey < a.effectiveFromKey;
  return !(aEndsBeforeBStarts || bEndsBeforeAStarts);
}
