/**
 * Dedicated body-weight rules — PURE (no I/O, no clock). One place decides what the "current weight" of an animal
 * is, whether it is still valid for a given job, how a tape measure becomes a weight, and how fast the animal is gaining.
 * Feed, vaccine, deworming, medicine and the Qurbani packages all read the weight through this module.
 */

export type WeightSource = 'TAPE' | 'KNOWN' | 'AI';
export type WeightPurpose = 'FATTENING' | 'FEED' | 'VACCINE' | 'DEWORM' | 'MEDICINE' | 'GENERAL';

export const WEIGHT_PURPOSES: readonly WeightPurpose[] = ['FATTENING', 'FEED', 'VACCINE', 'DEWORM', 'MEDICINE', 'GENERAL'];

export interface WeightConfig {
  /** Schaeffer divisor for cattle / buffalo (cm): kg = girth² × length / divisor. */
  tapeDivisor: number;
  /** ± band shown around a tape estimate (%). */
  errorPercent: number;
  /** How far the farmer may move the weight away from the tape result (%). */
  adjustLimitPercent: number;
  /** A change larger than this (%) inside `jumpWindowDays` needs a second confirmation. */
  jumpWarnPercent: number;
  jumpWindowDays: number;
  /** How many days a confirmed weight stays valid. */
  validityDays: { fattening: number; other: number };
  girthRangeCm: [number, number];
  lengthRangeCm: [number, number];
  /** Weight typed directly ("known weight", e.g. from a scale). */
  knownWeightRangeKg: [number, number];
  /** Gain is measured over the last N days. */
  gainWindowDays: number;
}

export const DEFAULT_WEIGHT_CONFIG: WeightConfig = {
  tapeDivisor: 10838,
  errorPercent: 5,
  adjustLimitPercent: 10,
  jumpWarnPercent: 25,
  jumpWindowDays: 14,
  validityDays: { fattening: 14, other: 30 },
  girthRangeCm: [80, 260],
  lengthRangeCm: [70, 240],
  knownWeightRangeKg: [5, 1500],
  gainWindowDays: 60,
};

export interface WeightPoint {
  id: string;
  kg: number;
  source: WeightSource;
  measuredAt: Date;
  heartGirthCm?: number | null;
  bodyLengthCm?: number | null;
}

// ---------- config ----------

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isRange = (v: unknown): v is [number, number] => Array.isArray(v) && v.length === 2 && isNum(v[0]) && isNum(v[1]) && v[0] > 0 && v[0] < v[1];

export function validateWeightConfig(c: WeightConfig): string[] {
  const p: string[] = [];
  if (!(c.tapeDivisor >= 5000 && c.tapeDivisor <= 20000)) p.push('tapeDivisor must be between 5000 and 20000');
  if (!(c.errorPercent >= 0 && c.errorPercent <= 30)) p.push('errorPercent must be between 0 and 30');
  if (!(c.adjustLimitPercent >= 0 && c.adjustLimitPercent <= 50)) p.push('adjustLimitPercent must be between 0 and 50');
  if (!(c.jumpWarnPercent >= 5 && c.jumpWarnPercent <= 100)) p.push('jumpWarnPercent must be between 5 and 100');
  if (!(Number.isInteger(c.jumpWindowDays) && c.jumpWindowDays >= 1 && c.jumpWindowDays <= 60)) p.push('jumpWindowDays must be 1-60');
  if (!(Number.isInteger(c.validityDays.fattening) && c.validityDays.fattening >= 1 && c.validityDays.fattening <= 180)) p.push('validityDays.fattening must be 1-180');
  if (!(Number.isInteger(c.validityDays.other) && c.validityDays.other >= 1 && c.validityDays.other <= 365)) p.push('validityDays.other must be 1-365');
  if (!isRange(c.girthRangeCm)) p.push('girthRangeCm must be [min, max]');
  if (!isRange(c.lengthRangeCm)) p.push('lengthRangeCm must be [min, max]');
  if (!isRange(c.knownWeightRangeKg)) p.push('knownWeightRangeKg must be [min, max]');
  if (!(Number.isInteger(c.gainWindowDays) && c.gainWindowDays >= 7 && c.gainWindowDays <= 365)) p.push('gainWindowDays must be 7-365');
  return p;
}

