/**
 * Qurbani (Eid-ul-Adha) fattening campaign — pure maths and the admin-tunable configuration.
 * No DB / framework imports. Every number a vet may want to change lives in `QurbaniConfig`.
 */
import type { RationTier } from './rations.js';
import {
  DEFAULT_GROWTH_CONFIG,
  mergeGrowthConfig,
  projectGrowth,
  validateGrowthConfig,
  type GrowthBreed,
  type GrowthConfig,
  type GrowthProjection,
} from './qurbani-growth.js';

export type QurbaniPackageKey = 'HIGH' | 'MEDIUM' | 'LOW';
export const QURBANI_PACKAGE_KEYS: readonly QurbaniPackageKey[] = ['HIGH', 'MEDIUM', 'LOW'];

export interface Range {
  min: number;
  max: number;
}

export interface MandatoryIngredient {
  /** Ingredient code that must appear in this package's ration. */
  code: string;
  /** Minimum share of the ration's dry matter, %. */
  minPercentDm: number;
  /**
   * When set, `code` is only a label and the engine picks the cheapest priced feed of this class
   * (e.g. COMPOUND_FEED = any company-made cattle feed), preferring one the farmer selected.
   */
  klass?: 'COMPOUND_FEED' | undefined;
  /** Farmer-facing label for a class entry. */
  labelBn?: string | undefined;
}

export interface QurbaniPackageConfig {
  nameBn: string;
  descriptionBn: string;
  /** Daily live-weight gain, kg/day (min..max). The ration is built for the midpoint. */
  adgKgPerDay: Range;
  /** Medicine + vaccine + deworming + vitamin/mineral budget, BDT per month (min..max). */
  medicineMonthlyTk: Range;
  /** Which of the three engine rations this package uses. */
  tier: RationTier;
  /** Ingredients the admin wants in every ration of this package. */
  mandatory: MandatoryIngredient[];
  /** The farmer must pick at least one dry roughage (straw) for this package. */
  requireDryRoughage?: boolean | undefined;
}

export interface QurbaniConfig {
  version: 1;
  enabled: boolean;
  /** Project name shown to farmers, e.g. "কোরবানি ২০২৭". */
  nameBn: string;
  /** Eid-ul-Adha date, YYYY-MM-DD (Bangladesh time). null = not set yet. */
  eidDate: string | null;
  /** The project ends this many days before Eid (feeding horizon and last day to start). */
  closeBeforeDays: number;
  /** Meat (dressed, boneless) as % of live weight. */
  meatYieldPercent: Range;
  /** Meat price, BDT per kg (min..max). Not a live-weight price. */
  meatPriceTkPerKg: Range;
  /** Tape-measure weight may be off by this much, ±%. */
  weightErrorPercent: number;
  /** Schaeffer divisor for centimetres: kg = heartGirth² × length / divisor. */
  tapeDivisor: number;
  packages: Record<QurbaniPackageKey, QurbaniPackageConfig>;
  /**
   * Weight- and breed-dependent daily gain tables. `packages.*.adgKgPerDay` is only the typical figure
   * (shown when the breed is unknown); real projections use these tables.
   */
  growth: GrowthConfig;
}

