/**
 * Calcium : phosphorus balance of a finished ration (pure, no DB).
 *
 * Computed for EVERY ration the engine solves, so the figure follows the ration whenever a calcium / phosphorus source
 * (DCP, calcium carbonate, a PD product, ...) is added, removed or re-sized. Nothing here is stored.
 *
 * The band is a DRAFT reference (ruminants: about 1.5–2.5 : 1 is the usual target; below 1 : 1 is unsafe) — the vet confirms it.
 */

export type CaPStatus = 'NO_CALCIUM' | 'NO_PHOSPHORUS' | 'LOW' | 'BELOW_IDEAL' | 'IDEAL' | 'ABOVE_IDEAL' | 'HIGH';

export interface CaPBand {
  /** ratio below this is unsafe (LOW) */
  lowBelow: number;
  idealMin: number;
  idealMax: number;
  /** ratio above this is too calcium-heavy (HIGH) */
  highAbove: number;
}

export const DEFAULT_CAP_BAND: CaPBand = { lowBelow: 1.0, idealMin: 1.5, idealMax: 2.5, highAbove: 4.0 };

export interface CaPhosphorusReport {
  /** Ca / P in the ration dry matter, %. */
  caPercentDm: number;
  pPercentDm: number;
  caGramsPerDay: number;
  pGramsPerDay: number;
  /** Ca : P (the Ca side of N : 1). null when there is no phosphorus (or no calcium) to divide by. */
  ratio: number | null;
  status: CaPStatus;
  band: CaPBand;
  messageBn: string;
}

const r2 = (n: number): number => Math.round(n * 100) / 100;
const MIN_P_PERCENT = 0.005;

export function caPhosphorusReport(caPercentDm: number, pPercentDm: number, dmKg: number, band: CaPBand = DEFAULT_CAP_BAND): CaPhosphorusReport {
  const ca = Number.isFinite(caPercentDm) && caPercentDm > 0 ? caPercentDm : 0;
  const p = Number.isFinite(pPercentDm) && pPercentDm > 0 ? pPercentDm : 0;
  const dm = Number.isFinite(dmKg) && dmKg > 0 ? dmKg : 0;
  const base = { caPercentDm: r2(ca), pPercentDm: r2(p), caGramsPerDay: Math.round(dm * ca * 10), pGramsPerDay: Math.round(dm * p * 10), band };
  if (ca <= 0) return { ...base, ratio: null, status: 'NO_CALCIUM', messageBn: 'রেশনে ক্যালসিয়াম নেই।' };
  if (p < MIN_P_PERCENT) return { ...base, ratio: null, status: 'NO_PHOSPHORUS', messageBn: 'রেশনে ফসফরাস প্রায় নেই, তাই Ca:P অনুপাত মাপা যাচ্ছে না — ফসফরাসের উৎস দেখুন।' };
  const ratio = r2(ca / p);
  const text = `Ca:P = ${ratio}:১`;
  if (ratio < band.lowBelow) return { ...base, ratio, status: 'LOW', messageBn: `${text} — ক্যালসিয়াম ফসফরাসের চেয়ে কম, ঝুঁকিপূর্ণ; ক্যালসিয়াম উৎস বাড়ান।` };
  if (ratio < band.idealMin) return { ...base, ratio, status: 'BELOW_IDEAL', messageBn: `${text} — আদর্শের (১.৫–২.৫:১) নিচে; ক্যালসিয়াম একটু বাড়ালে ভালো।` };
  if (ratio <= band.idealMax) return { ...base, ratio, status: 'IDEAL', messageBn: `${text} — আদর্শ সীমার মধ্যে।` };
  if (ratio <= band.highAbove) return { ...base, ratio, status: 'ABOVE_IDEAL', messageBn: `${text} — আদর্শের (১.৫–২.৫:১) ওপরে; ক্যালসিয়াম কমাতে বা ফসফরাস বাড়াতে পারেন।` };
  return { ...base, ratio, status: 'HIGH', messageBn: `${text} — অনেক বেশি ক্যালসিয়াম-ভারী; ফসফরাসের উৎস যোগ করুন।` };
}
