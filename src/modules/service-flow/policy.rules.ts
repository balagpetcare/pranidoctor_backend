/**
 * "সেবা ও পেমেন্ট নীতি" — admin-editable rules for prepayment, fees and timers.
 * Pure: no database. The service layer stores the validated policy in `Setting`.
 */

import { BIRD_SPECIES_CODES, isBirdSpecies } from './bird-species.catalog.js';

export type PolicyMode = 'ONLINE_CONSULTATION' | 'HOME_VISIT' | 'CLINIC_VISIT' | 'EMERGENCY_CALL' | 'EMERGENCY_HOME';
export type SpeciesGroup = 'pet' | 'livestock';

export type PrepayRule =
  | { type: 'NONE' }
  /** Customer picks: pay online in full, or pay cash to the provider. */
  | { type: 'OPTIONAL' }
  | { type: 'PERCENT'; percent: number }
  | { type: 'FULL' };

export interface PaymentPolicy {
  processingPct: number;
  platformPct: number;
  /** processingPct + platformPct may never exceed this. */
  totalCapPct: number;
  prepay: Record<PolicyMode, Record<SpeciesGroup, PrepayRule>>;
  confirmMinutes: { emergency: number; instant: number };
  /** Hard ceiling for any confirm timer. */
  maxConfirmMinutes: number;
  locationIntervalSec: number;
  heartbeatStaleSec: number;
  /** Choices shown when a provider switches OFF; 0 = until switched on again. */
  offlineOptionsMin: number[];
  trailRetentionDays: number;
  otpTtlHours: number;
  slotMinutes: number;
  bookingHorizonDays: number;
  minLeadMinutes: number;
  emergencyRadiiKm: number[];
}

export const POLICY_MODES: readonly PolicyMode[] = [
  'ONLINE_CONSULTATION',
  'HOME_VISIT',
  'CLINIC_VISIT',
  'EMERGENCY_CALL',
  'EMERGENCY_HOME',
];

export const DEFAULT_POLICY: Readonly<PaymentPolicy> = Object.freeze({
  processingPct: 5,
  platformPct: 20,
  totalCapPct: 25,
  prepay: {
    ONLINE_CONSULTATION: { pet: { type: 'FULL' }, livestock: { type: 'FULL' } },
    HOME_VISIT: { pet: { type: 'FULL' }, livestock: { type: 'OPTIONAL' } },
    CLINIC_VISIT: { pet: { type: 'OPTIONAL' }, livestock: { type: 'OPTIONAL' } },
    EMERGENCY_CALL: { pet: { type: 'FULL' }, livestock: { type: 'FULL' } },
    EMERGENCY_HOME: { pet: { type: 'PERCENT', percent: 50 }, livestock: { type: 'NONE' } },
  },
  confirmMinutes: { emergency: 10, instant: 15 },
  maxConfirmMinutes: 15,
  locationIntervalSec: 10,
  // Single source of truth for presence: a provider is shown offline this long after the last
  // heartbeat. The app heartbeat interval (heartbeatIntervalSec) derives from this (≈ 1/3).
  heartbeatStaleSec: 90,
  offlineOptionsMin: [30, 60, 120, 0],
  trailRetentionDays: 14,
  otpTtlHours: 72,
  slotMinutes: 30,
  bookingHorizonDays: 14,
  minLeadMinutes: 60,
  emergencyRadiiKm: [0.5, 1.5, 2, 5, 10],
} as PaymentPolicy);

const PET_SPECIES = ['cat', 'dog', 'rabbit', 'bird', 'reptile', 'other_pet', ...BIRD_SPECIES_CODES] as const;

export function speciesGroup(species: string): SpeciesGroup {
  return (PET_SPECIES as readonly string[]).includes(species) ? 'pet' : 'livestock';
}

/** Species a customer can name when booking. */
export const BOOKING_SPECIES = ['cow', 'goat', 'hen', 'duck', 'cat', 'dog', 'rabbit', 'bird', 'reptile', 'other_pet', ...BIRD_SPECIES_CODES] as const;
export type BookingSpecies = (typeof BOOKING_SPECIES)[number];

/** Gigs store booking codes ('cat', 'hen'); the animal catalog uses its own ('CAT', 'CHICKEN').
 *  Accepts either form and returns the booking code, or null when it names no bookable species. */
export function bookingSpeciesOfCode(code: string): BookingSpecies | null {
  const lower = code.trim().toLowerCase();
  const value = lower === 'chicken' ? 'hen' : lower === 'pet_bird' ? 'bird' : lower;
  return (BOOKING_SPECIES as readonly string[]).includes(value) ? value as BookingSpecies : null;
}

