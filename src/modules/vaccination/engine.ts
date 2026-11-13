/**
 * Deterministic vaccination recommendation engine (pure, no I/O, no AI).
 *
 * Input: normalized subject + history declaration + recorded events + ACTIVE rule versions.
 * Output: per-rule items with explicit status and reason codes. The engine never invents a
 * dose, age or interval: every number comes from a rule version it was given.
 *
 * Safety principles:
 *  - Unknown stays unknown (age, sex, pregnancy, history) → NEEDS_* statuses, never a guess.
 *  - Unanswered history declaration is NOT "none given".
 *  - Two active rules for the same disease → CONFLICT, no recommendation.
 *  - Output is a DRAFT recommendation; a vet authorizes it (plan layer) before owners see it.
 */
import { addDays, diffDays, type DateKey } from './flock-age.rules.js';
import type { CatchUpBand, RuleContent, RuleSex } from './rule.rules.js';
import type { VaccinationSubject } from './subject.adapter.js';

export const ENGINE_VERSION = '1.0.0';

export type HistoryDeclaration = 'NONE_GIVEN' | 'SOME_GIVEN' | 'UNKNOWN' | null;

export interface EngineRule {
  ruleVersionId: string;
  ruleCode: string;
  diseaseCode: string;
  content: RuleContent;
}

export interface EngineEvent {
  id: string;
  diseaseCode: string;
  administeredOnKey: DateKey;
  verification: 'UNVERIFIED' | 'VERIFIED' | 'REJECTED';
}

export type ItemStatus =
  | 'UPCOMING'
  | 'DUE'
  | 'OVERDUE'
  | 'COMPLETE'
  | 'NEEDS_HISTORY'
  | 'NEEDS_REVIEW'
  | 'DEFERRED'
  | 'BLOCKED'
  | 'SKIPPED'
  | 'CONFLICT';

export type ItemReason =
  | 'HISTORY_NOT_DECLARED'
  | 'AGE_UNKNOWN'
  | 'SEX_UNKNOWN'
  | 'PREGNANCY_UNKNOWN'
  | 'PREGNANT_DEFER'
  | 'PREGNANT_CONTRAINDICATED'
  | 'LACTATION_UNKNOWN'
  | 'LACTATING_DEFER'
  | 'LACTATING_CONTRAINDICATED'
  | 'UNKNOWN_HISTORY_VET_REVIEW'
  | 'UNKNOWN_HISTORY_DO_NOT_GIVE'
  | 'NO_CATCHUP_BAND'
  | 'CATCHUP_VET_REVIEW'
  | 'CATCHUP_SKIP'
  | 'CONFLICTING_RULES'
  | 'RULE_INCOMPLETE'
  | 'HISTORY_UNVERIFIED'
  | 'PAST_FIRST_DOSE_WINDOW';

export type ItemSource = 'SCHEDULE' | 'CATCH_UP' | 'BOOSTER';

export interface EngineItem {
  ruleVersionId: string | null;
  ruleCode: string;
  diseaseCode: string;
  doseNo: number | null;
  dueOnKey: DateKey | null;
  windowEndKey: DateKey | null;
  status: ItemStatus;
  source: ItemSource;
  reasons: ItemReason[];
  /** True when an UNVERIFIED record influenced this item (vet must confirm at authorization). */
  basedOnUnverified: boolean;
  instructionsBn: string | null;
}

export interface EngineInput {
  subject: VaccinationSubject;
  historyDeclaration: HistoryDeclaration;
  events: EngineEvent[];
  rules: EngineRule[];
  asOfKey: DateKey;
}

export interface EngineOutput {
  engineVersion: string;
  asOfKey: DateKey;
  /** Why no items at all were produced, if so. */
  blocker: 'GROUP_NOT_RESOLVED' | 'SCHEDULE_UNAVAILABLE' | null;
  items: EngineItem[];
}

function sexApplies(rule: RuleSex, subject: VaccinationSubject['sex']): 'YES' | 'NO' | 'UNKNOWN' {
  if (rule === 'ALL') return 'YES';
  if (subject === 'UNKNOWN') return 'UNKNOWN';
  return rule === subject ? 'YES' : 'NO';
}

