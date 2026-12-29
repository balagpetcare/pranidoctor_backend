/** Pure rules for a doctor's dated home-visit plan (dates and minutes are Asia/Dhaka). */
import { MAX_SLOTS_PER_DAY, MIN_SLOT_MINUTES } from '../partner-auth/partner-schedule.rules.js';
import { dhakaParts } from './schedule.rules.js';

/** A doctor may plan today plus the next 30 days. */
export const HOME_PLAN_DAYS = 31;

export type HomePlanEntry = { date: string; startMinute: number; endMinute: number; areaId: string };
export type HomePlanCheck = { ok: true; entries: HomePlanEntry[] } | { ok: false; message: string };

const DAY_MS = 86_400_000;
const isDateKey = (v: string): boolean => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
};

export const dateKeyOf = (d: Date): string => d.toISOString().slice(0, 10);
export const dateOfKey = (key: string): Date => new Date(`${key}T00:00:00Z`);

export function planRange(now: Date): { from: string; to: string } {
  const from = dhakaParts(now).dateKey;
  return { from, to: dateKeyOf(new Date(dateOfKey(from).getTime() + (HOME_PLAN_DAYS - 1) * DAY_MS)) };
}

/** Validates and sorts the plan. One doctor cannot be in two places at the same time. */
export function checkHomePlan(input: readonly HomePlanEntry[], now: Date): HomePlanCheck {
  const { from, to } = planRange(now);
  for (const e of input) {
    if (!isDateKey(e.date)) return { ok: false, message: 'তারিখ সঠিক নয়।' };
    if (e.date < from) return { ok: false, message: 'অতীতের তারিখে শিডিউল দেওয়া যাবে না।' };
    if (e.date > to) return { ok: false, message: 'আজ থেকে সর্বোচ্চ এক মাসের শিডিউল দেওয়া যাবে।' };
    if (!Number.isInteger(e.startMinute) || !Number.isInteger(e.endMinute) ||
        e.startMinute < 0 || e.endMinute > 1440 || e.startMinute >= e.endMinute) {
      return { ok: false, message: 'শুরুর সময় শেষের সময়ের আগে হতে হবে।' };
    }
    if (e.endMinute - e.startMinute < MIN_SLOT_MINUTES) {
      return { ok: false, message: `কমপক্ষে ${MIN_SLOT_MINUTES} মিনিটের স্লট দিন।` };
    }
  }
  const entries = [...input].sort((a, b) => a.date.localeCompare(b.date) || a.startMinute - b.startMinute);
  const perDay = new Map<string, number>();
  for (const [i, cur] of entries.entries()) {
    const prev = entries[i - 1];
    if (prev && prev.date === cur.date && cur.startMinute < prev.endMinute) {
      return { ok: false, message: 'একই দিনে দুটি সময় একে অপরের সাথে মিলে গেছে।' };
    }
    const count = (perDay.get(cur.date) ?? 0) + 1;
    if (count > MAX_SLOTS_PER_DAY) return { ok: false, message: `দিনে সর্বোচ্চ ${MAX_SLOTS_PER_DAY}টি স্লট দেওয়া যায়।` };
    perDay.set(cur.date, count);
  }
  return { ok: true, entries };
}