/** Animal-catalog code of a booking code, used when a client sends 'hen' instead of 'CHICKEN'. */
export function catalogCodeOfSpecies(species: BookingSpecies): string {
  return species === 'hen' ? 'CHICKEN' : species === 'bird' ? 'PET_BIRD' : isBirdSpecies(species) ? species : species.toUpperCase();
}

/** Legacy group codes stored on offerings before the fine-grained redesign (3.1).
 *  They are NOT bookable catalog species and must never surface in discovery or booking. */
export const GROUP_CODE_SPECIES = ['cattle_goat', 'poultry_duck', 'pet'] as const;
export type GroupCode = (typeof GROUP_CODE_SPECIES)[number];

export function isGroupCode(value: string): value is GroupCode {
  return (GROUP_CODE_SPECIES as readonly string[]).includes(value);
}

/** Keys that must all be present in a doctor's `allowedSpecies` to treat this species. */
export function competencyKeys(species: string): string[] {
  switch (species) {
    case 'cow':
    case 'goat':
      return ['cattle_goat'];
    case 'hen':
    case 'duck':
      return ['poultry_duck'];
    case 'cat':
    case 'dog':
    case 'rabbit':
    case 'bird':
    case 'reptile':
    case 'other_pet':
      return ['pet', species];
    default:
      return isBirdSpecies(species) ? ['pet', species] : ['__unknown__'];
  }
}

export function canTreat(allowedSpecies: readonly string[], species: string): boolean {
  return competencyKeys(species).every((k) => allowedSpecies.includes(k));
}

/**
 * A gig covers a species when it targets the species' group; if it also names specific pet species
 * (e.g. ['pet','cat']) only those are covered. Fine-grained-only arrays (design 3.1, e.g. ['cat'])
 * match their exact species directly.
 */
export function offeringCoversSpecies(offeringSpecies: readonly string[], species: string): boolean {
  if (offeringSpecies.includes(species)) return true;
  const keys = competencyKeys(species);
  const group = keys[0]!;
  if (isBirdSpecies(species)) {
    const namedBirds = offeringSpecies.filter(isBirdSpecies);
    return namedBirds.length ? namedBirds.includes(species) : offeringSpecies.includes('bird') || offeringSpecies.includes(group);
  }
  const petSubs = offeringSpecies.filter((s) => (PET_SPECIES as readonly string[]).includes(s));
  if (group === 'pet') {
    if (petSubs.length > 0) return petSubs.includes(species);
    return offeringSpecies.includes('pet');
  }
  return offeringSpecies.includes(group);
}

/** Unpaid prepaid bookings hold their slot only this long. */
export const UNPAID_HOLD_MINUTES = 15;

const round2 = (n: number): number => Math.round(n * 100) / 100;
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function cloneDefault(): PaymentPolicy {
  return JSON.parse(JSON.stringify(DEFAULT_POLICY)) as PaymentPolicy;
}

function readRule(v: unknown): PrepayRule | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as { type?: unknown; percent?: unknown };
  if (o.type === 'NONE' || o.type === 'OPTIONAL' || o.type === 'FULL') return { type: o.type };
  if (o.type === 'PERCENT' && isNum(o.percent) && o.percent > 0 && o.percent < 100) {
    return { type: 'PERCENT', percent: round2(o.percent) };
  }
  return null;
}

export type PolicyCheck = { ok: true; policy: PaymentPolicy } | { ok: false; message: string };

