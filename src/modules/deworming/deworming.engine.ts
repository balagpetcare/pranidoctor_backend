/**
 * Deterministic deworming recommendation engine (pure, no I/O, no AI).
 *
 * Mirrors the vaccination engine's safety principles:
 *  - Unknown stays unknown (age, sex, pregnancy, lactation, history, weight) → NEEDS_* statuses.
 *  - An unanswered history declaration is NOT "none given".
 *  - Two rules for the same target that both apply → CONFLICT, no recommendation.
 *  - Every number comes from a rule version; the engine invents no age, interval or dose.
 *  - Output is a DRAFT recommendation; a vet authorizes it (plan layer) before owners see it.
 *
 * Deworming-specific:
 *  - Schedule = age bands (see deworming.rules.ts). The next due date uses the band that contains
 *    the animal's age on the day of the previous treatment.
 *  - Weight gate: when the rule needs a weight, an actionable item (DUE/OVERDUE) becomes
 *    NEEDS_WEIGHT if no weight, or a weight older than the rule allows, is on file.
 *  - Reproductive policy PRODUCT_CHECK does not block: it adds an advisory reason so the product
 *    label (pregnancy / milk withdrawal) is checked at selection time.
 */
import { addDays, diffDays, type DateKey } from '../vaccination/flock-age.rules.js';
import type { HistoryDeclaration } from '../vaccination/engine.js';
import type { RuleSex } from '../vaccination/rule.rules.js';
import type { VaccinationSubject } from '../vaccination/subject.adapter.js';
import { NEW_ANIMAL_WAIT_DAYS, pregnancyWindow } from './pregnancy.window.js';
import { bandAt, type DewormReproPolicy, type DewormRuleContent } from './deworming.rules.js';

export const DEWORM_ENGINE_VERSION = '1.0.0';

export interface DewormEngineRule {
  ruleVersionId: string;
  ruleCode: string;
  targetCode: string;
  content: DewormRuleContent;
}

export interface DewormEngineEvent {
  id: string;
  targetCode: string;
  administeredOnKey: DateKey;
  verification: 'UNVERIFIED' | 'VERIFIED' | 'REJECTED';
}

export interface WeightRecord {
  kg: number;
  measuredOnKey: DateKey;
}

export type DewormItemStatus =
  | 'UPCOMING'
  | 'DUE'
  | 'OVERDUE'
  | 'COMPLETE'
  | 'NEEDS_HISTORY'
  | 'NEEDS_REVIEW'
  | 'NEEDS_WEIGHT'
  /** Rule has no routine calendar (treat only on a vet's indication). */
  | 'NOT_ROUTINE'
  | 'DEFERRED'
  | 'BLOCKED'
  | 'CONFLICT';

export type DewormItemReason =
  | 'HISTORY_NOT_DECLARED'
  | 'AGE_UNKNOWN'
  | 'SEX_UNKNOWN'
  | 'PREGNANCY_UNKNOWN'
  | 'PREGNANT_VET_REVIEW'
  | 'PREGNANT_DEFER'
  | 'PREGNANT_CONTRAINDICATED'
  | 'CHECK_PRODUCT_PREGNANCY'
  | 'LACTATION_UNKNOWN'
  | 'LACTATING_VET_REVIEW'
  | 'LACTATING_DEFER'
  | 'LACTATING_CONTRAINDICATED'
  | 'CHECK_PRODUCT_MILK_WITHDRAWAL'
  | 'UNKNOWN_HISTORY_VET_REVIEW'
  | 'PAST_FIRST_DOSE_WINDOW'
  | 'NO_BAND_FOR_AGE'
  | 'WEIGHT_MISSING'
  | 'WEIGHT_STALE'
  | 'CONFLICTING_RULES'
  | 'RULE_INCOMPLETE'
  | 'ON_INDICATION_ONLY'
  | 'HISTORY_UNVERIFIED'
  | 'PREGNANCY_NO_DEWORM_WINDOW'
  | 'PREGNANCY_DATE_UNKNOWN'
  | 'NEW_ANIMAL_WAIT';

export type DewormItemSource = 'SCHEDULE' | 'CATCH_UP' | 'RECURRING';