/** Fills any missing field from the defaults; unknown/invalid input falls back field by field. */
export function mergeWeightConfig(stored: Partial<WeightConfig> | null | undefined): WeightConfig {
  const d = DEFAULT_WEIGHT_CONFIG;
  const s = stored ?? {};
  return {
    tapeDivisor: isNum(s.tapeDivisor) ? s.tapeDivisor : d.tapeDivisor,
    errorPercent: isNum(s.errorPercent) ? s.errorPercent : d.errorPercent,
    adjustLimitPercent: isNum(s.adjustLimitPercent) ? s.adjustLimitPercent : d.adjustLimitPercent,
    jumpWarnPercent: isNum(s.jumpWarnPercent) ? s.jumpWarnPercent : d.jumpWarnPercent,
    jumpWindowDays: isNum(s.jumpWindowDays) ? s.jumpWindowDays : d.jumpWindowDays,
    validityDays: {
      fattening: isNum(s.validityDays?.fattening) ? s.validityDays.fattening : d.validityDays.fattening,
      other: isNum(s.validityDays?.other) ? s.validityDays.other : d.validityDays.other,
    },
    girthRangeCm: isRange(s.girthRangeCm) ? s.girthRangeCm : d.girthRangeCm,
    lengthRangeCm: isRange(s.lengthRangeCm) ? s.lengthRangeCm : d.lengthRangeCm,
    knownWeightRangeKg: isRange(s.knownWeightRangeKg) ? s.knownWeightRangeKg : d.knownWeightRangeKg,
    gainWindowDays: isNum(s.gainWindowDays) ? s.gainWindowDays : d.gainWindowDays,
  };
}

// ---------- dates (Bangladesh calendar, UTC+6) ----------

const DHAKA_OFFSET_MS = 6 * 3_600_000;
const DAY_MS = 86_400_000;

export function dhakaDayKey(d: Date): string {
  return new Date(d.getTime() + DHAKA_OFFSET_MS).toISOString().slice(0, 10);
}
const dayNumber = (d: Date): number => Math.floor((d.getTime() + DHAKA_OFFSET_MS) / DAY_MS);

/** Whole Bangladesh calendar days from `from` to `to` (never negative). */
export function daysBetween(from: Date, to: Date): number {
  return Math.max(0, dayNumber(to) - dayNumber(from));
}

export function validityDaysFor(purpose: WeightPurpose, c: WeightConfig): number {
  return purpose === 'FATTENING' ? c.validityDays.fattening : c.validityDays.other;
}

// ---------- tape ----------

interface TapeFormula { divisor: number; girth: [number, number]; length: [number, number] }

/** Cattle/buffalo use the admin settings; goat/sheep use fixed small-ruminant constants; other species have no tape formula. */
export function tapeFormulaFor(speciesCode: string, c: WeightConfig): TapeFormula | null {
  if (speciesCode === 'COW' || speciesCode === 'BUFFALO') return { divisor: c.tapeDivisor, girth: c.girthRangeCm, length: c.lengthRangeCm };
  if (speciesCode === 'GOAT' || speciesCode === 'SHEEP') return { divisor: 12000, girth: [40, 120], length: [40, 100] };
  return null;
}

export function validateTape(heartGirthCm: number, bodyLengthCm: number, f: TapeFormula): string[] {
  const p: string[] = [];
  if (!(Number.isFinite(heartGirthCm) && heartGirthCm >= f.girth[0] && heartGirthCm <= f.girth[1])) {
    p.push(`বুকের ঘের সাধারণত ${f.girth[0]}–${f.girth[1]} সেমি হয়, আবার মেপে দেখুন`);
  }
  if (!(Number.isFinite(bodyLengthCm) && bodyLengthCm >= f.length[0] && bodyLengthCm <= f.length[1])) {
    p.push(`দেহের দৈর্ঘ্য সাধারণত ${f.length[0]}–${f.length[1]} সেমি হয়, আবার মেপে দেখুন`);
  }
  return p;
}

const r1 = (v: number): number => Math.round(v * 10) / 10;

export interface TapeEstimate { kg: number; minKg: number; maxKg: number; errorPercent: number }