/** Validates a full or partial policy; missing parts keep their current/default value. */
export function checkPolicy(raw: unknown, base: PaymentPolicy = cloneDefault()): PolicyCheck {
  if (raw == null) return { ok: true, policy: base };
  if (typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, message: 'নীতির তথ্য সঠিক নয়।' };
  const r = raw as Record<string, unknown>;
  const p: PaymentPolicy = JSON.parse(JSON.stringify(base)) as PaymentPolicy;

  const pct = (key: 'processingPct' | 'platformPct' | 'totalCapPct', label: string): string | null => {
    if (r[key] === undefined) return null;
    const v = r[key];
    if (!isNum(v) || v < 0 || v > 100) return `${label} ০ থেকে ১০০-এর মধ্যে হতে হবে।`;
    p[key] = round2(v);
    return null;
  };
  const e1 = pct('processingPct', 'প্রসেসিং ফি') ?? pct('platformPct', 'প্ল্যাটফর্ম ফি') ?? pct('totalCapPct', 'মোট ফি সীমা');
  if (e1) return { ok: false, message: e1 };
  if (p.totalCapPct > 50) return { ok: false, message: 'মোট ফি সীমা ৫০%-এর বেশি হতে পারে না।' };
  if (round2(p.processingPct + p.platformPct) > p.totalCapPct) {
    return { ok: false, message: `প্রসেসিং ও প্ল্যাটফর্ম ফির যোগফল ${p.totalCapPct}%-এর বেশি হতে পারে না।` };
  }

  if (r['prepay'] !== undefined) {
    if (!r['prepay'] || typeof r['prepay'] !== 'object') return { ok: false, message: 'আগাম পেমেন্ট নীতি সঠিক নয়।' };
    const pp = r['prepay'] as Record<string, unknown>;
    for (const mode of POLICY_MODES) {
      const m = pp[mode];
      if (m === undefined) continue;
      if (!m || typeof m !== 'object') return { ok: false, message: 'আগাম পেমেন্ট নীতি সঠিক নয়।' };
      for (const g of ['pet', 'livestock'] as const) {
        const v = (m as Record<string, unknown>)[g];
        if (v === undefined) continue;
        const rule = readRule(v);
        if (!rule) return { ok: false, message: 'আগাম পেমেন্টের শতাংশ ০–১০০-এর মধ্যে হতে হবে।' };
        // Online consultation and emergency call are always fully prepaid.
        if ((mode === 'ONLINE_CONSULTATION' || mode === 'EMERGENCY_CALL') && rule.type !== 'FULL') {
          return { ok: false, message: 'অনলাইন কনসালটেশন ও জরুরি কলে পূর্ণ আগাম পেমেন্ট বাধ্যতামূলক।' };
        }
        p.prepay[mode][g] = rule;
      }
    }
  }

  if (r['confirmMinutes'] !== undefined) {
    const c = r['confirmMinutes'] as { emergency?: unknown; instant?: unknown } | null;
    if (!c || typeof c !== 'object') return { ok: false, message: 'কনফার্ম-সময় সঠিক নয়।' };
    for (const k of ['emergency', 'instant'] as const) {
      if (c[k] === undefined) continue;
      const v = c[k];
      if (!isNum(v) || !Number.isInteger(v) || v < 1) return { ok: false, message: 'কনফার্ম-সময় অন্তত ১ মিনিট হতে হবে।' };
      p.confirmMinutes[k] = v;
    }
  }
  if (r['maxConfirmMinutes'] !== undefined) {
    const v = r['maxConfirmMinutes'];
    if (!isNum(v) || !Number.isInteger(v) || v < 1 || v > 30) return { ok: false, message: 'সর্বোচ্চ কনফার্ম-সময় ১–৩০ মিনিটের মধ্যে হতে হবে।' };
    p.maxConfirmMinutes = v;
  }
  if (p.confirmMinutes.emergency > p.maxConfirmMinutes || p.confirmMinutes.instant > p.maxConfirmMinutes) {
    return { ok: false, message: `কনফার্ম-সময় সর্বোচ্চ ${p.maxConfirmMinutes} মিনিটের বেশি হতে পারে না।` };
  }

  const ints: [keyof PaymentPolicy, number, number, string][] = [
    ['locationIntervalSec', 3, 120, 'লোকেশন আপডেটের ব্যবধান ৩–১২০ সেকেন্ড'],
    ['heartbeatStaleSec', 30, 900, 'হার্টবিট সময় ৩০–৯০০ সেকেন্ড'],
    ['trailRetentionDays', 1, 365, 'ট্রেইল সংরক্ষণ ১–৩৬৫ দিন'],
    ['otpTtlHours', 1, 720, 'OTP মেয়াদ ১–৭২০ ঘণ্টা'],
    ['slotMinutes', 10, 240, 'স্লটের দৈর্ঘ্য ১০–২৪০ মিনিট'],
    ['bookingHorizonDays', 1, 60, 'বুকিং সীমা ১–৬০ দিন'],
    ['minLeadMinutes', 0, 1440, 'ন্যূনতম অগ্রিম সময় ০–১৪৪০ মিনিট'],
  ];
  for (const [k, lo, hi, label] of ints) {
    if (r[k] === undefined) continue;
    const v = r[k];
    if (!isNum(v) || !Number.isInteger(v) || v < lo || v > hi) return { ok: false, message: `${label}-এর মধ্যে হতে হবে।` };
    (p as unknown as Record<string, number>)[k] = v;
  }
  if (r['offlineOptionsMin'] !== undefined) {
    const a = r['offlineOptionsMin'];
    if (!Array.isArray(a) || a.length === 0 || a.length > 8 || !a.every((x) => isNum(x) && Number.isInteger(x) && x >= 0 && x <= 1440)) {
      return { ok: false, message: 'অফলাইন-সময়ের বিকল্প সঠিক নয়।' };
    }
    p.offlineOptionsMin = [...new Set(a as number[])];
  }
  if (r['emergencyRadiiKm'] !== undefined) {
    const a = r['emergencyRadiiKm'];
    if (!Array.isArray(a) || a.length === 0 || a.length > 8 || !a.every((x) => isNum(x) && x > 0 && x <= 100)) {
      return { ok: false, message: 'দূরত্বের তালিকা সঠিক নয়।' };
    }
    p.emergencyRadiiKm = [...(a as number[])].sort((x, y) => x - y);
  }
  return { ok: true, policy: p };
}