export interface DewormEngineItem {
  ruleVersionId: string | null;
  ruleCode: string;
  targetCode: string;
  /** 1-based count of the treatment this item represents (null when not applicable). */
  treatmentNo: number | null;
  dueOnKey: DateKey | null;
  windowEndKey: DateKey | null;
  status: DewormItemStatus;
  source: DewormItemSource;
  reasons: DewormItemReason[];
  basedOnUnverified: boolean;
  instructionsBn: string | null;
}

export interface DewormEngineInput {
  subject: VaccinationSubject;
  historyDeclaration: HistoryDeclaration;
  events: DewormEngineEvent[];
  rules: DewormEngineRule[];
  /** Latest recorded body weight, if any. */
  latestWeight: WeightRecord | null;
  asOfKey: DateKey;
  /** Days a newly registered animal waits for its first dewormer (admin setting); default NEW_ANIMAL_WAIT_DAYS. */
  newAnimalWaitDays?: number;
}

export interface DewormEngineOutput {
  engineVersion: string;
  asOfKey: DateKey;
  blocker: 'GROUP_NOT_RESOLVED' | 'SCHEDULE_UNAVAILABLE' | null;
  items: DewormEngineItem[];
}

function sexApplies(rule: RuleSex, subject: VaccinationSubject['sex']): 'YES' | 'NO' | 'UNKNOWN' {
  if (rule === 'ALL') return 'YES';
  if (subject === 'UNKNOWN') return 'UNKNOWN';
  return rule === subject ? 'YES' : 'NO';
}

function mkItem(rule: DewormEngineRule, partial: Partial<DewormEngineItem> & Pick<DewormEngineItem, 'status' | 'source'>): DewormEngineItem {
  return {
    ruleVersionId: rule.ruleVersionId,
    ruleCode: rule.ruleCode,
    targetCode: rule.targetCode,
    treatmentNo: null,
    dueOnKey: null,
    windowEndKey: null,
    reasons: [],
    basedOnUnverified: false,
    instructionsBn: rule.content.instructionsBn,
    ...partial,
  };
}

function timedStatus(asOf: DateKey, dueOn: DateKey, windowEnd: DateKey): DewormItemStatus {
  if (asOf < dueOn) return 'UPCOMING';
  if (asOf <= windowEnd) return 'DUE';
  return 'OVERDUE';
}

/** Gate for pregnancy / lactation. Returns an early item, an advisory reason, or nothing. */
function reproGate(
  rule: DewormEngineRule,
  policy: DewormReproPolicy | null,
  state: 'ACTIVE' | 'UNKNOWN' | 'NO',
  reasons: { vetReview: DewormItemReason; defer: DewormItemReason; contra: DewormItemReason; advisory: DewormItemReason; unknown: DewormItemReason },
): { early: DewormEngineItem } | { advisory: DewormItemReason } | null {
  if (policy === null || policy === 'NO_RESTRICTION') return null;
  if (state === 'ACTIVE') {
    switch (policy) {
      case 'CONTRAINDICATED':
        return { early: mkItem(rule, { status: 'BLOCKED', source: 'SCHEDULE', reasons: [reasons.contra] }) };
      case 'DEFER':
        return { early: mkItem(rule, { status: 'DEFERRED', source: 'SCHEDULE', reasons: [reasons.defer] }) };
      case 'VET_REVIEW':
        return { early: mkItem(rule, { status: 'NEEDS_REVIEW', source: 'SCHEDULE', reasons: [reasons.vetReview] }) };
      case 'PRODUCT_CHECK':
        return { advisory: reasons.advisory };
    }
  }
  if (state === 'UNKNOWN') return { early: mkItem(rule, { status: 'NEEDS_REVIEW', source: 'SCHEDULE', reasons: [reasons.unknown] }) };
  return null;
}

