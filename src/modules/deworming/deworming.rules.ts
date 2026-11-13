/**
 * Deworming rule content: shape, validation and rule-pack parsing (pure, no I/O).
 *
 * Same principle as the vaccine rules: this file never contains clinical values. It only enforces
 * that a rule is COMPLETE and INTERNALLY CONSISTENT. Ages, intervals and policies come from the
 * owner's reviewed rule pack and are stored as DRAFT versions.
 *
 * The status workflow (DRAFT → IN_REVIEW → APPROVED → ACTIVE …) is shared with the vaccine engine:
 * import canTransition / checkTransition from '../vaccination/rule.rules.js'.
 *
 * Schedule model: a rule is a list of AGE BANDS. The first treatment is due at `minAgeDays`; each
 * following treatment is due `intervalDays` after the previous one, where `intervalDays` is taken
 * from the band that contains the animal's age on the day of that previous treatment. A band with
 * `intervalDays: null` means "no further routine treatment" (the schedule ends there).
 */
import { canTransition, type RuleSex, type RuleStatus } from '../vaccination/rule.rules.js';

/**
 * - NO_RESTRICTION: no gate.
 * - PRODUCT_CHECK: allowed in principle, but the chosen product's label decides (advisory only).
 * - VET_REVIEW: a vet must decide the protocol for this state.
 * - DEFER / CONTRAINDICATED: same meaning as for vaccines.
 */
export type DewormReproPolicy = 'NO_RESTRICTION' | 'PRODUCT_CHECK' | 'VET_REVIEW' | 'DEFER' | 'CONTRAINDICATED';
/** When it is unknown whether the animal was ever dewormed: give one now, or ask a vet. */
export type DewormUnknownHistoryPolicy = 'DUE_NOW' | 'VET_REVIEW';
/**
 * - ROUTINE: a calendar of treatments (age bands below).
 * - ON_INDICATION: no routine calendar (e.g. short-cycle broilers); treat only when a vet finds a
 *   reason (post-mortem / faecal exam). The engine reports NOT_ROUTINE and never invents a date.
 */
export type DewormScheduleMode = 'ROUTINE' | 'ON_INDICATION';

export interface AgeBand {
  fromAgeDays: number;
  /** null = open-ended (required for the last band). */
  toAgeDays: number | null;
  /** Days to the next treatment; null = schedule ends (no further routine treatment). */
  intervalDays: number | null;
  graceDays: number;
}

export interface DewormRuleContent {
  groupCodes: string[];
  scheduleMode: DewormScheduleMode;
  sex: RuleSex;
  minAgeDays: number | null;
  maxAgeDays: number | null;
  bands: AgeBand[];
  /** Dose depends on body weight → a (fresh) weight is needed before a treatment is actionable. */
  weightRequired: boolean;
  /** Maximum age of the latest weight in days; null = any recorded weight is accepted. */
  weightMaxAgeDays: number | null;
  pregnancyPolicy: DewormReproPolicy | null;
  lactationPolicy: DewormReproPolicy | null;
  unknownHistoryPolicy: DewormUnknownHistoryPolicy | null;
  instructionsBn: string | null;
  sourceNote: string | null;
}

export type DewormRuleIssueCode =
  | 'GROUPS_REQUIRED'
  | 'MIN_AGE_REQUIRED'
  | 'AGE_RANGE_INVALID'
  | 'BANDS_REQUIRED'
  | 'BAND_INVALID'
  | 'BAND_GAP_OR_OVERLAP'
  | 'BAND_MIN_AGE_UNCOVERED'
  | 'LAST_BAND_NOT_OPEN'
  | 'SOURCE_REQUIRED'
  | 'ON_INDICATION_HAS_SCHEDULE'
  | 'WEIGHT_MAX_AGE_WITHOUT_WEIGHT'
  | 'WEIGHT_MAX_AGE_INVALID'
  | 'FEMALE_ONLY_NEEDS_PREGNANCY_POLICY'
  | 'MALE_ONLY_LACTATION_INVALID';

export interface DewormRuleIssue {
  code: DewormRuleIssueCode;
  path: string;
  messageBn: string;
}

const isInt = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n);

