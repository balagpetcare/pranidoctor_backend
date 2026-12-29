/**
 * Free Zone live (direct free treatment) — pure rules. All calendar maths in Asia/Dhaka time.
 *
 * Owner decisions (2026-12-28):
 *  - a permitted doctor opens a timed window; one customer on the call at a time, the rest wait FIFO (no cap)
 *  - credits: a weekly base allowance (default 1) capped per month (default 4), plus bonus credits
 *    (activity bonus computed from community posts / comments / followers, and admin grants)
 *  - a credit is RESERVED on joining, CONSUMED when the doctor completes (or on a no-show), RELEASED when
 *    the customer was never served (left the queue, the window closed, or 72 h passed after connecting)
 *  - Free Zone ratings count in the doctor's overall rating with an extra weight
 * The Dhaka week starts on Saturday (Bangladesh working week).
 */

export type ActivityBonusRule = {
  enabled: boolean;
  /** 0 switches a metric off. */
  postsPerCredit: number;
  commentsPerCredit: number;
  followersPerCredit: number;
  maxPerMonth: number;
};

export type FreeZoneLivePolicy = {
  enabled: boolean;
  /** When true only doctors an admin allowed (FreeZoneDoctorAccess) may open a session. */
  requireDoctorAccess: boolean;
  weeklyBaseCredits: number;
  monthlyCap: number;
  /** Window lengths a doctor may choose, in minutes. */
  durationOptions: number[];
  /** How long a connected but unfinished treatment stays open after connecting. */
  pendingMaxHours: number;
  /** Reminder push this many hours before a pending treatment expires. */
  reminderBeforeHours: number;
  /** Used only for the customer's wait estimate. */
  avgMinutesPerPatient: number;
  noShowConsumesCredit: boolean;
  /** Weight of one Free Zone review against one paid review in the doctor's overall rating. */
  ratingWeight: number;
  activityBonus: ActivityBonusRule;
};

export const DEFAULT_LIVE_POLICY: Readonly<FreeZoneLivePolicy> = Object.freeze({
  enabled: true,
  requireDoctorAccess: true,
  weeklyBaseCredits: 1,
  monthlyCap: 4,
  durationOptions: [30, 60, 120, 240],
  pendingMaxHours: 72,
  reminderBeforeHours: 12,
  avgMinutesPerPatient: 8,
  noShowConsumesCredit: true,
  ratingWeight: 1.5,
  activityBonus: Object.freeze({ enabled: true, postsPerCredit: 5, commentsPerCredit: 20, followersPerCredit: 50, maxPerMonth: 2 }),
}) as Readonly<FreeZoneLivePolicy>;

const int = (v: unknown, min: number, max: number): number | null =>
  typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max ? v : null;
const num = (v: unknown, min: number, max: number): number | null =>
  typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? Math.round(v * 100) / 100 : null;
const bool = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d);

function parseDurations(v: unknown): number[] | null {
  if (!Array.isArray(v)) return null;
  const clean = [...new Set(v.filter((x): x is number => int(x, 10, 480) !== null))].sort((a, b) => a - b);
  return clean.length > 0 && clean.length <= 6 ? clean : null;
}