function evaluateRule(
  rule: DewormEngineRule,
  subject: VaccinationSubject,
  declaration: HistoryDeclaration,
  events: DewormEngineEvent[],
  weight: WeightRecord | null,
  asOf: DateKey,
  waitDays: number,
): DewormEngineItem | null {
  const c = rule.content;

  const sexFit = sexApplies(c.sex, subject.sex);
  if (sexFit === 'NO') return null;
  if (sexFit === 'UNKNOWN') return mkItem(rule, { status: 'NEEDS_REVIEW', source: 'SCHEDULE', reasons: ['SEX_UNKNOWN'] });

  if (c.scheduleMode === 'ON_INDICATION') {
    return mkItem(rule, { status: 'NOT_ROUTINE', source: 'SCHEDULE', reasons: ['ON_INDICATION_ONLY'] });
  }

  if (c.minAgeDays === null || c.bands.length === 0) {
    return mkItem(rule, { status: 'NEEDS_REVIEW', source: 'SCHEDULE', reasons: ['RULE_INCOMPLETE'] });
  }

  const advisories: DewormItemReason[] = [];

  // Pregnancy (males and flocks are never gated).
  const pregState: 'ACTIVE' | 'UNKNOWN' | 'NO' =
    subject.reproductiveState === 'PREGNANT' ? 'ACTIVE' : subject.reproductiveState === 'UNKNOWN' && subject.sex !== 'MALE' ? 'UNKNOWN' : 'NO';
  // Hard window: no dewormer in the first 45 days of pregnancy or the last 45 before delivery — whatever the rule or product says.
  // A pregnant female whose stage date is unknown is held too (fail-safe) until the owner says which month she is in.
  if (pregState === 'ACTIVE') {
    const w = pregnancyWindow(subject.conceptionKey ?? null, subject.speciesCode, asOf);
    if (!w.open) {
      if (w.reason === 'DATE_UNKNOWN') return mkItem(rule, { status: 'NEEDS_REVIEW', source: 'SCHEDULE', reasons: ['PREGNANCY_DATE_UNKNOWN'] });
      return mkItem(rule, { status: 'DEFERRED', source: 'SCHEDULE', dueOnKey: w.resumeOnKey, reasons: ['PREGNANCY_NO_DEWORM_WINDOW'] });
    }
  }
  const preg = reproGate(rule, c.pregnancyPolicy, pregState, {
    vetReview: 'PREGNANT_VET_REVIEW',
    defer: 'PREGNANT_DEFER',
    contra: 'PREGNANT_CONTRAINDICATED',
    advisory: 'CHECK_PRODUCT_PREGNANCY',
    unknown: 'PREGNANCY_UNKNOWN',
  });
  if (preg && 'early' in preg) return preg.early;
  if (preg && 'advisory' in preg) advisories.push(preg.advisory);

  // Lactation.
  const lacState: 'ACTIVE' | 'UNKNOWN' | 'NO' =
    subject.lactationState === 'LACTATING' ? 'ACTIVE' : subject.lactationState === 'UNKNOWN' && subject.sex !== 'MALE' ? 'UNKNOWN' : 'NO';
  const lac = reproGate(rule, c.lactationPolicy, lacState, {
    vetReview: 'LACTATING_VET_REVIEW',
    defer: 'LACTATING_DEFER',
    contra: 'LACTATING_CONTRAINDICATED',
    advisory: 'CHECK_PRODUCT_MILK_WITHDRAWAL',
    unknown: 'LACTATION_UNKNOWN',
  });
  if (lac && 'early' in lac) return lac.early;
  if (lac && 'advisory' in lac) advisories.push(lac.advisory);

  if (subject.ageDays === null) {
    return mkItem(rule, { status: 'NEEDS_REVIEW', source: 'SCHEDULE', reasons: ['AGE_UNKNOWN'] });
  }
  const age = subject.ageDays;

  const item = holdNewAnimal(scheduleItem(rule, subject, declaration, events, age, asOf), subject, events, asOf, waitDays);
  if (!item) return null;

  // Weight gate — only on an item that could be given now.
  let out = item;
  if (c.weightRequired && (out.status === 'DUE' || out.status === 'OVERDUE')) {
    if (weight === null) {
      out = { ...out, status: 'NEEDS_WEIGHT', reasons: [...out.reasons, 'WEIGHT_MISSING'] };
    } else if (c.weightMaxAgeDays !== null) {
      const weightAge = diffDays(weight.measuredOnKey, asOf);
      if (weightAge === null || weightAge > c.weightMaxAgeDays) {
        out = { ...out, status: 'NEEDS_WEIGHT', reasons: [...out.reasons, 'WEIGHT_STALE'] };
      }
    }
  }

  if (advisories.length > 0 && (out.status === 'DUE' || out.status === 'OVERDUE' || out.status === 'UPCOMING' || out.status === 'NEEDS_WEIGHT')) {
    out = { ...out, reasons: [...out.reasons, ...advisories] };
  }
  return out;
}