/** Defensive parse of the JSON column: malformed entries are dropped (and then fail validation). */
export function parseBands(raw: unknown): AgeBand[] {
  if (!Array.isArray(raw)) return [];
  const out: AgeBand[] = [];
  for (const r of raw) {
    if (!r || typeof r !== 'object') continue;
    const o = r as Record<string, unknown>;
    if (!isInt(o.fromAgeDays)) continue;
    out.push({
      fromAgeDays: o.fromAgeDays,
      toAgeDays: isInt(o.toAgeDays) ? o.toAgeDays : null,
      intervalDays: isInt(o.intervalDays) ? o.intervalDays : null,
      graceDays: isInt(o.graceDays) ? o.graceDays : 0,
    });
  }
  return out;
}

/** The band that contains `ageDays`, or null. Bands are assumed valid (see validateDewormRule). */
export function bandAt(bands: AgeBand[], ageDays: number): AgeBand | null {
  return bands.find((b) => ageDays >= b.fromAgeDays && (b.toAgeDays === null || ageDays <= b.toAgeDays)) ?? null;
}

export function validateDewormRule(c: DewormRuleContent): DewormRuleIssue[] {
  const issues: DewormRuleIssue[] = [];
  const add = (code: DewormRuleIssueCode, path: string, messageBn: string) => issues.push({ code, path, messageBn });

  if (c.groupCodes.length === 0) add('GROUPS_REQUIRED', 'groupCodes', 'কমপক্ষে একটি গ্রুপ নির্বাচন করুন');

  if (c.scheduleMode === 'ON_INDICATION') {
    // No calendar: a rule that also carries one is contradictory.
    if (c.minAgeDays !== null || c.maxAgeDays !== null || c.bands.length > 0) {
      add('ON_INDICATION_HAS_SCHEDULE', 'bands', 'রুটিন ক্যালেন্ডার নেই (শুধু প্রয়োজনে) — বয়স/ব্যান্ড দেওয়া যাবে না');
    }
  } else {
    if (c.minAgeDays === null) add('MIN_AGE_REQUIRED', 'minAgeDays', 'প্রথম কৃমিনাশকের সর্বনিম্ন বয়স (দিন) দেওয়া হয়নি');
    else if (!isInt(c.minAgeDays) || c.minAgeDays < 0) add('AGE_RANGE_INVALID', 'minAgeDays', 'সর্বনিম্ন বয়স ০ বা তার বেশি পূর্ণসংখ্যা হতে হবে');
    if (c.maxAgeDays !== null && (!isInt(c.maxAgeDays) || (c.minAgeDays !== null && c.maxAgeDays < c.minAgeDays))) {
      add('AGE_RANGE_INVALID', 'maxAgeDays', 'সর্বোচ্চ বয়স সর্বনিম্ন বয়সের চেয়ে কম হতে পারবে না');
    }

    if (c.bands.length === 0) {
      add('BANDS_REQUIRED', 'bands', 'কমপক্ষে একটি বয়স-ব্যান্ড দিতে হবে');
    } else {
      const bands = [...c.bands].sort((a, b) => a.fromAgeDays - b.fromAgeDays);
      bands.forEach((b, i) => {
        const bad =
          !isInt(b.fromAgeDays) ||
          b.fromAgeDays < 0 ||
          (b.toAgeDays !== null && (!isInt(b.toAgeDays) || b.toAgeDays < b.fromAgeDays)) ||
          (b.intervalDays !== null && (!isInt(b.intervalDays) || b.intervalDays < 1)) ||
          !isInt(b.graceDays) ||
          b.graceDays < 0;
        if (bad) add('BAND_INVALID', `bands[${i}]`, 'ব্যান্ডের বয়সসীমা/ব্যবধান/গ্রেস সঠিক নয়');
        const prev = bands[i - 1];
        if (prev && (prev.toAgeDays === null || b.fromAgeDays !== prev.toAgeDays + 1)) {
          add('BAND_GAP_OR_OVERLAP', `bands[${i}]`, 'ব্যান্ডগুলো ফাঁকহীন ও অতিব্যাপ্তিহীনভাবে পরপর হতে হবে');
        }
      });
      const last = bands[bands.length - 1];
      if (last && last.toAgeDays !== null) add('LAST_BAND_NOT_OPEN', `bands[${bands.length - 1}]`, 'শেষ ব্যান্ডের সর্বোচ্চ বয়স ফাঁকা (খোলা) রাখতে হবে');
      if (c.minAgeDays !== null && isInt(c.minAgeDays) && bandAt(bands, c.minAgeDays) === null) {
        add('BAND_MIN_AGE_UNCOVERED', 'bands', 'প্রথম কৃমিনাশকের বয়স কোনো ব্যান্ডে পড়ছে না');
      }
    }
  }

  if (!c.sourceNote || c.sourceNote.trim().length === 0) add('SOURCE_REQUIRED', 'sourceNote', 'সূত্র/রেফারেন্স নোট আবশ্যক');

  if (c.weightMaxAgeDays !== null) {
    if (!c.weightRequired) add('WEIGHT_MAX_AGE_WITHOUT_WEIGHT', 'weightMaxAgeDays', 'ওজন আবশ্যক না হলে ওজনের সর্বোচ্চ বয়স দেওয়া যাবে না');
    if (!isInt(c.weightMaxAgeDays) || c.weightMaxAgeDays < 0) add('WEIGHT_MAX_AGE_INVALID', 'weightMaxAgeDays', 'ওজনের সর্বোচ্চ বয়স ০ বা তার বেশি পূর্ণসংখ্যা হতে হবে');
  }

  if (c.sex === 'FEMALE' && c.pregnancyPolicy === null) {
    add('FEMALE_ONLY_NEEDS_PREGNANCY_POLICY', 'pregnancyPolicy', 'স্ত্রী-নির্দিষ্ট নিয়মে গর্ভাবস্থা নীতি নির্ধারণ করুন');
  }
  if (c.sex === 'MALE' && c.lactationPolicy !== null && c.lactationPolicy !== 'NO_RESTRICTION') {
    add('MALE_ONLY_LACTATION_INVALID', 'lactationPolicy', 'শুধু পুরুষ প্রাণীর নিয়মে দুগ্ধবতী নীতি প্রযোজ্য নয়');
  }
  return issues;
}