export function estimateFromTape(heartGirthCm: number, bodyLengthCm: number, f: TapeFormula, errorPercent: number): TapeEstimate {
  const kg = (heartGirthCm * heartGirthCm * bodyLengthCm) / f.divisor;
  const e = errorPercent / 100;
  return { kg: r1(kg), minKg: r1(kg * (1 - e)), maxKg: r1(kg * (1 + e)), errorPercent };
}

/** The range inside which the farmer may move the tape result. */
export function adjustBounds(calcKg: number, c: WeightConfig): { minKg: number; maxKg: number } {
  const e = c.adjustLimitPercent / 100;
  return { minKg: r1(calcKg * (1 - e)), maxKg: r1(calcKg * (1 + e)) };
}

// ---------- current weight ----------

export type CurrentWeight =
  | { status: 'MISSING'; validDays: number }
  | { status: 'STALE' | 'OK'; validDays: number; kg: number; source: WeightSource; measuredAt: Date; ageDays: number; daysLeft: number };

/** Newest confirmed weight wins (several on one day → the latest). Older than the validity period → STALE (kept, not deleted). */
export function currentWeight(points: readonly WeightPoint[], now: Date, purpose: WeightPurpose, c: WeightConfig): CurrentWeight {
  const validDays = validityDaysFor(purpose, c);
  const usable = points.filter((p) => Number.isFinite(p.kg) && p.kg > 0 && p.measuredAt.getTime() <= now.getTime() + 5 * 60_000);
  if (usable.length === 0) return { status: 'MISSING', validDays };
  const latest = usable.reduce((a, b) => (b.measuredAt.getTime() >= a.measuredAt.getTime() ? b : a));
  const ageDays = daysBetween(latest.measuredAt, now);
  return {
    status: ageDays > validDays ? 'STALE' : 'OK',
    validDays,
    kg: latest.kg,
    source: latest.source,
    measuredAt: latest.measuredAt,
    ageDays,
    daysLeft: Math.max(0, validDays - ageDays),
  };
}

// ---------- jump ----------

export interface JumpCheck { warn: boolean; changePercent: number; days: number; previousKg: number }

export function checkJump(previous: WeightPoint | null, newKg: number, now: Date, c: WeightConfig): JumpCheck | null {
  if (!previous || !(previous.kg > 0)) return null;
  const days = daysBetween(previous.measuredAt, now);
  const changePercent = r1(((newKg - previous.kg) / previous.kg) * 100);
  return { warn: days <= c.jumpWindowDays && Math.abs(changePercent) > c.jumpWarnPercent, changePercent, days, previousKg: previous.kg };
}

// ---------- gain ----------

export interface GainResult { gPerDay: number; basisDays: number; points: number }

/** Least-squares slope over the last `gainWindowDays` days; needs ≥ 2 points spanning ≥ 3 days. Null otherwise — never guessed. */
export function averageDailyGain(points: readonly WeightPoint[], now: Date, c: WeightConfig): GainResult | null {
  const from = now.getTime() - c.gainWindowDays * DAY_MS;
  const win = points.filter((p) => p.measuredAt.getTime() >= from && p.measuredAt.getTime() <= now.getTime() + 5 * 60_000).sort((a, b) => a.measuredAt.getTime() - b.measuredAt.getTime());
  if (win.length < 2) return null;
  const t0 = win[0]!.measuredAt.getTime();
  const span = (win[win.length - 1]!.measuredAt.getTime() - t0) / DAY_MS;
  if (span < 3) return null;
  const xs = win.map((p) => (p.measuredAt.getTime() - t0) / DAY_MS);
  const ys = win.map((p) => p.kg);
  const n = win.length;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let sxx = 0;
  let sxy = 0;
  for (let i = 0; i < n; i += 1) {
    sxx += (xs[i]! - mx) ** 2;
    sxy += (xs[i]! - mx) * (ys[i]! - my);
  }
  if (sxx === 0) return null;
  return { gPerDay: Math.round((sxy / sxx) * 1000), basisDays: Math.round(span), points: n };
}

// ---------- recording ----------

export type RecordInput =
  | { method: 'TAPE'; heartGirthCm: number; bodyLengthCm: number; weightKg: number; acknowledgeJump?: boolean | undefined }
  | { method: 'KNOWN'; weightKg: number; acknowledgeJump?: boolean | undefined };