/** A newly registered animal with no dose on record waits NEW_ANIMAL_WAIT_DAYS before its first dewormer is offered. */
function holdNewAnimal(item: DewormEngineItem | null, subject: VaccinationSubject, events: DewormEngineEvent[], asOf: DateKey, waitDays: number): DewormEngineItem | null {
  if (!item || (item.status !== 'DUE' && item.status !== 'OVERDUE') || !subject.trackingStartKey) return item;
  if (events.some((e) => e.verification !== 'REJECTED' && e.targetCode === item.targetCode)) return item;
  const earliest = addDays(subject.trackingStartKey, waitDays);
  if (!earliest || asOf >= earliest) return item;
  return {
    ...item,
    status: 'UPCOMING',
    dueOnKey: earliest,
    windowEndKey: item.windowEndKey && item.windowEndKey >= earliest ? item.windowEndKey : null,
    reasons: [...item.reasons, 'NEW_ANIMAL_WAIT'],
  };
}

function scheduleItem(
  rule: DewormEngineRule,
  subject: VaccinationSubject,
  declaration: HistoryDeclaration,
  events: DewormEngineEvent[],
  age: number,
  asOf: DateKey,
): DewormEngineItem | null {
  const c = rule.content;
  if (c.minAgeDays === null) return null;

  const mine = events
    .filter((e) => e.targetCode === rule.targetCode && e.verification !== 'REJECTED')
    .sort((a, b) => (a.administeredOnKey < b.administeredOnKey ? -1 : a.administeredOnKey > b.administeredOnKey ? 1 : 0));
  const given = mine.length;
  const unverified = mine.some((e) => e.verification === 'UNVERIFIED');
  const reasonsUnv: DewormItemReason[] = unverified ? ['HISTORY_UNVERIFIED'] : [];
  const last = mine[given - 1];

  // A treatment is on record → next one follows the band the animal was in at that treatment.
  if (last) {
    const sinceLast = diffDays(last.administeredOnKey, asOf);
    if (sinceLast === null || sinceLast < 0) {
      return mkItem(rule, { status: 'NEEDS_REVIEW', source: 'RECURRING', reasons: ['RULE_INCOMPLETE', ...reasonsUnv], basedOnUnverified: unverified });
    }
    const ageAtLast = age - sinceLast;
    const band = bandAt(c.bands, ageAtLast);
    if (!band) {
      return mkItem(rule, { status: 'NEEDS_REVIEW', source: 'RECURRING', reasons: ['NO_BAND_FOR_AGE', ...reasonsUnv], basedOnUnverified: unverified });
    }
    if (band.intervalDays === null) {
      return mkItem(rule, { status: 'COMPLETE', source: 'SCHEDULE', reasons: reasonsUnv, basedOnUnverified: unverified });
    }
    const dueOn = addDays(last.administeredOnKey, band.intervalDays);
    const windowEnd = dueOn ? addDays(dueOn, band.graceDays) : null;
    if (!dueOn || !windowEnd) {
      return mkItem(rule, { status: 'NEEDS_REVIEW', source: 'RECURRING', reasons: ['RULE_INCOMPLETE', ...reasonsUnv], basedOnUnverified: unverified });
    }
    return mkItem(rule, {
      status: timedStatus(asOf, dueOn, windowEnd),
      source: 'RECURRING',
      treatmentNo: given + 1,
      dueOnKey: dueOn,
      windowEndKey: windowEnd,
      reasons: reasonsUnv,
      basedOnUnverified: unverified,
    });
  }

  // Nothing on record. Not old enough yet → upcoming first treatment (history is irrelevant).
  if (age < c.minAgeDays) {
    const dueOn = subject.birthKey ? addDays(subject.birthKey, c.minAgeDays) : addDays(asOf, c.minAgeDays - age);
    return mkItem(rule, { status: 'UPCOMING', source: 'SCHEDULE', treatmentNo: 1, dueOnKey: dueOn });
  }

  if (declaration === null) {
    return mkItem(rule, { status: 'NEEDS_HISTORY', source: 'SCHEDULE', reasons: ['HISTORY_NOT_DECLARED'] });
  }

  const windowOpen = c.maxAgeDays === null || age <= c.maxAgeDays;

  // Owner says never dewormed and the first-treatment window is still open → normal schedule.
  if (declaration === 'NONE_GIVEN' && windowOpen) {
    const dueOn = subject.birthKey ? addDays(subject.birthKey, c.minAgeDays) : asOf;
    const windowEnd = subject.birthKey && c.maxAgeDays !== null ? addDays(subject.birthKey, c.maxAgeDays) : null;
    return mkItem(rule, {
      status: windowEnd ? timedStatus(asOf, dueOn ?? asOf, windowEnd) : 'DUE',
      source: 'SCHEDULE',
      treatmentNo: 1,
      dueOnKey: dueOn,
      windowEndKey: windowEnd,
    });
  }

  // History unknown / partly known, or the first window was missed → the rule says what to do.
  const missed: DewormItemReason[] = declaration === 'NONE_GIVEN' ? ['PAST_FIRST_DOSE_WINDOW'] : [];
  if (c.unknownHistoryPolicy === 'DUE_NOW') {
    return mkItem(rule, { status: 'DUE', source: 'CATCH_UP', treatmentNo: 1, dueOnKey: asOf, reasons: missed });
  }
  return mkItem(rule, { status: 'NEEDS_REVIEW', source: 'CATCH_UP', reasons: ['UNKNOWN_HISTORY_VET_REVIEW', ...missed] });
}

