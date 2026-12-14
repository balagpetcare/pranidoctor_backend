/**
 * Hard safety window for deworming in pregnancy (pure, no I/O).
 *  - first NO_DEWORM_EARLY_DAYS after conception → never offer a dewormer
 *  - last NO_DEWORM_LATE_DAYS before the due date (and after it, until the owner updates) → never offer
 * Only the middle part is open, and there the product's MID policy decides.
 * Conception date is estimated from "which month of pregnancy" the owner gave; unknown → treated as closed (fail-safe).
 */
import { addDays, diffDays, type DateKey } from '../vaccination/flock-age.rules.js';

export const NO_DEWORM_EARLY_DAYS = 45;
export const NO_DEWORM_LATE_DAYS = 45;

/** Typical gestation length by engine species code. Unlisted species → null (window cannot be computed → closed). */
const GESTATION_DAYS: Record<string, number> = { CATTLE: 283, BUFFALO: 310, GOAT: 150, SHEEP: 150 };
export const gestationDaysOf = (speciesCode: string | null): number | null => (speciesCode ? (GESTATION_DAYS[speciesCode] ?? null) : null);

export type PregnancyWindow =
  | { open: false; reason: 'DATE_UNKNOWN' | 'EARLY' | 'LATE' | 'PAST_DUE'; resumeOnKey: DateKey | null; dueOnKey: DateKey | null }
  | { open: true; stage: 'MID'; dueOnKey: DateKey; closesOnKey: DateKey };

export function pregnancyWindow(conceptionKey: DateKey | null, speciesCode: string | null, asOf: DateKey): PregnancyWindow {
  const gest = gestationDaysOf(speciesCode);
  if (!conceptionKey || gest === null) return { open: false, reason: 'DATE_UNKNOWN', resumeOnKey: null, dueOnKey: null };
  const days = diffDays(conceptionKey, asOf);
  const dueOn = addDays(conceptionKey, gest);
  if (days === null || dueOn === null) return { open: false, reason: 'DATE_UNKNOWN', resumeOnKey: null, dueOnKey: null };
  if (days < NO_DEWORM_EARLY_DAYS) return { open: false, reason: 'EARLY', resumeOnKey: addDays(conceptionKey, NO_DEWORM_EARLY_DAYS), dueOnKey: dueOn };
  if (days > gest) return { open: false, reason: 'PAST_DUE', resumeOnKey: null, dueOnKey: dueOn };
  if (days >= gest - NO_DEWORM_LATE_DAYS) return { open: false, reason: 'LATE', resumeOnKey: null, dueOnKey: dueOn };
  return { open: true, stage: 'MID', dueOnKey: dueOn, closesOnKey: addDays(conceptionKey, gest - NO_DEWORM_LATE_DAYS) ?? dueOn };
}

/** "N-th month of pregnancy" (1..10) → estimated conception day, taking the middle of that month. */
export function conceptionFromMonth(month: number, answeredOnKey: DateKey): DateKey | null {
  if (!Number.isInteger(month) || month < 1 || month > 10) return null;
  return addDays(answeredOnKey, -((month - 1) * 30 + 15));
}

/** A new animal's first dewormer waits at least this many days after registration. */
export const NEW_ANIMAL_WAIT_DAYS = 3;