/** Merges stored JSON over the defaults; invalid fields fall back silently. */
export function parseLivePolicy(json: unknown): FreeZoneLivePolicy {
  const d = DEFAULT_LIVE_POLICY;
  const o = json && typeof json === 'object' && !Array.isArray(json) ? (json as Record<string, unknown>) : {};
  const a = o.activityBonus && typeof o.activityBonus === 'object' ? (o.activityBonus as Record<string, unknown>) : {};
  const pendingMaxHours = int(o.pendingMaxHours, 1, 240) ?? d.pendingMaxHours;
  return {
    enabled: bool(o.enabled, d.enabled),
    requireDoctorAccess: bool(o.requireDoctorAccess, d.requireDoctorAccess),
    weeklyBaseCredits: int(o.weeklyBaseCredits, 0, 20) ?? d.weeklyBaseCredits,
    monthlyCap: int(o.monthlyCap, 0, 60) ?? d.monthlyCap,
    durationOptions: parseDurations(o.durationOptions) ?? [...d.durationOptions],
    pendingMaxHours,
    reminderBeforeHours: Math.min(int(o.reminderBeforeHours, 0, 240) ?? d.reminderBeforeHours, pendingMaxHours),
    avgMinutesPerPatient: int(o.avgMinutesPerPatient, 1, 120) ?? d.avgMinutesPerPatient,
    noShowConsumesCredit: bool(o.noShowConsumesCredit, d.noShowConsumesCredit),
    ratingWeight: num(o.ratingWeight, 1, 5) ?? d.ratingWeight,
    activityBonus: {
      enabled: bool(a.enabled, d.activityBonus.enabled),
      postsPerCredit: int(a.postsPerCredit, 0, 1000) ?? d.activityBonus.postsPerCredit,
      commentsPerCredit: int(a.commentsPerCredit, 0, 5000) ?? d.activityBonus.commentsPerCredit,
      followersPerCredit: int(a.followersPerCredit, 0, 100000) ?? d.activityBonus.followersPerCredit,
      maxPerMonth: int(a.maxPerMonth, 0, 30) ?? d.activityBonus.maxPerMonth,
    },
  };
}

// ---------------------------------------------------------------- Dhaka calendar

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const DHAKA = 6 * HOUR;

const local = (d: Date) => new Date(d.getTime() + DHAKA);

/** Saturday 00:00 Dhaka of the week holding `d`. */
export function dhakaWeekStart(d: Date): Date {
  const l = local(d);
  const sinceSaturday = (l.getUTCDay() + 1) % 7; // Sat → 0, Sun → 1 … Fri → 6
  return new Date(Date.UTC(l.getUTCFullYear(), l.getUTCMonth(), l.getUTCDate() - sinceSaturday) - DHAKA);
}

export const nextDhakaWeekStart = (d: Date) => new Date(dhakaWeekStart(d).getTime() + 7 * DAY);

export function dhakaMonthStart(d: Date): Date {
  const l = local(d);
  return new Date(Date.UTC(l.getUTCFullYear(), l.getUTCMonth(), 1) - DHAKA);
}

export function nextDhakaMonthStart(d: Date): Date {
  const l = local(d);
  return new Date(Date.UTC(l.getUTCFullYear(), l.getUTCMonth() + 1, 1) - DHAKA);
}

/** "2026-12" for a date in December 2026 (Dhaka). */
export function dhakaMonthKey(d: Date): string {
  const l = local(d);
  return `${l.getUTCFullYear()}-${String(l.getUTCMonth() + 1).padStart(2, '0')}`;
}

// ---------------------------------------------------------------- credits

export type CreditSource = 'BASE' | 'BONUS';
/** A credit that is reserved or consumed (released credits are not uses). */
export type CreditUse = { at: Date; source: CreditSource };

export type CreditBalance = {
  weeklyBase: number;
  monthlyCap: number;
  baseUsedThisWeek: number;
  baseUsedThisMonth: number;
  baseAvailable: number;
  bonusEarned: number;
  bonusUsed: number;
  bonusAvailable: number;
  available: number;
  /** Which credit the next join will reserve, or null when none is left. */
  nextSource: CreditSource | null;
  /** When a base credit frees up again (set only when none is left now). */
  nextBaseAt: Date | null;
  weekStartsAt: Date;
  monthKey: string;
};