export function runDewormEngine(input: DewormEngineInput): DewormEngineOutput {
  const { subject, asOfKey } = input;
  const base = { engineVersion: DEWORM_ENGINE_VERSION, asOfKey };

  if (subject.groupResolution === 'SCHEDULE_UNAVAILABLE') return { ...base, blocker: 'SCHEDULE_UNAVAILABLE', items: [] };
  if (subject.groupResolution === 'NEEDS_SELECTION' || !subject.groupCode) return { ...base, blocker: 'GROUP_NOT_RESOLVED', items: [] };

  const applicable = input.rules.filter((r) => r.content.groupCodes.includes(subject.groupCode as string));

  const byTarget = new Map<string, DewormEngineRule[]>();
  for (const r of applicable) {
    if (sexApplies(r.content.sex, subject.sex) === 'NO') continue;
    byTarget.set(r.targetCode, [...(byTarget.get(r.targetCode) ?? []), r]);
  }

  const items: DewormEngineItem[] = [];
  for (const [targetCode, rs] of byTarget) {
    const first = rs[0];
    if (!first) continue;
    if (rs.length > 1) {
      items.push(
        mkItem(first, { status: 'CONFLICT', source: 'SCHEDULE', ruleVersionId: null, ruleCode: rs.map((r) => r.ruleCode).join('+'), targetCode, reasons: ['CONFLICTING_RULES'] }),
      );
      continue;
    }
    const item = evaluateRule(first, subject, input.historyDeclaration, input.events, input.latestWeight, asOfKey, input.newAnimalWaitDays ?? NEW_ANIMAL_WAIT_DAYS);
    if (item) items.push(item);
  }

  items.sort((a, b) => {
    const ak = a.dueOnKey ?? '9999-99-99';
    const bk = b.dueOnKey ?? '9999-99-99';
    return ak < bk ? -1 : ak > bk ? 1 : a.targetCode.localeCompare(b.targetCode);
  });
  return { ...base, blocker: null, items };
}

/** Whole days an item is late (0 if not overdue). */
export function dewormOverdueDays(item: DewormEngineItem, asOfKey: DateKey): number {
  if (item.status !== 'OVERDUE' || !item.windowEndKey) return 0;
  return Math.max(0, diffDays(item.windowEndKey, asOfKey) ?? 0);
}