export const DEFAULT_QURBANI_CONFIG: QurbaniConfig = {
  version: 1,
  enabled: true,
  nameBn: 'কোরবানি ২০২৭',
  // Placeholder: the admin must confirm the date after the moon sighting.
  eidDate: '2027-05-17',
  closeBeforeDays: 7,
  meatYieldPercent: { min: 38, max: 40 },
  // Estimate — the admin sets the real market range.
  meatPriceTkPerKg: { min: 650, max: 800 },
  weightErrorPercent: 5,
  tapeDivisor: 10838,
  growth: DEFAULT_GROWTH_CONFIG,
  packages: {
    HIGH: {
      nameBn: 'উচ্চ উৎপাদন',
      descriptionBn: 'সেরা ওজন বৃদ্ধি: ভালো মানের দানাদার ও প্রোটিন খাবারসহ, পূর্ণ স্বাস্থ্যসেবা।',
      adgKgPerDay: { min: 1.0, max: 1.2 },
      medicineMonthlyTk: { min: 800, max: 1200 },
      tier: 'HIGH',
      mandatory: [
        { code: 'BD_WHEAT_BRAN', minPercentDm: 8 },
        { code: 'BD_MUSTARD_CAKE', minPercentDm: 5 },
        { code: 'BD_RICE_BRAN', minPercentDm: 5 },
        { code: 'BD_MAIZE_BROKEN', minPercentDm: 10 },
        { code: 'COMPANY_COMPOUND_FEED', minPercentDm: 10, klass: 'COMPOUND_FEED', labelBn: 'কোম্পানির তৈরি গরুর দানাদার খাবার (যেকোনো ব্র্যান্ড)' },
      ],
    },
    MEDIUM: {
      nameBn: 'মধ্যম উৎপাদন',
      descriptionBn: 'সাধারণ প্রচলিত রেশন: ভালো ওজন বৃদ্ধি, মাঝারি খরচ।',
      adgKgPerDay: { min: 0.7, max: 0.8 },
      medicineMonthlyTk: { min: 400, max: 700 },
      tier: 'BALANCED',
      mandatory: [],
    },
    LOW: {
      nameBn: 'নিম্ন উৎপাদন',
      descriptionBn: 'সবচেয়ে কম খরচ: গরু সুস্থ থাকবে, ওজন বাড়বে সামান্য।',
      adgKgPerDay: { min: 0.2, max: 0.3 },
      medicineMonthlyTk: { min: 150, max: 300 },
      tier: 'ECONOMY',
      mandatory: [],
      requireDryRoughage: true,
    },
  },
};

// ---------- validation / merge ----------

const isRange = (r: unknown, lo: number, hi: number): r is Range => {
  if (typeof r !== 'object' || r === null) return false;
  const { min, max } = r as Range;
  return Number.isFinite(min) && Number.isFinite(max) && min >= lo && max <= hi && min <= max;
};

export function validateQurbaniConfig(c: QurbaniConfig): string[] {
  const p: string[] = [];
  if (typeof c.nameBn !== 'string' || c.nameBn.trim().length === 0 || c.nameBn.length > 60) p.push('nameBn must be 1..60 characters');
  if (c.eidDate !== null && !/^\d{4}-\d{2}-\d{2}$/.test(c.eidDate)) p.push('eidDate must be YYYY-MM-DD or null');
  else if (c.eidDate !== null && Number.isNaN(Date.parse(`${c.eidDate}T00:00:00Z`))) p.push('eidDate is not a real date');
  if (!(Number.isInteger(c.closeBeforeDays) && c.closeBeforeDays >= 0 && c.closeBeforeDays <= 60)) p.push('closeBeforeDays must be an integer 0..60');
  if (!isRange(c.meatYieldPercent, 20, 70)) p.push('meatYieldPercent must be min<=max within 20..70');
  if (!isRange(c.meatPriceTkPerKg, 1, 5000)) p.push('meatPriceTkPerKg must be min<=max within 1..5000');
  if (!(c.weightErrorPercent >= 0 && c.weightErrorPercent <= 30)) p.push('weightErrorPercent must be 0..30');
  if (!(c.tapeDivisor >= 5000 && c.tapeDivisor <= 20000)) p.push('tapeDivisor must be 5000..20000');
  for (const k of QURBANI_PACKAGE_KEYS) {
    const pk = c.packages?.[k];
    if (!pk) {
      p.push(`packages.${k} is missing`);
      continue;
    }
    if (!pk.nameBn?.trim()) p.push(`packages.${k}.nameBn is required`);
    if (!isRange(pk.adgKgPerDay, 0, 1.6)) p.push(`packages.${k}.adgKgPerDay must be min<=max within 0..1.6`);
    if (!isRange(pk.medicineMonthlyTk, 0, 100000)) p.push(`packages.${k}.medicineMonthlyTk must be min<=max within 0..100000`);
    if (!['ECONOMY', 'BALANCED', 'HIGH'].includes(pk.tier)) p.push(`packages.${k}.tier invalid`);
    if (!Array.isArray(pk.mandatory) || pk.mandatory.length > 12) p.push(`packages.${k}.mandatory must be a list of at most 12`);
    else {
      const seen = new Set<string>();
      for (const m of pk.mandatory) {
        if (!/^[A-Za-z0-9_]{1,96}$/.test(m.code)) p.push(`packages.${k}.mandatory code ${m.code} invalid`);
        if (seen.has(m.code)) p.push(`packages.${k}.mandatory duplicate ${m.code}`);
        seen.add(m.code);
        if (m.klass !== undefined && m.klass !== 'COMPOUND_FEED') p.push(`packages.${k}.mandatory ${m.code} klass invalid`);
        if (!(m.minPercentDm > 0 && m.minPercentDm <= 40)) p.push(`packages.${k}.mandatory ${m.code} minPercentDm must be >0 and <=40`);
      }
      const total = pk.mandatory.reduce((s, m) => s + m.minPercentDm, 0);
      if (total > 60) p.push(`packages.${k}.mandatory minimums add up to ${total}% (max 60)`);
    }
  }
  if (c.growth) p.push(...validateGrowthConfig(c.growth));
  else p.push('growth is missing');
  return p;
}