function mkItem(rule: EngineRule, partial: Partial<EngineItem> & Pick<EngineItem, 'status' | 'source'>): EngineItem {
  return {
    ruleVersionId: rule.ruleVersionId,
    ruleCode: rule.ruleCode,
    diseaseCode: rule.diseaseCode,
    doseNo: null,
    dueOnKey: null,
    windowEndKey: null,
    reasons: [],
    basedOnUnverified: false,
    instructionsBn: rule.content.instructionsBn,
    ...partial,
  };
}

function timedStatus(asOf: DateKey, dueOn: DateKey, windowEnd: DateKey): ItemStatus {
  if (asOf < dueOn) return 'UPCOMING';
  if (asOf <= windowEnd) return 'DUE';
  return 'OVERDUE';
}

function bandFor(bands: CatchUpBand[], ageDays: number): CatchUpBand | null {
  return bands.find((b) => ageDays >= b.minAgeDays && (b.maxAgeDays === null || ageDays <= b.maxAgeDays)) ?? null;
}

function evaluateRule(
  rule: EngineRule,
  subject: VaccinationSubject,
  declaration: HistoryDeclaration,
  events: EngineEvent[],
  asOf: DateKey,
): EngineItem | null {
  const c = rule.content;

  const sexFit = sexApplies(c.sex, subject.sex);
  if (sexFit === 'NO') return null;
  if (sexFit === 'UNKNOWN') return mkItem(rule, { status: 'NEEDS_REVIEW', source: 'SCHEDULE', reasons: ['SEX_UNKNOWN'] });

  if (c.minAgeDays === null || c.doses.length === 0) {
    return mkItem(rule, { status: 'NEEDS_REVIEW', source: 'SCHEDULE', reasons: ['RULE_INCOMPLETE'] });
  }

  // Pregnancy gate — only meaningful when the rule declares a policy.
  if (subject.reproductiveState === 'PREGNANT') {
    if (c.pregnancyPolicy === 'CONTRAINDICATED') return mkItem(rule, { status: 'BLOCKED', source: 'SCHEDULE', reasons: ['PREGNANT_CONTRAINDICATED'] });
    if (c.pregnancyPolicy === 'DEFER') return mkItem(rule, { status: 'DEFERRED', source: 'SCHEDULE', reasons: ['PREGNANT_DEFER'] });
  } else if (
    subject.reproductiveState === 'UNKNOWN' &&
    subject.sex !== 'MALE' &&
    (c.pregnancyPolicy === 'DEFER' || c.pregnancyPolicy === 'CONTRAINDICATED')
  ) {
    return mkItem(rule, { status: 'NEEDS_REVIEW', source: 'SCHEDULE', reasons: ['PREGNANCY_UNKNOWN'] });
  }

  // Lactation gate — same shape as pregnancy; males and flocks are NOT_APPLICABLE and never gated.
  if (c.lactationPolicy === 'DEFER' || c.lactationPolicy === 'CONTRAINDICATED') {
    if (subject.lactationState === 'LACTATING') {
      return c.lactationPolicy === 'CONTRAINDICATED'
        ? mkItem(rule, { status: 'BLOCKED', source: 'SCHEDULE', reasons: ['LACTATING_CONTRAINDICATED'] })
        : mkItem(rule, { status: 'DEFERRED', source: 'SCHEDULE', reasons: ['LACTATING_DEFER'] });
    }
    if (subject.lactationState === 'UNKNOWN' && subject.sex !== 'MALE') {
      return mkItem(rule, { status: 'NEEDS_REVIEW', source: 'SCHEDULE', reasons: ['LACTATION_UNKNOWN'] });
    }
  }

  if (subject.ageDays === null) {
    return mkItem(rule, { status: 'NEEDS_REVIEW', source: 'SCHEDULE', reasons: ['AGE_UNKNOWN'] });
  }
  const age = subject.ageDays;

  const mine = events
    .filter((e) => e.diseaseCode === rule.diseaseCode && e.verification !== 'REJECTED')
    .sort((a, b) => (a.administeredOnKey < b.administeredOnKey ? -1 : a.administeredOnKey > b.administeredOnKey ? 1 : 0));
  const given = mine.length;
  const unverified = mine.some((e) => e.verification === 'UNVERIFIED');
  const reasonsUnv: ItemReason[] = unverified ? ['HISTORY_UNVERIFIED'] : [];
  const last = mine[given - 1];

  // Doses already started → follow the series from the last recorded dose.
  if (last) {
    const nextDose = c.doses[given];
    if (nextDose) {
      if (nextDose.offsetDays === null) return mkItem(rule, { status: 'NEEDS_REVIEW', source: 'SCHEDULE', reasons: ['RULE_INCOMPLETE'] });
      const dueOn = addDays(last.administeredOnKey, nextDose.offsetDays);
      const windowEnd = dueOn ? addDays(dueOn, nextDose.graceDays) : null;
      if (!dueOn || !windowEnd) return mkItem(rule, { status: 'NEEDS_REVIEW', source: 'SCHEDULE', reasons: ['RULE_INCOMPLETE'] });
      return mkItem(rule, {
        status: timedStatus(asOf, dueOn, windowEnd),
        source: 'SCHEDULE',
        doseNo: nextDose.doseNo,
        dueOnKey: dueOn,
        windowEndKey: windowEnd,
        reasons: reasonsUnv,
        basedOnUnverified: unverified,
      });
    }
    // Series complete → recurring booster, if the rule defines one.
    if (c.recurringIntervalDays !== null) {
      const dueOn = addDays(last.administeredOnKey, c.recurringIntervalDays);
      const windowEnd = dueOn ? addDays(dueOn, c.recurringGraceDays ?? 0) : null;
      if (!dueOn || !windowEnd) return mkItem(rule, { status: 'NEEDS_REVIEW', source: 'BOOSTER', reasons: ['RULE_INCOMPLETE'] });
      return mkItem(rule, {
        status: timedStatus(asOf, dueOn, windowEnd),
        source: 'BOOSTER',
        doseNo: given + 1,
        dueOnKey: dueOn,
        windowEndKey: windowEnd,
        reasons: reasonsUnv,
        basedOnUnverified: unverified,
      });
    }
    return mkItem(rule, { status: 'COMPLETE', source: 'SCHEDULE', reasons: reasonsUnv, basedOnUnverified: unverified });
  }

  // No recorded dose for this disease.
  // Not yet old enough → plain upcoming first dose (history is irrelevant before the first window).
  if (age < c.minAgeDays) {
    const dueOn = subject.birthKey ? addDays(subject.birthKey, c.minAgeDays) : addDays(asOf, c.minAgeDays - age);
    const windowEnd = dueOn && c.maxAgeDays !== null && subject.birthKey ? addDays(subject.birthKey, c.maxAgeDays) : null;
    return mkItem(rule, { status: 'UPCOMING', source: 'SCHEDULE', doseNo: 1, dueOnKey: dueOn, windowEndKey: windowEnd });
  }

  if (declaration === null) {
    return mkItem(rule, { status: 'NEEDS_HISTORY', source: 'SCHEDULE', reasons: ['HISTORY_NOT_DECLARED'] });
  }

  // Owner says nothing was given and the first-dose window is still open → normal schedule.
  if (declaration === 'NONE_GIVEN' && (c.maxAgeDays === null || age <= c.maxAgeDays)) {
    const dueOn = subject.birthKey ? addDays(subject.birthKey, c.minAgeDays) : asOf;
    const windowEnd = subject.birthKey && c.maxAgeDays !== null ? addDays(subject.birthKey, c.maxAgeDays) : null;
    return mkItem(rule, {
      status: windowEnd ? timedStatus(asOf, dueOn ?? asOf, windowEnd) : 'DUE',
      source: 'SCHEDULE',
      doseNo: 1,
      dueOnKey: dueOn,
      windowEndKey: windowEnd,
    });
  }

  // It is not known whether this vaccine was given before: the rule says whether it may be given.
  if (declaration !== 'NONE_GIVEN') {
    if (c.unknownHistoryPolicy === 'DO_NOT_GIVE') return mkItem(rule, { status: 'BLOCKED', source: 'CATCH_UP', reasons: ['UNKNOWN_HISTORY_DO_NOT_GIVE'] });
    if (c.unknownHistoryPolicy === 'VET_REVIEW') return mkItem(rule, { status: 'NEEDS_REVIEW', source: 'CATCH_UP', reasons: ['UNKNOWN_HISTORY_VET_REVIEW'] });
  }

  // Unknown / partly-known history, or the first-dose window was missed → catch-up by current age.
  const band = bandFor(c.catchUps, age);
  const missed: ItemReason[] = declaration === 'NONE_GIVEN' ? ['PAST_FIRST_DOSE_WINDOW'] : [];
  if (!band) return mkItem(rule, { status: 'NEEDS_REVIEW', source: 'CATCH_UP', reasons: ['NO_CATCHUP_BAND', ...missed] });
  switch (band.action) {
    case 'SKIP':
      return mkItem(rule, { status: 'SKIPPED', source: 'CATCH_UP', reasons: ['CATCHUP_SKIP', ...missed] });
    case 'VET_REVIEW':
      return mkItem(rule, { status: 'NEEDS_REVIEW', source: 'CATCH_UP', reasons: ['CATCHUP_VET_REVIEW', ...missed] });
    case 'START_PRIMARY':
    case 'BOOSTER_ONLY':
      return mkItem(rule, {
        status: 'DUE',
        source: 'CATCH_UP',
        doseNo: band.doseNo ?? 1,
        dueOnKey: asOf,
        windowEndKey: null,
        reasons: missed,
      });
  }
}

