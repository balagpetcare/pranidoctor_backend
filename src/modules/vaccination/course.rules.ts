/**
 * Course projection (pure): after the dose that is due now, which doses and boosters follow, and at what age.
 *
 * The engine only emits the NEXT dose per disease. This file reads the rule's own dose offsets and recurring interval
 * (data a vet approved) and lays the rest of the course out from the date the next dose is planned. No clinical number
 * lives here; every day count comes from the rule. Dates are estimates: each later dose really counts from the day the
 * earlier one is given, so the app says so.
 */
import { addDays, diffDays, type DateKey } from './flock-age.rules.js';

export interface CourseRule {
  doses: Array<{ doseNo: number; offsetDays: number | null; graceDays: number }>;
  recurringIntervalDays: number | null;
  recurringGraceDays: number | null;
}

export interface CourseStep {
  kind: 'DOSE' | 'REPEAT';
  doseNo: number;
  dueOnKey: DateKey;
  windowEndKey: DateKey;
  /** Animal's age (days) on the due date; null when the age is unknown. */
  ageAtDueDays: number | null;
}

export interface CourseView {
  /** The steps AFTER the item itself, in order. */
  steps: CourseStep[];
  /** After the last step the booster repeats every this many days (null = no repeat). */
  repeatEveryDays: number | null;
  /** True when the item itself is a booster (series already complete). */
  isRepeating: boolean;
}

export const EMPTY_COURSE: CourseView = { steps: [], repeatEveryDays: null, isRepeating: false };

export function ageOn(ageDaysToday: number | null, today: DateKey, day: DateKey): number | null {
  if (ageDaysToday === null) return null;
  const d = diffDays(today, day);
  return d === null ? null : Math.max(ageDaysToday + d, 0);
}

export function projectCourse(
  rule: CourseRule,
  item: { doseNo: number | null; source: 'SCHEDULE' | 'BOOSTER' | 'CATCH_UP' | string; plannedOnKey: DateKey },
  ageDaysToday: number | null,
  today: DateKey,
): CourseView {
  const steps: CourseStep[] = [];
  const grace = rule.recurringGraceDays ?? 0;
  const push = (kind: CourseStep['kind'], doseNo: number, due: DateKey | null, end: DateKey | null) => {
    if (due === null || end === null) return false;
    steps.push({ kind, doseNo, dueOnKey: due, windowEndKey: end, ageAtDueDays: ageOn(ageDaysToday, today, due) });
    return true;
  };

  let prev: DateKey = item.plannedOnKey;
  const isBooster = item.source === 'BOOSTER' || (item.doseNo !== null && item.doseNo > rule.doses.length);
  if (!isBooster) {
    const n = item.doseNo ?? 1;
    for (let k = n + 1; k <= rule.doses.length; k++) {
      const d = rule.doses[k - 1];
      if (!d || d.offsetDays === null) break;
      const due = addDays(prev, d.offsetDays);
      if (!push('DOSE', k, due, due ? addDays(due, d.graceDays) : null) || due === null) break;
      prev = due;
    }
  }
  if (rule.recurringIntervalDays !== null) {
    const due = addDays(prev, rule.recurringIntervalDays);
    push('REPEAT', isBooster ? (item.doseNo ?? rule.doses.length + 1) + 1 : rule.doses.length + 1, due, due ? addDays(due, grace) : null);
  }
  return { steps, repeatEveryDays: rule.recurringIntervalDays, isRepeating: isBooster };
}
