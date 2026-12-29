/**
 * Pure rules for partner payouts: the Dhaka payout calendar, which commission rule applies,
 * and which settled payments may go into a batch. No database here, so everything is testable.
 */
import { splitFees, type FeeSplit } from '../service-flow/policy.rules.js';

const DHAKA_OFFSET_MS = 6 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
export const MONTH_KEY = /^\d{4}-(0[1-9]|1[0-2])$/;

const round2 = (n: number): number => Math.round(n * 100) / 100;

// ───────────────────────────── Dhaka calendar (UTC+6, no daylight saving) ─────────────────────────────

/** Year, month (1-12), day and weekday (0 = Sunday) of an instant as seen in Dhaka. */
export function dhakaParts(at: Date): { year: number; month: number; day: number; weekday: number } {
  const d = new Date(at.getTime() + DHAKA_OFFSET_MS);
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate(), weekday: d.getUTCDay() };
}

export function periodKeyOf(at: Date): string {
  const { year, month } = dhakaParts(at);
  return `${year}-${String(month).padStart(2, '0')}`;
}

export function previousPeriodKey(key: string): string {
  const [y, m] = key.split('-').map(Number) as [number, number];
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
}

export function nextPeriodKey(key: string): string {
  const [y, m] = key.split('-').map(Number) as [number, number];
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
}

/** 00:00 Dhaka on the 1st of a `yyyy-mm` month, as a UTC instant. */
export function monthStart(key: string): Date {
  const [y, m] = key.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m - 1, 1) - DHAKA_OFFSET_MS);
}

/** Day of month (1-7) of the first Tuesday. */
export function firstTuesdayDay(key: string): number {
  const [y, m] = key.split('-').map(Number) as [number, number];
  const weekdayOfFirst = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
  return 1 + ((2 - weekdayOfFirst + 7) % 7);
}

const dateKey = (key: string, day: number): string => `${key}-${String(day).padStart(2, '0')}`;
const weekdayOfDateKey = (k: string): number => new Date(`${k}T00:00:00Z`).getUTCDay();

/** Fridays and Saturdays are the Bangladesh weekend; holidays come from admin settings (`yyyy-mm-dd`). */
function isOffDay(k: string, holidays: ReadonlySet<string>): boolean {
  const wd = weekdayOfDateKey(k);
  return wd === 5 || wd === 6 || holidays.has(k);
}

/**
 * The day last month's earnings are paid: first Tuesday of `payoutMonthKey`, moved to the next
 * working day when it is a holiday.
 */
export function payoutDateKey(payoutMonthKey: string, holidays: ReadonlySet<string> = new Set()): string {
  let k = dateKey(payoutMonthKey, firstTuesdayDay(payoutMonthKey));
  while (isOffDay(k, holidays)) k = new Date(new Date(`${k}T00:00:00Z`).getTime() + DAY_MS).toISOString().slice(0, 10);
  return k;
}

/** Payout instant for earnings of `earnedPeriodKey`: that month's successor, first Tuesday, at `hour` Dhaka time. */
export function payoutInstant(earnedPeriodKey: string, hour = 10, holidays: ReadonlySet<string> = new Set()): Date {
  const k = payoutDateKey(nextPeriodKey(earnedPeriodKey), holidays);
  const [y, m, d] = k.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d, hour) - DHAKA_OFFSET_MS);
}

/** The earned month whose payout is next due at or after `now`. */
export function nextPayoutPeriod(now: Date, hour = 10, holidays: ReadonlySet<string> = new Set()): { periodKey: string; scheduledFor: Date } {
  let earned = previousPeriodKey(periodKeyOf(now));
  for (let i = 0; i < 3; i++) {
    const at = payoutInstant(earned, hour, holidays);
    if (at.getTime() >= now.getTime()) return { periodKey: earned, scheduledFor: at };
    earned = nextPeriodKey(earned);
  }
  return { periodKey: earned, scheduledFor: payoutInstant(earned, hour, holidays) };
}

/** The draft batch is prepared a day before the payout. */
export function draftDueAt(scheduledFor: Date): Date {
  return new Date(scheduledFor.getTime() - DAY_MS);
}

// ───────────────────────────── Commission rules ─────────────────────────────

export type RuleLike = {
  id: string;
  providerKind: string | null;
  providerId: string | null;
  offeringId: string | null;
  deliveryMode: string | null;
  speciesGroup: string | null;
  platformPct: number | null;
  platformFlatBdt: number | null;
  processingPct: number;
  minFeeBdt: number | null;
  validFrom: Date;
  validTo: Date | null;
};

export type RuleContext = {
  providerKind: string | null;
  providerId: string | null;
  offeringId: string | null;
  deliveryMode: string | null;
  speciesGroup: string | null;
};

const matches = (ruleValue: string | null, actual: string | null): boolean => ruleValue === null || ruleValue === actual;

/**
 * Priority: a rule for one partner beats a rule for one service, which beats mode and species,
 * which beats the partner type. A rule that names more fields wins over one that names fewer.
 */
export function ruleScore(r: RuleLike): number {
  return (r.providerId ? 16 : 0) + (r.offeringId ? 8 : 0) + (r.deliveryMode ? 4 : 0) + (r.speciesGroup ? 2 : 0) + (r.providerKind ? 1 : 0);
}