export function runEngine(input: EngineInput): EngineOutput {
  const { subject, asOfKey } = input;
  const base = { engineVersion: ENGINE_VERSION, asOfKey };

  if (subject.groupResolution === 'SCHEDULE_UNAVAILABLE') return { ...base, blocker: 'SCHEDULE_UNAVAILABLE', items: [] };
  if (subject.groupResolution === 'NEEDS_SELECTION' || !subject.groupCode) return { ...base, blocker: 'GROUP_NOT_RESOLVED', items: [] };

  const applicable = input.rules.filter((r) => r.content.groupCodes.includes(subject.groupCode as string));

  // Several rules for one disease that both apply to this subject are ambiguous → refuse to guess.
  const byDisease = new Map<string, EngineRule[]>();
  for (const r of applicable) {
    const fit = sexApplies(r.content.sex, subject.sex);
    if (fit === 'NO') continue;
    byDisease.set(r.diseaseCode, [...(byDisease.get(r.diseaseCode) ?? []), r]);
  }

  const items: EngineItem[] = [];
  for (const [diseaseCode, rs] of byDisease) {
    const first = rs[0];
    if (!first) continue;
    if (rs.length > 1) {
      items.push(mkItem(first, { status: 'CONFLICT', source: 'SCHEDULE', ruleVersionId: null, ruleCode: rs.map((r) => r.ruleCode).join('+'), diseaseCode, reasons: ['CONFLICTING_RULES'] }));
      continue;
    }
    const item = evaluateRule(first, subject, input.historyDeclaration, input.events, asOfKey);
    if (item) items.push(item);
  }

  items.sort((a, b) => {
    const ak = a.dueOnKey ?? '9999-99-99';
    const bk = b.dueOnKey ?? '9999-99-99';
    return ak < bk ? -1 : ak > bk ? 1 : a.diseaseCode.localeCompare(b.diseaseCode);
  });
  return { ...base, blocker: null, items };
}

/** Whole days an item is late (0 if not overdue). Used by reminder escalation. */
export function overdueDays(item: EngineItem, asOfKey: DateKey): number {
  if (item.status !== 'OVERDUE' || !item.windowEndKey) return 0;
  return Math.max(0, diffDays(item.windowEndKey, asOfKey) ?? 0);
}