export function computeCredits(input: {
  now: Date;
  policy: Pick<FreeZoneLivePolicy, 'weeklyBaseCredits' | 'monthlyCap'>;
  uses: CreditUse[];
  bonusEarned: number;
}): CreditBalance {
  const { now, policy } = input;
  const weekStart = dhakaWeekStart(now);
  const monthStart = dhakaMonthStart(now);
  const monthEnd = nextDhakaMonthStart(now);
  const inMonth = (at: Date) => at >= monthStart && at < monthEnd;
  const base = input.uses.filter((u) => u.source === 'BASE');
  const baseUsedThisWeek = base.filter((u) => u.at >= weekStart).length;
  const baseUsedThisMonth = base.filter((u) => inMonth(u.at)).length;
  const weekLeft = Math.max(0, policy.weeklyBaseCredits - baseUsedThisWeek);
  const monthLeft = Math.max(0, policy.monthlyCap - baseUsedThisMonth);
  const baseAvailable = Math.min(weekLeft, monthLeft);
  const bonusEarned = Math.max(0, Math.floor(input.bonusEarned));
  const bonusUsed = input.uses.filter((u) => u.source === 'BONUS' && inMonth(u.at)).length;
  const bonusAvailable = Math.max(0, bonusEarned - bonusUsed);
  let nextBaseAt: Date | null = null;
  if (baseAvailable === 0 && (policy.weeklyBaseCredits > 0 && policy.monthlyCap > 0)) {
    const nextWeek = nextDhakaWeekStart(now);
    if (weekLeft === 0 && monthLeft === 0) nextBaseAt = nextWeek > monthEnd ? nextWeek : monthEnd;
    else nextBaseAt = weekLeft === 0 ? nextWeek : monthEnd;
  }
  return {
    weeklyBase: policy.weeklyBaseCredits,
    monthlyCap: policy.monthlyCap,
    baseUsedThisWeek,
    baseUsedThisMonth,
    baseAvailable,
    bonusEarned,
    bonusUsed,
    bonusAvailable,
    available: baseAvailable + bonusAvailable,
    nextSource: baseAvailable > 0 ? 'BASE' : bonusAvailable > 0 ? 'BONUS' : null,
    nextBaseAt,
    weekStartsAt: weekStart,
    monthKey: dhakaMonthKey(now),
  };
}

/** Bonus credits earned this month from community activity. */
export function activityBonusCredits(rule: ActivityBonusRule, a: { posts: number; comments: number; followers: number }): number {
  if (!rule.enabled || rule.maxPerMonth <= 0) return 0;
  const per = (count: number, step: number) => (step > 0 ? Math.floor(Math.max(0, count) / step) : 0);
  return Math.min(rule.maxPerMonth, per(a.posts, rule.postsPerCredit) + per(a.comments, rule.commentsPerCredit) + per(a.followers, rule.followersPerCredit));
}

// ---------------------------------------------------------------- queue & rating

/** Minutes a customer at `position` (1 = next) should expect to wait. */
export function estimateWaitMinutes(position: number, avgMinutes: number, someoneOnCall: boolean): number {
  const ahead = Math.max(0, position - 1) + (someoneOnCall ? 1 : 0);
  return ahead * Math.max(1, avgMinutes);
}

/** When a connected treatment stops waiting for the doctor. */
export const pendingExpiry = (connectedAt: Date, hours: number) => new Date(connectedAt.getTime() + hours * HOUR);

/** Whether the reminder push is due for a pending treatment. */
export function reminderDue(now: Date, expiresAt: Date, beforeHours: number, alreadySent: boolean): boolean {
  if (alreadySent || beforeHours <= 0) return false;
  return now.getTime() >= expiresAt.getTime() - beforeHours * HOUR && now < expiresAt;
}

/** Paid reviews count once, Free Zone reviews count `weight` times. */
export function combinedRating(r: { paidSum: number; paidCount: number; freeSum: number; freeCount: number; weight: number }): { avg: number; count: number } {
  const w = Math.max(1, r.weight);
  const denom = r.paidCount + w * r.freeCount;
  if (denom <= 0) return { avg: 0, count: 0 };
  const avg = (r.paidSum + w * r.freeSum) / denom;
  return { avg: Math.round(avg * 100) / 100, count: r.paidCount + r.freeCount };
}

/** Clips a session length to the allowed options; null when not allowed. */
export const allowedDuration = (minutes: number, options: number[]) => (options.includes(minutes) ? minutes : null);
