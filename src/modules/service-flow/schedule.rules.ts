/** Weekly availability windows → bookable slots (Asia/Dhaka, UTC+6 with no DST). */

export type Window = { weekday: number; startMinute: number; endMinute: number };
/** A window on one calendar day (home-visit plan) instead of every week. */
export type DatedWindow = { dateKey: string; startMinute: number; endMinute: number };
export type Busy = { start: Date; end: Date };
export type Slot = { start: string; end: string; dateKey: string };

const DHAKA_OFFSET_MS = 6 * 60 * 60_000;

export function dhakaParts(d: Date): { dateKey: string; weekday: number; minute: number } {
  const t = new Date(d.getTime() + DHAKA_OFFSET_MS);
  const y = t.getUTCFullYear();
  const m = String(t.getUTCMonth() + 1).padStart(2, '0');
  const day = String(t.getUTCDate()).padStart(2, '0');
  return { dateKey: `${y}-${m}-${day}`, weekday: t.getUTCDay(), minute: t.getUTCHours() * 60 + t.getUTCMinutes() };
}

/** Instant for `minute` minutes after Dhaka midnight of the day containing `ref`. */
function dhakaMidnightPlus(ref: Date, dayOffset: number, minute: number): Date {
  const t = new Date(ref.getTime() + DHAKA_OFFSET_MS);
  const base = Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate() + dayOffset, 0, minute);
  return new Date(base - DHAKA_OFFSET_MS);
}

const overlaps = (aStart: number, aEnd: number, b: Busy): boolean =>
  aStart < b.end.getTime() && b.start.getTime() < aEnd;

export type SlotOptions = {
  windows: readonly Window[];
  /** When given, only these dated windows count and `windows` is ignored. */
  dated?: readonly DatedWindow[] | null | undefined;
  now: Date;
  days: number;
  /** Distance between slot starts. */
  stepMinutes: number;
  /** Length of one booking. */
  lengthMinutes: number;
  busy: readonly Busy[];
  minLeadMinutes: number;
};

export function generateSlots(o: SlotOptions): Slot[] {
  const out: Slot[] = [];
  const earliest = o.now.getTime() + o.minLeadMinutes * 60_000;
  const step = Math.max(5, o.stepMinutes);
  const len = Math.max(5, o.lengthMinutes);
  for (let d = 0; d < o.days; d++) {
    const dayStart = dhakaMidnightPlus(o.now, d, 0);
    const { weekday, dateKey } = dhakaParts(dayStart);
    const day: readonly { startMinute: number; endMinute: number }[] = o.dated
      ? o.dated.filter((w) => w.dateKey === dateKey) : o.windows.filter((w) => w.weekday === weekday);
    const wins = [...day].sort((a, b) => a.startMinute - b.startMinute);
    for (const w of wins) {
      for (let s = w.startMinute; s + len <= w.endMinute; s += step) {
        const start = dhakaMidnightPlus(o.now, d, s);
        const end = new Date(start.getTime() + len * 60_000);
        if (start.getTime() < earliest) continue;
        if (o.busy.some((b) => overlaps(start.getTime(), end.getTime(), b))) continue;
        out.push({ start: start.toISOString(), end: end.toISOString(), dateKey });
      }
    }
  }
  return out;
}

export type SlotCheck =
  | { ok: true; end: Date }
  | { ok: false; code: 'PAST' | 'TOO_SOON' | 'TOO_FAR' | 'NOT_IN_SCHEDULE' | 'TAKEN'; message: string };

/** Server-side re-check of a slot the customer picked. */
export function checkSlot(
  start: Date,
  o: Omit<SlotOptions, 'days'> & { horizonDays: number },
): SlotCheck {
  if (Number.isNaN(start.getTime())) return { ok: false, code: 'NOT_IN_SCHEDULE', message: 'সময় সঠিক নয়।' };
  if (start.getTime() <= o.now.getTime()) return { ok: false, code: 'PAST', message: 'অতীতের সময় বেছে নেওয়া যাবে না।' };
  if (start.getTime() < o.now.getTime() + o.minLeadMinutes * 60_000) {
    return { ok: false, code: 'TOO_SOON', message: 'এই সময়ে বুকিং নেওয়া যাচ্ছে না, পরের কোনো স্লট বেছে নিন।' };
  }
  if (start.getTime() > o.now.getTime() + o.horizonDays * 86_400_000) {
    return { ok: false, code: 'TOO_FAR', message: 'এত দূরের তারিখে বুকিং নেওয়া হয় না।' };
  }
  const all = generateSlots({ ...o, days: o.horizonDays + 1, minLeadMinutes: 0 });
  const hit = all.find((s) => new Date(s.start).getTime() === start.getTime());
  if (hit) return { ok: true, end: new Date(hit.end) };
  // Distinguish "inside the schedule but taken" from "outside the schedule".
  const free = generateSlots({ ...o, days: o.horizonDays + 1, minLeadMinutes: 0, busy: [] });
  const inSchedule = free.some((s) => new Date(s.start).getTime() === start.getTime());
  return inSchedule
    ? { ok: false, code: 'TAKEN', message: 'এই সময়টি আর খালি নেই, অন্য সময় বেছে নিন।' }
    : { ok: false, code: 'NOT_IN_SCHEDULE', message: 'ডাক্তার এই সময়ে সেবা দেন না।' };
}
