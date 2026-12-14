/**
 * Concentrate lock: after a ration starts, its concentrate (grain, cake, bran, compound feed) cannot be swapped for
 * LOCK_DAYS days - swapping feeds too early upsets the rumen (acidosis, bloat). Pure rules, no database.
 *
 * Ways past the lock:
 *   - EMERGENCY: the farmer states a reason (feed not available / animal unwell / bloat or loose dung). Allowed, recorded.
 *   - a specialist (vet / nutritionist) releases the lock for that animal (stored on the plan as `meta.lockReleased`).
 *
 * DRAFT: LOCK_DAYS is a practice default the veterinarian must confirm.
 */
import { ROUGHAGE_CLASSES } from './types.js';

export const LOCK_DAYS = 15;

export const EMERGENCY_REASONS = {
  NOT_AVAILABLE: 'এই খাবার পাওয়া যাচ্ছে না',
  ANIMAL_SICK: 'পশু অসুস্থ',
  BLOAT_OR_LOOSE_DUNG: 'পেট ফোলা বা গোবর পাতলা',
  OTHER: 'অন্য কারণ',
} as const;
export type EmergencyReason = keyof typeof EMERGENCY_REASONS;
export const EMERGENCY_REASON_CODES = Object.keys(EMERGENCY_REASONS) as [EmergencyReason, ...EmergencyReason[]];

export interface LockLine {
  code: string;
  klass?: string | undefined;
}

/** Sorted codes of the concentrate lines (everything that is not roughage). */
export function concentrateCodes(lines: LockLine[]): string[] {
  return [...new Set(lines.filter((l) => l.klass !== undefined && !(ROUGHAGE_CLASSES as readonly string[]).includes(l.klass)).map((l) => l.code))].sort();
}

export interface LockState {
  /** Locked right now (a plan started less than LOCK_DAYS ago and not released). */
  locked: boolean;
  lockedUntil: string | null;
  daysLeft: number;
  releasedBySpecialist: boolean;
}

export function lockState(prev: { validFrom: Date; releasedBySpecialist?: boolean } | null, now: Date = new Date(), lockDays: number = LOCK_DAYS): LockState {
  if (!prev) return { locked: false, lockedUntil: null, daysLeft: 0, releasedBySpecialist: false };
  const until = new Date(prev.validFrom.getTime() + lockDays * 86_400_000);
  const left = Math.max(0, Math.ceil((until.getTime() - now.getTime()) / 86_400_000));
  const locked = left > 0 && !prev.releasedBySpecialist;
  return { locked, lockedUntil: until.toISOString(), daysLeft: locked ? left : 0, releasedBySpecialist: !!prev.releasedBySpecialist };
}

export type LockDecision =
  | { ok: true; emergency: boolean }
  | { ok: false; code: 'RATION_LOCKED' | 'EMERGENCY_REASON_NEEDED'; daysLeft: number; lockedUntil: string | null; messageBn: string };

export interface LockCheckInput {
  prev: { validFrom: Date; lines: LockLine[]; releasedBySpecialist?: boolean } | null;
  nextLines: LockLine[];
  now: Date;
  emergency?: { reason: EmergencyReason; noteBn?: string | undefined } | undefined;
}

/** Only a change of the concentrate set counts; quantities moving with the animal's weight never trip the lock. */
export function checkConcentrateLock(i: LockCheckInput): LockDecision {
  if (!i.prev) return { ok: true, emergency: false };
  const st = lockState(i.prev, i.now);
  if (!st.locked) return { ok: true, emergency: false };
  const a = concentrateCodes(i.prev.lines).join('|');
  const b = concentrateCodes(i.nextLines).join('|');
  if (a === b) return { ok: true, emergency: false };
  if (!i.emergency) {
    return {
      ok: false,
      code: 'RATION_LOCKED',
      daysLeft: st.daysLeft,
      lockedUntil: st.lockedUntil,
      messageBn: `এই রেশনের দানাদার আর ${st.daysLeft} দিন বদলানো যাবে না — প্রথম দিনগুলোতে হঠাৎ খাবার বদলালে পেটের সমস্যা হয়। খুব জরুরি হলে কারণ জানিয়ে বদলাতে পারেন।`,
    };
  }
  if (i.emergency.reason === 'OTHER' && (i.emergency.noteBn ?? '').trim().length < 5) {
    return { ok: false, code: 'EMERGENCY_REASON_NEEDED', daysLeft: st.daysLeft, lockedUntil: st.lockedUntil, messageBn: '"অন্য কারণ" বেছে থাকলে সংক্ষেপে কারণটি লিখুন।' };
  }
  return { ok: true, emergency: true };
}
