/**
 * Flock timing rules (pure, no I/O).
 *
 * The farmer tells us the CHICK AGE (in days) on the day the chicks were brought to the farm.
 * Flock age today = ageAtPlacementDays + days since placement. Hatch date is derived, never asked.
 * All "days" are calendar days on the Asia/Dhaka calendar (time-of-day independent).
 */
import { dhakaParts } from '../service-flow/schedule.rules.js';

/** "YYYY-MM-DD" */
export type DateKey = string;

const DAY_MS = 86_400_000;

/** Sanity bounds for input validation only — NOT clinical limits. */
export const FLOCK_LIMITS = {
  maxQuantity: 1_000_000,
  maxAgeAtPlacementDays: 3650,
  maxBackdateDays: 3650,
} as const;

export function dayNumber(key: DateKey): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const t = Date.UTC(y, mo - 1, d);
  const back = new Date(t);
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d) return null;
  return Math.round(t / DAY_MS);
}

export function keyFromDayNumber(n: number): DateKey {
  const t = new Date(n * DAY_MS);
  const y = t.getUTCFullYear();
  const m = String(t.getUTCMonth() + 1).padStart(2, '0');
  const d = String(t.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addDays(key: DateKey, days: number): DateKey | null {
  const n = dayNumber(key);
  return n === null ? null : keyFromDayNumber(n + days);
}

/** Whole days from `from` to `to` (to − from). null when either key is invalid. */
export function diffDays(from: DateKey, to: DateKey): number | null {
  const a = dayNumber(from);
  const b = dayNumber(to);
  return a === null || b === null ? null : b - a;
}

/** Today on the Dhaka calendar. */
export function todayKey(now: Date = new Date()): DateKey {
  return dhakaParts(now).dateKey;
}

/** Postgres `@db.Date` values come back as UTC midnight — read the UTC calendar date. */
export function keyFromDbDate(d: Date): DateKey {
  return d.toISOString().slice(0, 10);
}

/** A real instant (e.g. a timestamp column) → Dhaka calendar date. */
export function keyFromInstant(d: Date): DateKey {
  return dhakaParts(d).dateKey;
}

export type FlockTiming = {
  placementKey: DateKey;
  hatchKey: DateKey;
  ageAtPlacementDays: number;
  daysSincePlacement: number;
  ageDays: number;
};

/** null when the date is invalid or `asOf` is before the placement day. */
export function computeFlockTiming(
  input: { placementKey: DateKey; ageAtPlacementDays: number },
  asOfKey: DateKey,
): FlockTiming | null {
  const since = diffDays(input.placementKey, asOfKey);
  if (since === null || since < 0) return null;
  if (!Number.isInteger(input.ageAtPlacementDays) || input.ageAtPlacementDays < 0) return null;
  const hatchKey = addDays(input.placementKey, -input.ageAtPlacementDays);
  if (hatchKey === null) return null;
  return {
    placementKey: input.placementKey,
    hatchKey,
    ageAtPlacementDays: input.ageAtPlacementDays,
    daysSincePlacement: since,
    ageDays: input.ageAtPlacementDays + since,
  };
}

export type FlockIssueCode =
  | 'QUANTITY_INVALID'
  | 'QUANTITY_TOO_LARGE'
  | 'PLACEMENT_DATE_INVALID'
  | 'PLACEMENT_DATE_FUTURE'
  | 'PLACEMENT_DATE_TOO_OLD'
  | 'AGE_INVALID'
  | 'AGE_TOO_LARGE';

export type FlockIssue = { field: 'quantity' | 'placementDate' | 'ageAtPlacementDays'; code: FlockIssueCode; messageBn: string };

export function validateFlockInput(
  input: { quantity: unknown; placementDate: unknown; ageAtPlacementDays: unknown },
  today: DateKey,
): { ok: true; quantity: number; placementKey: DateKey; ageAtPlacementDays: number } | { ok: false; issues: FlockIssue[] } {
  const issues: FlockIssue[] = [];

  const q = input.quantity;
  if (typeof q !== 'number' || !Number.isInteger(q) || q < 1) {
    issues.push({ field: 'quantity', code: 'QUANTITY_INVALID', messageBn: 'সংখ্যা কমপক্ষে ১ হতে হবে (পূর্ণসংখ্যা)।' });
  } else if (q > FLOCK_LIMITS.maxQuantity) {
    issues.push({ field: 'quantity', code: 'QUANTITY_TOO_LARGE', messageBn: 'সংখ্যা অস্বাভাবিক বেশি; আবার দেখুন।' });
  }

  const pk = input.placementDate;
  const pn = typeof pk === 'string' ? dayNumber(pk) : null;
  if (typeof pk !== 'string' || pn === null) {
    issues.push({ field: 'placementDate', code: 'PLACEMENT_DATE_INVALID', messageBn: 'বাচ্চা তোলার তারিখ সঠিক নয়।' });
  } else {
    const since = diffDays(pk, today);
    if (since !== null && since < 0) {
      issues.push({ field: 'placementDate', code: 'PLACEMENT_DATE_FUTURE', messageBn: 'বাচ্চা তোলার তারিখ ভবিষ্যতের হতে পারে না।' });
    } else if (since !== null && since > FLOCK_LIMITS.maxBackdateDays) {
      issues.push({ field: 'placementDate', code: 'PLACEMENT_DATE_TOO_OLD', messageBn: 'বাচ্চা তোলার তারিখ অনেক পুরোনো; আবার দেখুন।' });
    }
  }

  const a = input.ageAtPlacementDays;
  if (typeof a !== 'number' || !Number.isInteger(a) || a < 0) {
    issues.push({ field: 'ageAtPlacementDays', code: 'AGE_INVALID', messageBn: 'বাচ্চার বয়স (দিন) ০ বা তার বেশি পূর্ণসংখ্যা হতে হবে।' });
  } else if (a > FLOCK_LIMITS.maxAgeAtPlacementDays) {
    issues.push({ field: 'ageAtPlacementDays', code: 'AGE_TOO_LARGE', messageBn: 'বাচ্চার বয়স অস্বাভাবিক বেশি; আবার দেখুন।' });
  }

  if (issues.length > 0) return { ok: false, issues };
  return { ok: true, quantity: q as number, placementKey: pk as string, ageAtPlacementDays: a as number };
}
