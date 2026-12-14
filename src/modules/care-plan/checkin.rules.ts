/**
 * Daily check-in ("আজ কেমন আছে?") — pure rules.
 *
 * The owner reports the animal's condition in one tap: WELL / LESS_APPETITE / SICK, optionally with the signs
 * they see. The care plan uses the latest fresh report as the animal's health signal for the coordinator
 * (a sick or off-feed animal gets no vaccination/deworming task until it is reported well again).
 *
 * Nothing here diagnoses. The texts are general husbandry guidance; the two numbers (how long a report stays
 * "fresh", after how many hours the farmer is told to see a doctor) are POLICY values — data a veterinarian
 * confirms, not clinical constants.
 */
import { diffDays, type DateKey } from '../vaccination/flock-age.rules.js';

export const CHECKIN_STATUSES = ['WELL', 'LESS_APPETITE', 'SICK'] as const;
export type CheckinStatus = (typeof CHECKIN_STATUSES)[number];

/** Signs the owner can tick. Codes are stable; labels are shown by the app. */
export const CHECKIN_SIGNS = ['NOT_EATING', 'NO_RUMINATION', 'FEVER', 'LOOSE_DUNG', 'LIMPING', 'MILK_DROP', 'DISCHARGE', 'BLOATED'] as const;
export type CheckinSign = (typeof CHECKIN_SIGNS)[number];

export interface CheckinPolicy {
  /** A report older than this many days says nothing about today's health. */
  freshDays: number;
  /** Shown to the farmer: "if not better within N hours, see a doctor". Vet to confirm. */
  escalateAfterHours: number;
}

export const DEFAULT_CHECKIN_POLICY: CheckinPolicy = { freshDays: 2, escalateAfterHours: 24 };

/** What the coordinator sees. WATCH = off-feed/unwell but not reported sick. */
export type HealthSignal = 'UNKNOWN' | 'WELL' | 'WATCH' | 'SICK';

export interface CheckinInput {
  status: CheckinStatus;
  signs: CheckinSign[];
  note: string | null;
}

export type AdviceLevel = 'NONE' | 'WATCH' | 'DOCTOR';

export interface CheckinAdvice {
  level: AdviceLevel;
  titleBn: string;
  bodyBn: string | null;
}

const BN_DIGITS = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];
export const toBnDigits = (n: number): string => String(n).replace(/\d/g, (d) => BN_DIGITS[Number(d)] ?? d);

const isStatus = (s: unknown): s is CheckinStatus => typeof s === 'string' && (CHECKIN_STATUSES as readonly string[]).includes(s);
const isSign = (s: unknown): s is CheckinSign => typeof s === 'string' && (CHECKIN_SIGNS as readonly string[]).includes(s);

/** Cleans owner input: unknown status → null; unknown/duplicate signs dropped; WELL never carries signs. */
export function normalizeCheckin(raw: { status?: unknown; signs?: unknown; note?: unknown }): CheckinInput | null {
  if (!isStatus(raw.status)) return null;
  const status = raw.status;
  const signs: CheckinSign[] = [];
  if (status !== 'WELL' && Array.isArray(raw.signs)) {
    for (const s of raw.signs) if (isSign(s) && !signs.includes(s)) signs.push(s);
  }
  const note = typeof raw.note === 'string' && raw.note.trim() !== '' ? raw.note.trim().slice(0, 300) : null;
  return { status, signs, note };
}

export function adviceFor(status: CheckinStatus, policy: CheckinPolicy = DEFAULT_CHECKIN_POLICY): CheckinAdvice {
  switch (status) {
    case 'WELL':
      return { level: 'NONE', titleBn: 'আজ ভালো আছে', bodyBn: null };
    case 'LESS_APPETITE':
      return {
        level: 'WATCH',
        titleBn: 'আজ নজরে রাখুন',
        bodyBn: `পরিষ্কার পানি দিন, ছায়ায় রাখুন, তাজা খাবার সামনে রাখুন। ${toBnDigits(policy.escalateAfterHours)} ঘণ্টার মধ্যে ভালো না হলে ডাক্তার দেখান।`,
      };
    case 'SICK':
      return {
        level: 'DOCTOR',
        titleBn: 'ডাক্তারকে জানান',
        bodyBn: 'গরুটির অবস্থা ভালো মনে হচ্ছে না। ডাক্তারের সঙ্গে কথা বলুন। দাঁড়াতে না পারলে বা শ্বাসকষ্ট হলে এখনই ডাক্তার ডাকুন।',
      };
  }
}

/** The health signal the coordinator uses: the latest report, if it is still fresh. Never guesses "well". */
export function healthSignalFrom(latest: { dayKey: DateKey; status: string } | null, today: DateKey, policy: CheckinPolicy = DEFAULT_CHECKIN_POLICY): HealthSignal {
  if (!latest || !isStatus(latest.status)) return 'UNKNOWN';
  const age = diffDays(latest.dayKey, today);
  if (age === null || age < 0 || age > policy.freshDays) return 'UNKNOWN';
  switch (latest.status) {
    case 'WELL':
      return 'WELL';
    case 'LESS_APPETITE':
      return 'WATCH';
    case 'SICK':
      return 'SICK';
  }
}