export interface PlannedRecord {
  source: WeightSource;
  weightKg: number;
  heartGirthCm: number | null;
  bodyLengthCm: number | null;
  /** Weight the tape formula gave (before the farmer's adjustment); null for a known weight. */
  tapeKg: number | null;
  jump: JumpCheck | null;
}

export type PlanFailure =
  | { code: 'TAPE_NOT_SUPPORTED'; messageBn: string }
  | { code: 'INVALID_INPUT'; messageBn: string; problems: string[] }
  | { code: 'WEIGHT_OUT_OF_BAND'; messageBn: string; minKg: number; maxKg: number; tapeKg: number }
  | { code: 'WEIGHT_JUMP'; messageBn: string; jump: JumpCheck };

export function planRecord(
  input: RecordInput,
  speciesCode: string,
  previous: WeightPoint | null,
  now: Date,
  c: WeightConfig,
): { ok: true; record: PlannedRecord } | { ok: false; failure: PlanFailure } {
  let record: PlannedRecord;

  if (input.method === 'TAPE') {
    const f = tapeFormulaFor(speciesCode, c);
    if (!f) return { ok: false, failure: { code: 'TAPE_NOT_SUPPORTED', messageBn: 'এই প্রাণীর জন্য ফিতার মাপ থেকে ওজন হিসাব করা যায় না। জানা ওজন দিন।' } };
    const problems = validateTape(input.heartGirthCm, input.bodyLengthCm, f);
    if (problems.length > 0) return { ok: false, failure: { code: 'INVALID_INPUT', messageBn: problems.join(' · '), problems } };
    const calc = estimateFromTape(input.heartGirthCm, input.bodyLengthCm, f, c.errorPercent);
    const b = adjustBounds(calc.kg, c);
    if (!(Number.isFinite(input.weightKg) && input.weightKg >= b.minKg - 0.05 && input.weightKg <= b.maxKg + 0.05)) {
      return {
        ok: false,
        failure: { code: 'WEIGHT_OUT_OF_BAND', messageBn: `ফিতার মাপ অনুযায়ী ওজন ${calc.kg} কেজি। এর থেকে ${c.adjustLimitPercent}% এর বেশি বদলানো যাবে না (${b.minKg}–${b.maxKg} কেজি)।`, minKg: b.minKg, maxKg: b.maxKg, tapeKg: calc.kg },
      };
    }
    record = { source: 'TAPE', weightKg: r1(input.weightKg), heartGirthCm: input.heartGirthCm, bodyLengthCm: input.bodyLengthCm, tapeKg: calc.kg, jump: null };
  } else {
    const [lo, hi] = c.knownWeightRangeKg;
    if (!(Number.isFinite(input.weightKg) && input.weightKg >= lo && input.weightKg <= hi)) {
      const problems = [`ওজন ${lo}–${hi} কেজির মধ্যে হতে হবে`];
      return { ok: false, failure: { code: 'INVALID_INPUT', messageBn: problems[0]!, problems } };
    }
    record = { source: 'KNOWN', weightKg: r1(input.weightKg), heartGirthCm: null, bodyLengthCm: null, tapeKg: null, jump: null };
  }

  const jump = checkJump(previous, record.weightKg, now, c);
  record.jump = jump;
  if (jump?.warn && input.acknowledgeJump !== true) {
    const dir = jump.changePercent >= 0 ? 'বেড়েছে' : 'কমেছে';
    return {
      ok: false,
      failure: { code: 'WEIGHT_JUMP', messageBn: `${jump.days} দিনে ওজন ${Math.abs(jump.changePercent)}% ${dir} (${jump.previousKg} → ${record.weightKg} কেজি)। মাপ ঠিক আছে কি না নিশ্চিত করুন।`, jump },
    };
  }
  return { ok: true, record };
}

// ---------- projected weight ----------

/** A client may ask a ration to be built for a PROJECTED weight (not lower than the confirmed weight, at most x1.8) — e.g. the average weight over a feeding period. Anything else is ignored. */
export function projectedWeight(requestedKg: number | undefined, confirmedKg: number): number {
  if (requestedKg !== undefined && Number.isFinite(requestedKg) && requestedKg >= confirmedKg && requestedKg <= confirmedKg * 1.8) return requestedKg;
  return confirmedKg;
}
