/** Daily updates from the farm floor — pure validation and day summary. No clinical values. */
export const LOG_KINDS = ['MILK', 'FEED', 'MEDICINE', 'HEALTH', 'NOTE', 'EGG', 'DEATH'] as const;
export type LogKind = (typeof LOG_KINDS)[number];
export const SESSIONS = ['MORNING', 'EVENING'] as const;
export const UNITS = ['L', 'KG', 'COUNT'] as const;

/** Sanity ceilings against typing mistakes (a group total can be large). Product guards, not clinical limits. */
export const MAX_MILK_L = 5000;
export const MAX_FEED_KG = 20000;
/** Eggs collected or birds lost in one entry for a whole flock. */
export const MAX_FLOCK_COUNT = 200000;

export interface LogInput {
  kind: LogKind;
  quantity?: number | null | undefined;
  unit?: string | null | undefined;
  session?: string | null | undefined;
  asPerRation?: boolean | undefined;
  title?: string | null | undefined;
  note?: string | null | undefined;
  animalId?: string | null | undefined;
}

/** Returns a Bengali error message, or null when the entry is acceptable. */
export function validateLog(i: LogInput): string | null {
  const q = i.quantity ?? null;
  if (q !== null && (!Number.isFinite(q) || q <= 0)) return 'পরিমাণ সঠিক নয়';
  switch (i.kind) {
    case 'MILK':
      if (q === null) return 'দুধের পরিমাণ (লিটার) দিন';
      if (q > MAX_MILK_L) return 'দুধের পরিমাণ অনেক বেশি মনে হচ্ছে';
      if (i.unit && i.unit !== 'L') return 'দুধ লিটারে লিখুন';
      if (!i.session || !(SESSIONS as readonly string[]).includes(i.session)) return 'সকাল না বিকাল বেছে নিন';
      return null;
    case 'FEED':
      if (!i.asPerRation && q === null) return 'রেশন অনুযায়ী দিলে টিক দিন, নইলে পরিমাণ লিখুন';
      if (q !== null && q > MAX_FEED_KG) return 'খাদ্যের পরিমাণ অনেক বেশি মনে হচ্ছে';
      return null;
    case 'MEDICINE':
      if (!i.title?.trim() && !i.animalId) return 'কোন ওষুধ বা কোন পশুকে দিয়েছেন তা লিখুন';
      return null;
    case 'HEALTH':
      if (!i.note?.trim() && !i.animalId) return 'সমস্যাটি লিখুন বা পশু বাছুন';
      return null;
    case 'EGG':
    case 'DEATH':
      if (q === null || !Number.isInteger(q)) return 'সংখ্যাটি পূর্ণ সংখ্যায় লিখুন';
      if (q > MAX_FLOCK_COUNT) return 'সংখ্যাটি অনেক বেশি মনে হচ্ছে';
      if (i.unit && i.unit !== 'COUNT') return 'সংখ্যায় লিখুন';
      return null;
    case 'NOTE':
      return i.note?.trim() ? null : 'নোট লিখুন';
  }
}

export interface DayLogRow {
  kind: string;
  quantity: number | null;
  session: string | null;
  asPerRation: boolean;
}

export interface DaySummary {
  milkMorningL: number;
  milkEveningL: number;
  milkTotalL: number;
  feedEntries: number;
  feedAsPerRation: number;
  medicineEntries: number;
  healthReports: number;
  eggCount: number;
  deathCount: number;
}

export function summarizeDay(rows: readonly DayLogRow[]): DaySummary {
  const s: DaySummary = { milkMorningL: 0, milkEveningL: 0, milkTotalL: 0, feedEntries: 0, feedAsPerRation: 0, medicineEntries: 0, healthReports: 0, eggCount: 0, deathCount: 0 };
  for (const r of rows) {
    if (r.kind === 'MILK' && r.quantity !== null) {
      if (r.session === 'MORNING') s.milkMorningL += r.quantity;
      else if (r.session === 'EVENING') s.milkEveningL += r.quantity;
      s.milkTotalL += r.quantity;
    } else if (r.kind === 'FEED') {
      s.feedEntries += 1;
      if (r.asPerRation) s.feedAsPerRation += 1;
    } else if (r.kind === 'MEDICINE') s.medicineEntries += 1;
    else if (r.kind === 'HEALTH') s.healthReports += 1;
    else if (r.kind === 'EGG') s.eggCount += r.quantity ?? 0;
    else if (r.kind === 'DEATH') s.deathCount += r.quantity ?? 0;
  }
  const r3 = (n: number): number => Math.round(n * 1000) / 1000;
  s.milkMorningL = r3(s.milkMorningL);
  s.milkEveningL = r3(s.milkEveningL);
  s.milkTotalL = r3(s.milkTotalL);
  return s;
}