/** Fills anything missing in a stored / submitted config from the defaults (shallow per section). */
export function mergeQurbaniConfig(partial: Partial<QurbaniConfig> | null | undefined): QurbaniConfig {
  const d = DEFAULT_QURBANI_CONFIG;
  const x = partial ?? {};
  const pkgs = {} as Record<QurbaniPackageKey, QurbaniPackageConfig>;
  for (const k of QURBANI_PACKAGE_KEYS) pkgs[k] = { ...d.packages[k], ...(x.packages?.[k] ?? {}) };
  return {
    version: 1,
    enabled: x.enabled ?? d.enabled,
    nameBn: x.nameBn ?? d.nameBn,
    eidDate: x.eidDate === undefined ? d.eidDate : x.eidDate,
    closeBeforeDays: x.closeBeforeDays ?? d.closeBeforeDays,
    meatYieldPercent: x.meatYieldPercent ?? d.meatYieldPercent,
    meatPriceTkPerKg: x.meatPriceTkPerKg ?? d.meatPriceTkPerKg,
    weightErrorPercent: x.weightErrorPercent ?? d.weightErrorPercent,
    tapeDivisor: x.tapeDivisor ?? d.tapeDivisor,
    packages: pkgs,
    growth: mergeGrowthConfig(x.growth),
  };
}

// ---------- calendar (Bangladesh = UTC+6) ----------

const DAY_MS = 86_400_000;

/** Today's calendar date in Bangladesh as a UTC-midnight timestamp. */
export function dhakaToday(now: Date): number {
  const t = now.getTime() + 6 * 3_600_000;
  return Math.floor(t / DAY_MS) * DAY_MS;
}

export interface CampaignWindow {
  open: boolean;
  /** Why it is closed. */
  closedReason?: 'DISABLED' | 'NO_DATE' | 'ENDED';
  eidDate: string | null;
  /** The last project day = Eid − closeBeforeDays (YYYY-MM-DD). */
  endDate: string | null;
  daysToEid: number | null;
  /** Feeding days from today until the project end date. */
  daysToEnd: number | null;
}

const iso = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

export function campaignWindow(c: QurbaniConfig, now: Date): CampaignWindow {
  if (!c.enabled) return { open: false, closedReason: 'DISABLED', eidDate: c.eidDate, endDate: null, daysToEid: null, daysToEnd: null };
  if (c.eidDate === null) return { open: false, closedReason: 'NO_DATE', eidDate: null, endDate: null, daysToEid: null, daysToEnd: null };
  const eid = Date.parse(`${c.eidDate}T00:00:00Z`);
  const end = eid - c.closeBeforeDays * DAY_MS;
  const today = dhakaToday(now);
  const daysToEid = Math.round((eid - today) / DAY_MS);
  const daysToEnd = Math.round((end - today) / DAY_MS);
  return {
    open: daysToEnd >= 1,
    ...(daysToEnd >= 1 ? {} : { closedReason: 'ENDED' as const }),
    eidDate: c.eidDate,
    endDate: iso(end),
    daysToEid,
    daysToEnd,
  };
}

// ---------- tape-measure weight ----------

export interface TapeEstimate {
  kg: number;
  minKg: number;
  maxKg: number;
  errorPercent: number;
}

export function validateTape(heartGirthCm: number, bodyLengthCm: number): string[] {
  const p: string[] = [];
  if (!(Number.isFinite(heartGirthCm) && heartGirthCm >= 80 && heartGirthCm <= 260)) p.push('heartGirthCm must be between 80 and 260');
  if (!(Number.isFinite(bodyLengthCm) && bodyLengthCm >= 70 && bodyLengthCm <= 240)) p.push('bodyLengthCm must be between 70 and 240');
  return p;
}