export function pickRule<T extends RuleLike>(rules: readonly T[], ctx: RuleContext, at: Date): T | null {
  const live = rules.filter(
    (r) =>
      r.validFrom.getTime() <= at.getTime() &&
      (r.validTo === null || r.validTo.getTime() > at.getTime()) &&
      matches(r.providerKind, ctx.providerKind) &&
      matches(r.providerId, ctx.providerId) &&
      matches(r.offeringId, ctx.offeringId) &&
      matches(r.deliveryMode, ctx.deliveryMode) &&
      matches(r.speciesGroup, ctx.speciesGroup),
  );
  live.sort((a, b) => ruleScore(b) - ruleScore(a) || b.validFrom.getTime() - a.validFrom.getTime());
  return live[0] ?? null;
}

/** Fee split under a rule. A flat fee is capped at the amount, and a minimum fee raises a percent fee. */
export function feesUnderRule(amountBdt: number, rule: RuleLike): FeeSplit {
  const amount = round2(Math.max(0, Number.isFinite(amountBdt) ? amountBdt : 0));
  const processingFeeBdt = round2((amount * rule.processingPct) / 100);
  let platformFeeBdt = rule.platformFlatBdt !== null ? rule.platformFlatBdt : round2((amount * (rule.platformPct ?? 0)) / 100);
  if (rule.minFeeBdt !== null) platformFeeBdt = Math.max(platformFeeBdt, rule.minFeeBdt);
  platformFeeBdt = round2(Math.min(platformFeeBdt, Math.max(0, amount - processingFeeBdt)));
  return {
    amountBdt: amount,
    processingPct: rule.processingPct,
    platformPct: amount > 0 ? Math.min(100, round2((platformFeeBdt / amount) * 100)) : 0,
    processingFeeBdt,
    platformFeeBdt,
    providerNetBdt: round2(amount - processingFeeBdt - platformFeeBdt),
  };
}

/** The split to snapshot on a payment: the matching rule, or the service policy. */
export function resolveFees(
  amountBdt: number,
  rule: RuleLike | null,
  policy: { processingPct: number; platformPct: number },
): FeeSplit {
  return rule ? feesUnderRule(amountBdt, rule) : splitFees(amountBdt, policy);
}

/** Rule values the admin may save: exactly one of percent or flat fee, sane ranges. */
export function checkRuleInput(i: { platformPct: number | null; platformFlatBdt: number | null; processingPct: number; minFeeBdt: number | null }): string | null {
  if ((i.platformPct === null) === (i.platformFlatBdt === null)) return 'শতাংশ বা নির্দিষ্ট টাকা, যেকোনো একটি দিন।';
  if (i.platformPct !== null && (i.platformPct < 0 || i.platformPct > 50)) return 'কমিশন ০ থেকে ৫০ শতাংশের মধ্যে হতে হবে।';
  if (i.platformFlatBdt !== null && (i.platformFlatBdt < 0 || i.platformFlatBdt > 100000)) return 'নির্দিষ্ট ফি সঠিক নয়।';
  if (i.processingPct < 0 || i.processingPct > 10) return 'প্রসেসিং ফি ০ থেকে ১০ শতাংশের মধ্যে হতে হবে।';
  if (i.minFeeBdt !== null && i.minFeeBdt < 0) return 'সর্বনিম্ন ফি সঠিক নয়।';
  return null;
}

// ───────────────────────────── What goes into a batch ─────────────────────────────

export type PayablePayment = { id: string; providerNetBdt: number; amountBdt: number; settledAt: Date | null };

/**
 * A payment is payable when it was settled before this month began, has waited out the dispute
 * window, and nothing holds it. Anything older that missed an earlier batch is picked up too.
 */
export function isPayable(
  p: PayablePayment,
  o: { scheduledFor: Date; waitHours: number; held: ReadonlySet<string>; disputed: ReadonlySet<string> },
): boolean {
  if (!p.settledAt) return false;
  if (p.providerNetBdt <= 0) return false;
  const monthBegan = monthStart(periodKeyOf(o.scheduledFor));
  const waitedUntil = o.scheduledFor.getTime() - o.waitHours * 60 * 60 * 1000;
  return p.settledAt.getTime() < monthBegan.getTime() && p.settledAt.getTime() <= waitedUntil && !o.held.has(p.id) && !o.disputed.has(p.id);
}

export type Decision = { status: 'READY' | 'HELD' | 'NO_ACCOUNT' | 'SKIP'; reason: string | null };

/** What to do with one partner's total. Below the minimum it waits for the next month, silently. */
export function decidePayout(i: {
  netBdt: number;
  minPayoutBdt: number;
  autoEnabled: boolean;
  partnerHeld: boolean;
  suspended: boolean;
  hasUsableAccount: boolean;
}): Decision {
  if (i.netBdt < i.minPayoutBdt) return { status: 'SKIP', reason: null };
  if (i.partnerHeld) return { status: 'HELD', reason: 'অ্যাডমিন আটকে রেখেছেন' };
  if (i.suspended) return { status: 'HELD', reason: 'পার্টনার স্থগিত' };
  if (!i.autoEnabled) return { status: 'SKIP', reason: null };
  if (!i.hasUsableAccount) return { status: 'NO_ACCOUNT', reason: 'যাচাই করা অ্যাকাউন্ট নেই' };
  return { status: 'READY', reason: null };
}

/** `PD-202612-0042`: month, then a running number within the batch. */
export function payoutReference(periodKey: string, n: number): string {
  return `PD-${periodKey.replace('-', '')}-${String(n).padStart(4, '0')}`;
}