/** Policy from stored JSON; anything invalid falls back to the defaults. */
export function policyFromStored(raw: unknown): PaymentPolicy {
  const c = checkPolicy(raw);
  return c.ok ? c.policy : cloneDefault();
}

export function prepayRuleFor(policy: PaymentPolicy, mode: PolicyMode, species: string): PrepayRule {
  return policy.prepay[mode][speciesGroup(species)];
}

export type PrepayPlan = {
  /** Amount to collect online now. */
  prepayBdt: number;
  /** What the provider collects in cash afterwards. */
  cashBdt: number;
  /** Customer may choose to pay everything in cash instead (OPTIONAL rule). */
  cashChoiceAllowed: boolean;
  /** Payment must happen before the provider is contacted. */
  mustPayFirst: boolean;
};

/** `choice` only matters for the OPTIONAL rule. */
export function prepayPlan(rule: PrepayRule, totalBdt: number, choice: 'ONLINE' | 'CASH' = 'ONLINE'): PrepayPlan {
  const total = round2(Math.max(0, totalBdt));
  switch (rule.type) {
    case 'FULL':
      return { prepayBdt: total, cashBdt: 0, cashChoiceAllowed: false, mustPayFirst: total > 0 };
    case 'PERCENT': {
      const pre = round2((total * rule.percent) / 100);
      return { prepayBdt: pre, cashBdt: round2(total - pre), cashChoiceAllowed: false, mustPayFirst: pre > 0 };
    }
    case 'OPTIONAL':
      return choice === 'CASH'
        ? { prepayBdt: 0, cashBdt: total, cashChoiceAllowed: true, mustPayFirst: false }
        : { prepayBdt: total, cashBdt: 0, cashChoiceAllowed: true, mustPayFirst: total > 0 };
    default:
      return { prepayBdt: 0, cashBdt: total, cashChoiceAllowed: false, mustPayFirst: false };
  }
}

export type FeeSplit = {
  amountBdt: number;
  processingPct: number;
  platformPct: number;
  processingFeeBdt: number;
  platformFeeBdt: number;
  providerNetBdt: number;
};

/** Both fees come out of the provider's share; the rates are snapshotted on each payment. */
export function splitFees(amountBdt: number, policy: Pick<PaymentPolicy, 'processingPct' | 'platformPct'>): FeeSplit {
  const amount = round2(Math.max(0, Number.isFinite(amountBdt) ? amountBdt : 0));
  const processingFeeBdt = round2((amount * policy.processingPct) / 100);
  const platformFeeBdt = round2((amount * policy.platformPct) / 100);
  return {
    amountBdt: amount,
    processingPct: policy.processingPct,
    platformPct: policy.platformPct,
    processingFeeBdt,
    platformFeeBdt,
    providerNetBdt: round2(amount - processingFeeBdt - platformFeeBdt),
  };
}

export function confirmMinutesFor(policy: PaymentPolicy, kind: 'EMERGENCY' | 'INSTANT'): number {
  const m = kind === 'EMERGENCY' ? policy.confirmMinutes.emergency : policy.confirmMinutes.instant;
  return Math.min(m, policy.maxConfirmMinutes);
}

export function confirmDeadline(from: Date, minutes: number): Date {
  return new Date(from.getTime() + minutes * 60_000);
}

export function isPastDeadline(deadline: Date | null | undefined, now: Date): boolean {
  return !!deadline && deadline.getTime() <= now.getTime();
}
