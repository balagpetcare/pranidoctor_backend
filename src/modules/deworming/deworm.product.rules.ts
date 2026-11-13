/** Pure helpers for deworming products: eligibility and the withdrawal mapping used by the safety checks. */
import type { DateKey } from '../vaccination/flock-age.rules.js';
import type { ProductWithdrawal, WithdrawalValue } from './deworming.safety.js';

export interface DewormProductRow {
  verification: 'UNVERIFIED' | 'VERIFIED' | 'WITHDRAWN';
  isActive: boolean;
  registrationExpiryKey: DateKey | null;
  targetCodes: string[];
  groupCodes: string[];
  meatDays: number | null;
  meatProhibited: boolean;
  milkHours: number | null;
  milkProhibited: boolean;
  eggDays: number | null;
  eggProhibited: boolean;
}

export type ProductEligibility = 'OK' | 'NOT_VERIFIED' | 'INACTIVE' | 'REGISTRATION_EXPIRED' | 'TARGET_MISMATCH' | 'GROUP_MISMATCH';

/** A product may be offered/attached only when verified, active, in-date and registered for this target + group. */
export function productEligibility(p: DewormProductRow, ctx: { targetCode: string; groupCode: string | null; todayKey: DateKey }): ProductEligibility {
  if (p.verification !== 'VERIFIED') return 'NOT_VERIFIED';
  if (!p.isActive) return 'INACTIVE';
  if (!p.registrationExpiryKey || p.registrationExpiryKey < ctx.todayKey) return 'REGISTRATION_EXPIRED';
  if (!p.targetCodes.includes(ctx.targetCode)) return 'TARGET_MISMATCH';
  if (!ctx.groupCode || !p.groupCodes.includes(ctx.groupCode)) return 'GROUP_MISMATCH';
  return 'OK';
}

export const PRODUCT_ELIGIBILITY_BN: Record<Exclude<ProductEligibility, 'OK'>, string> = {
  NOT_VERIFIED: 'প্রোডাক্টটি এখনো যাচাই হয়নি।',
  INACTIVE: 'প্রোডাক্টটি নিষ্ক্রিয়।',
  REGISTRATION_EXPIRED: 'প্রোডাক্টের নিবন্ধনের মেয়াদ শেষ।',
  TARGET_MISMATCH: 'এই কৃমির ধরনের জন্য প্রোডাক্টটি নিবন্ধিত নয়।',
  GROUP_MISMATCH: 'এই গ্রুপের জন্য প্রোডাক্টটি নিবন্ধিত নয়।',
};

const val = (n: number | null, prohibited: boolean): WithdrawalValue => (prohibited ? 'PROHIBITED' : n);

/** null days stay null (unknown) — never coerced to 0. A prohibited flag wins over a number. */
export function toProductWithdrawal(p: Pick<DewormProductRow, 'meatDays' | 'meatProhibited' | 'milkHours' | 'milkProhibited' | 'eggDays' | 'eggProhibited'>): ProductWithdrawal {
  return { meatDays: val(p.meatDays, p.meatProhibited), milkHours: val(p.milkHours, p.milkProhibited), eggDays: val(p.eggDays, p.eggProhibited) };
}

export function validateWithdrawalInput(p: Pick<DewormProductRow, 'meatDays' | 'milkHours' | 'eggDays'>): string | null {
  for (const n of [p.meatDays, p.milkHours, p.eggDays]) {
    if (n !== null && (!Number.isInteger(n) || n < 0 || n > 3650)) return 'অপেক্ষার সময় (withdrawal) ০ বা তার বেশি পূর্ণসংখ্যা হতে হবে।';
  }
  return null;
}
