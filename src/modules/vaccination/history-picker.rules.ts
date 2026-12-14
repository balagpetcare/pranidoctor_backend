/**
 * Pure rules for the "what was already given" picker (vaccines and dewormers).
 *
 * The farmer rarely knows exact dates, so the app offers a few "how long ago" buckets. A bucket is stored as
 * an APPROXIMATE date (precision flag kept on the record), never as an exact one. Nothing here is a clinical
 * number: the buckets only translate a rough memory into a calendar day.
 */
import { addDays, type DateKey } from './flock-age.rules.js';

/** Rough "how long ago" answers the farmer can pick. */
export type WhenBucket = 'LAST_MONTH' | 'M1_3' | 'M3_6' | 'M6_12' | 'OVER_12';

export const WHEN_BUCKETS: readonly WhenBucket[] = ['LAST_MONTH', 'M1_3', 'M3_6', 'M6_12', 'OVER_12'];

/** Middle of each bucket, in days before today (input translation only; precision is recorded as APPROX). */
const BUCKET_DAYS_AGO: Record<WhenBucket, number> = {
  LAST_MONTH: 15,
  M1_3: 60,
  M3_6: 135,
  M6_12: 270,
  OVER_12: 450,
};

export const isWhenBucket = (v: unknown): v is WhenBucket => typeof v === 'string' && (WHEN_BUCKETS as readonly string[]).includes(v);

/**
 * Calendar day for a bucket. Never earlier than the animal's birth day (when known) and never in the future.
 * Returns null only when `today` is not a valid key.
 */
export function approxDateKey(bucket: WhenBucket, today: DateKey, birthKey: DateKey | null): DateKey | null {
  const d = addDays(today, -BUCKET_DAYS_AGO[bucket]);
  if (d === null) return null;
  if (birthKey && d < birthKey) return birthKey <= today ? birthKey : today;
  return d;
}

export type PickerAnswer = 'GIVEN' | 'NOT_GIVEN' | 'UNKNOWN';

export type Declaration = 'NONE_GIVEN' | 'SOME_GIVEN' | 'UNKNOWN';

/**
 * Whole-animal declaration implied by the picker.
 *  - anything given (now, or recorded earlier) → SOME_GIVEN
 *  - every listed item answered "not given" → NONE_GIVEN
 *  - otherwise unknown. Unanswered items are never read as "not given".
 */
export function deriveDeclaration(answers: readonly PickerAnswer[], totalListed: number, existingEventCount: number): Declaration {
  if (existingEventCount > 0 || answers.includes('GIVEN')) return 'SOME_GIVEN';
  if (totalListed > 0 && answers.length >= totalListed && answers.every((a) => a === 'NOT_GIVEN')) return 'NONE_GIVEN';
  return 'UNKNOWN';
}

/** Owner-typed names are optional, trimmed, single-spaced and capped. */
export function cleanTypedName(v: unknown, max = 80): string | null {
  if (typeof v !== 'string') return null;
  const s = v.replace(/\s+/g, ' ').trim();
  return s ? s.slice(0, max) : null;
}