/** Schaeffer formula in centimetres, shown with the admin's ± error band. */
export function estimateWeightFromTape(heartGirthCm: number, bodyLengthCm: number, c: Pick<QurbaniConfig, 'tapeDivisor' | 'weightErrorPercent'>): TapeEstimate {
  const kg = (heartGirthCm * heartGirthCm * bodyLengthCm) / c.tapeDivisor;
  const f = c.weightErrorPercent / 100;
  const r1 = (v: number): number => Math.round(v * 10) / 10;
  return { kg: r1(kg), minKg: r1(kg * (1 - f)), maxKg: r1(kg * (1 + f)), errorPercent: c.weightErrorPercent };
}

// ---------- package projection ----------

export interface PackageProjection {
  days: number;
  gainKg: Range;
  /** Live weight at the project end (kg). Shown as a range, never priced. */
  liveWeightKg: Range;
  meatKg: Range;
  /** Meat value, BDT: low = least meat × lowest price; high = most meat × highest price. */
  meatValueTk: Range;
  medicineTk: Range;
  /** Mid-feeding body weight the ration was built for. */
  averageWeightKg: number;
  /** Mean daily gain over the whole period (min..max). With a breed this is weight-dependent. */
  adgKgPerDay: Range;
  /** Midpoint of `adgKgPerDay` — the gain the ration is built for. */
  midAdgKgPerDay: number;
  /** Present when the projection used a breed's weight-band table. */
  growth?: GrowthProjection | undefined;
}

const r0 = (v: number): number => Math.round(v);
const r1 = (v: number): number => Math.round(v * 10) / 10;

/**
 * Weight, meat and medicine at the project end. With `breed` the gain comes from that breed's weight-band table
 * and falls as the animal nears its mature size; without it the package's flat typical gain is used.
 */
export function projectPackage(c: QurbaniConfig, key: QurbaniPackageKey, currentWeightKg: number, days: number, breed?: GrowthBreed): PackageProjection {
  const pk = c.packages[key];
  let gainMin: number;
  let gainMax: number;
  let averageWeightKg: number;
  let adgKgPerDay: Range;
  let midAdgKgPerDay: number;
  let growth: GrowthProjection | undefined;
  if (breed) {
    growth = projectGrowth(c.growth, breed, key, currentWeightKg, days);
    gainMin = growth.gainKg.min;
    gainMax = growth.gainKg.max;
    averageWeightKg = growth.averageWeightKg;
    adgKgPerDay = growth.averageAdgKgPerDay;
    midAdgKgPerDay = growth.midAverageAdgKgPerDay;
  } else {
    gainMin = pk.adgKgPerDay.min * days;
    gainMax = pk.adgKgPerDay.max * days;
    const mid = (pk.adgKgPerDay.min + pk.adgKgPerDay.max) / 2;
    averageWeightKg = r1(currentWeightKg + (mid * days) / 2);
    adgKgPerDay = pk.adgKgPerDay;
    midAdgKgPerDay = Math.round(mid * 1000) / 1000;
  }
  const liveMin = currentWeightKg + gainMin;
  const liveMax = currentWeightKg + gainMax;
  const meatMin = (liveMin * c.meatYieldPercent.min) / 100;
  const meatMax = (liveMax * c.meatYieldPercent.max) / 100;
  return {
    days,
    gainKg: { min: r1(gainMin), max: r1(gainMax) },
    liveWeightKg: { min: r1(liveMin), max: r1(liveMax) },
    meatKg: { min: r1(meatMin), max: r1(meatMax) },
    meatValueTk: { min: r0(meatMin * c.meatPriceTkPerKg.min), max: r0(meatMax * c.meatPriceTkPerKg.max) },
    medicineTk: { min: r0((pk.medicineMonthlyTk.min * days) / 30), max: r0((pk.medicineMonthlyTk.max * days) / 30) },
    averageWeightKg,
    adgKgPerDay,
    midAdgKgPerDay,
    growth,
  };
}

/** Total cost (feed + medicine) and margin (meat value − cost), both as min..max ranges. */
export function costAndMargin(p: PackageProjection, feedCostTk: number): { totalCostTk: Range; marginTk: Range } {
  const total = { min: r0(feedCostTk + p.medicineTk.min), max: r0(feedCostTk + p.medicineTk.max) };
  return { totalCostTk: total, marginTk: { min: r0(p.meatValueTk.min - total.max), max: r0(p.meatValueTk.max - total.min) } };
}

export const midAdg = (c: QurbaniConfig, key: QurbaniPackageKey): number => {
  const a = c.packages[key].adgKgPerDay;
  return Math.round(((a.min + a.max) / 2) * 1000) / 1000;
};