// ── review workflow ──────────────────────────────────────────────────────────

export interface DewormTransitionContext {
  from: RuleStatus;
  to: RuleStatus;
  content: DewormRuleContent;
  reviewerUserId: string | null;
  actorUserId: string;
}

export type DewormTransitionCheck = { ok: true } | { ok: false; code: string; messageBn: string; issues?: DewormRuleIssue[] };

/**
 * Same workflow and gates as the vaccine rules (the status graph is shared), but the content is
 * validated with the deworming rules: nothing incomplete can be reviewed, approved or activated.
 */
export function checkDewormTransition(ctx: DewormTransitionContext): DewormTransitionCheck {
  if (!canTransition(ctx.from, ctx.to)) {
    return { ok: false, code: 'TRANSITION_NOT_ALLOWED', messageBn: 'এই স্ট্যাটাস পরিবর্তন অনুমোদিত নয়' };
  }
  if (ctx.to === 'IN_REVIEW' || ctx.to === 'APPROVED' || ctx.to === 'ACTIVE') {
    const issues = validateDewormRule(ctx.content);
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

// ── bulk import (rule pack) ──────────────────────────────────────────────────

export interface DewormRulePackEntry {
  ruleCode: string;
  targetCode: string;
  groupCodes: string[];
  /** Omitted ⇒ ROUTINE. */
  scheduleMode?: DewormScheduleMode;
  sex?: RuleSex;
  minAgeDays?: number | null;
  maxAgeDays?: number | null;
  bands?: Array<{ fromAgeDays: number; toAgeDays?: number | null; intervalDays?: number | null; graceDays?: number }>;
  /** Omitted ⇒ true: when it is not said, a weight is required (never assume a flat dose). */
  weightRequired?: boolean;
  weightMaxAgeDays?: number | null;
  pregnancyPolicy?: DewormReproPolicy | null;
  lactationPolicy?: DewormReproPolicy | null;
  unknownHistoryPolicy?: DewormUnknownHistoryPolicy | null;
  instructionsBn?: string | null;
  sourceNote?: string | null;
}

export interface ParsedDewormRulePackEntry {
  index: number;
  ruleCode: string;
  targetCode: string;
  content: DewormRuleContent;
  /** Content problems — still importable as DRAFT but cannot pass review until fixed. */
  contentIssues: DewormRuleIssue[];
}

export interface DewormRulePackParseResult {
  entries: ParsedDewormRulePackEntry[];
  errors: Array<{ index: number; messageBn: string }>;
}

const SEXES: RuleSex[] = ['ALL', 'MALE', 'FEMALE'];
const REPRO: DewormReproPolicy[] = ['NO_RESTRICTION', 'PRODUCT_CHECK', 'VET_REVIEW', 'DEFER', 'CONTRAINDICATED'];
const UNKNOWN_HISTORY: DewormUnknownHistoryPolicy[] = ['DUE_NOW', 'VET_REVIEW'];
const MODES: DewormScheduleMode[] = ['ROUTINE', 'ON_INDICATION'];

export function parseDewormRulePack(raw: unknown): DewormRulePackParseResult {
  const result: DewormRulePackParseResult = { entries: [], errors: [] };
  const list = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object' && Array.isArray((raw as { rules?: unknown }).rules)
      ? (raw as { rules: unknown[] }).rules
      : null;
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
    const e = item as Partial<DewormRulePackEntry>;
    if (typeof e.ruleCode !== 'string' || !/^[A-Z0-9_]{3,96}$/.test(e.ruleCode)) {
      result.errors.push({ index, messageBn: 'ruleCode আবশ্যক (বড় হাতের ইংরেজি/সংখ্যা/_)' });
      return;
    }
    if (typeof e.targetCode !== 'string' || e.targetCode.length === 0) {
      result.errors.push({ index, messageBn: 'targetCode আবশ্যক' });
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
    if (e.scheduleMode !== undefined && !MODES.includes(e.scheduleMode)) {
      result.errors.push({ index, messageBn: 'scheduleMode মান ভুল' });
      return;
    }
    if (e.pregnancyPolicy != null && !REPRO.includes(e.pregnancyPolicy)) {
      result.errors.push({ index, messageBn: 'pregnancyPolicy মান ভুল' });
      return;
    }
    if (e.lactationPolicy != null && !REPRO.includes(e.lactationPolicy)) {
      result.errors.push({ index, messageBn: 'lactationPolicy মান ভুল' });
      return;
    }
    if (e.unknownHistoryPolicy != null && !UNKNOWN_HISTORY.includes(e.unknownHistoryPolicy)) {
      result.errors.push({ index, messageBn: 'unknownHistoryPolicy মান ভুল' });
      return;
    }
    seen.add(e.ruleCode);
    const content: DewormRuleContent = {
      groupCodes: Array.isArray(e.groupCodes) ? e.groupCodes.filter((g): g is string => typeof g === 'string') : [],
      scheduleMode: e.scheduleMode ?? 'ROUTINE',
      sex: e.sex ?? 'ALL',
      minAgeDays: isInt(e.minAgeDays) ? e.minAgeDays : null,
      maxAgeDays: isInt(e.maxAgeDays) ? e.maxAgeDays : null,
      bands: parseBands(e.bands),
      weightRequired: typeof e.weightRequired === 'boolean' ? e.weightRequired : true,
      weightMaxAgeDays: isInt(e.weightMaxAgeDays) ? e.weightMaxAgeDays : null,
      pregnancyPolicy: e.pregnancyPolicy ?? null,
      lactationPolicy: e.lactationPolicy ?? null,
      unknownHistoryPolicy: e.unknownHistoryPolicy ?? null,
      instructionsBn: typeof e.instructionsBn === 'string' ? e.instructionsBn : null,
      sourceNote: typeof e.sourceNote === 'string' ? e.sourceNote : null,
    };
    result.entries.push({ index, ruleCode: e.ruleCode, targetCode: e.targetCode, content, contentIssues: validateDewormRule(content) });
  });
  return result;
}

// ── catalog targets inside a rule pack ───────────────────────────────────────

export interface DewormPackTarget {
  code: string;
  nameBn: string;
  nameEn: string;
}

/** Reads `catalog.targets` from a rule pack (optional). Malformed entries are skipped. */
export function parseDewormPackTargets(raw: unknown): DewormPackTarget[] {
  const list = raw && typeof raw === 'object' ? (raw as { catalog?: { targets?: unknown } }).catalog?.targets : undefined;
  if (!Array.isArray(list)) return [];
  const out: DewormPackTarget[] = [];
  for (const t of list) {
    if (!t || typeof t !== 'object') continue;
    const o = t as Record<string, unknown>;
    if (typeof o.code !== 'string' || !/^[A-Z0-9_]{2,48}$/.test(o.code)) continue;
    if (typeof o.nameBn !== 'string' || o.nameBn.trim() === '' || typeof o.nameEn !== 'string' || o.nameEn.trim() === '') continue;
    out.push({ code: o.code, nameBn: o.nameBn, nameEn: o.nameEn });
  }
  return out;
}
