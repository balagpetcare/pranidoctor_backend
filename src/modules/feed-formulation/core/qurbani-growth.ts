/**
 * Weight-dependent daily gain (ADG) for the Qurbani project — pure maths, no DB / framework imports.
 *
 * Why: a 100 kg and a 500 kg animal do not gain alike, and a native animal never gains like a Holstein-cross.
 * For every breed group the admin keeps a table: weight band x package -> min..max kg/day. The gain at an exact
 * weight is interpolated between band mid-points, and the whole feeding period is integrated day by day, so the
 * gain falls as the animal approaches its mature size (it does not stay flat for 160 days).
 *
 * Every number here is an admin-editable DRAFT estimate until verified against literature / field weigh-ins;
 * each breed carries an `evidence` tag so the admin screen can show which rows are only estimates.
 */
import type { QurbaniPackageKey, Range } from './qurbani.js';

/**
 * Catalogue breed code (the breed the farmer picks in the app, e.g. LOCAL, SAHIWAL_CROSS, RED_CHITTAGONG).
 * Each catalogue breed has its own growth table; there is no separate "group" layer in between.
 */
export type GrowthBreed = string;
/** Used only when a breed has no table yet (e.g. a breed just added to the catalogue). */
export const FALLBACK_GROWTH_BREED: GrowthBreed = 'CROSSBRED';

export type GrowthEvidence = 'ESTIMATE' | 'LITERATURE' | 'FIELD_VERIFIED';

/** One weight band (kg, lower bound included, upper bound excluded) with the gain each package can reach. */
export interface GrowthBand {
  fromKg: number;
  toKg: number;
  adg: Record<QurbaniPackageKey, Range>;
}

export interface GrowthBreedConfig {
  /** Bangla name shown to admin and farmer (normally the catalogue label). */
  nameBn: string;
  /** Typical mature live weight of a steer / bull of this group, kg. Gain fades towards it. */
  matureWeightKg: number;
  /** Highest daily gain this group can reach at its best weight (HIGH package ceiling), kg/day. */
  peakAdgKgPerDay: number;
  evidence: GrowthEvidence;
  /** Free note for the admin (source, what to verify). */
  note?: string | undefined;
  bands: GrowthBand[];
}

export interface GrowthConfig {
  /** Days at the start when the animal is still adapting to the concentrate ration. */
  adaptationDays: number;
  /** Gain multiplier during the adaptation days (0.3..1). */
  adaptationFactor: number;
  /** One table per catalogue breed code. */
  breeds: Record<GrowthBreed, GrowthBreedConfig>;
}

/** The table for a catalogue breed code; undefined when that breed has no table. */
export function resolveGrowthBreed(g: GrowthConfig, breedCode: string | undefined | null): GrowthBreed | undefined {
  if (!breedCode) return undefined;
  const c = breedCode.trim().toUpperCase();
  return g.breeds?.[c] ? c : undefined;
}

/** The breed whose table is really used: the requested one, else the fallback. */
export function growthBreedOrFallback(g: GrowthConfig, breed: GrowthBreed | undefined | null): GrowthBreed {
  return resolveGrowthBreed(g, breed) ?? FALLBACK_GROWTH_BREED;
}

const KEYS: readonly QurbaniPackageKey[] = ['HIGH', 'MEDIUM', 'LOW'];

/** Share of the weight-band ceiling each package reaches (min..max). */
export const PACKAGE_SHARE_OF_CEILING: Record<QurbaniPackageKey, Range> = {
  HIGH: { min: 0.85, max: 1.0 },
  MEDIUM: { min: 0.55, max: 0.7 },
  LOW: { min: 0.15, max: 0.3 },
};

/** Ceiling as a share of the peak, by weight as a share of the mature weight. Piecewise linear. */
const CURVE: readonly (readonly [number, number])[] = [
  [0.1, 0.45],
  [0.2, 0.65],
  [0.3, 0.9],
  [0.4, 1.0],
  [0.6, 1.0],
  [0.75, 0.75],
  [0.9, 0.45],
  [1.0, 0.4],
  [1.15, 0.25],
  [1.3, 0.15],
];

export function curveShare(weightOverMature: number): number {
  const first = CURVE[0]!;
  const last = CURVE[CURVE.length - 1]!;
  if (weightOverMature <= first[0]) return first[1];
  if (weightOverMature >= last[0]) return last[1];
  for (let i = 1; i < CURVE.length; i++) {
    const a = CURVE[i - 1]!;
    const b = CURVE[i]!;
    if (weightOverMature <= b[0]) return a[1] + ((b[1] - a[1]) * (weightOverMature - a[0])) / (b[0] - a[0]);
  }
  return last[1];
}

const BAND_EDGES = [0, 100, 150, 200, 250, 300, 350, 400, 450, 500, 550, 600, 2000] as const;
const r2 = (v: number): number => Math.round(v * 100) / 100;
const r1 = (v: number): number => Math.round(v * 10) / 10;

/** Builds a full band table from a breed's mature weight and peak gain (the admin can then edit any cell). */
export function buildBands(matureWeightKg: number, peakAdgKgPerDay: number): GrowthBand[] {
  const bands: GrowthBand[] = [];
  for (let i = 0; i < BAND_EDGES.length - 1; i++) {
    const fromKg = BAND_EDGES[i]!;
    const toKg = BAND_EDGES[i + 1]!;
    // First band is "up to 100 kg" (mid 75), last is "600 kg and above" (mid 650).
    const mid = i === 0 ? 75 : i === BAND_EDGES.length - 2 ? 650 : (fromKg + toKg) / 2;
    const ceiling = peakAdgKgPerDay * curveShare(mid / matureWeightKg);
    const adg = {} as Record<QurbaniPackageKey, Range>;
    for (const k of KEYS) {
      const s = PACKAGE_SHARE_OF_CEILING[k];
      adg[k] = { min: r2(ceiling * s.min), max: r2(ceiling * s.max) };
    }
    bands.push({ fromKg, toKg, adg });
  }
  return bands;
}

const breed = (nameBn: string, matureWeightKg: number, peakAdgKgPerDay: number, note: string): GrowthBreedConfig => ({
  nameBn,
  matureWeightKg,
  peakAdgKgPerDay,
  evidence: 'ESTIMATE',
  note,
  bands: buildBands(matureWeightKg, peakAdgKgPerDay),
});

export const DEFAULT_GROWTH_CONFIG: GrowthConfig = {
  adaptationDays: 14,
  adaptationFactor: 0.7,
  breeds: {
    LOCAL: breed('দেশি', 350, 0.75, 'খসড়া অনুমান: দেশি গরুর ফিডলট গবেষণা (BLRI/BAU) থেকে মিলিয়ে নিন।'),
    RED_CHITTAGONG: breed('রেড চিটাগং', 400, 0.85, 'খসড়া অনুমান: লাল চট্টগ্রামের BLRI ফিডলট ফল থেকে মিলিয়ে নিন।'),
    SAHIWAL_CROSS: breed('শাহিওয়াল ক্রস', 500, 1.0, 'খসড়া অনুমান: শাহিওয়াল-ক্রস ষাঁড়ের ফিডলট ফল থেকে মিলিয়ে নিন।'),
    JERSEY_CROSS: breed('জার্সি ক্রস', 450, 1.0, 'খসড়া অনুমান: জার্সি-ক্রস ষাঁড়ের ফিডলট ফল থেকে মিলিয়ে নিন।'),
    HOLSTEIN_CROSS: breed('হলস্টেইন ফ্রিজিয়ান ক্রস', 650, 1.4, 'খসড়া অনুমান: হলস্টাইন-ক্রস ষাঁড়ের ফিডলট ফল থেকে মিলিয়ে নিন।'),
    CROSSBRED: breed('সংকর (অন্যান্য)', 600, 1.3, 'খসড়া অনুমান: ব্রাহমান/সিমেন্টাল-ক্রস (BCB-1 ক্রস) ফিডলট ফল থেকে মিলিয়ে নিন। অন্য কোনো জাতের টেবিল না থাকলে এটি ব্যবহার হয়।'),
  },
};

/** Fills missing breeds / fields from the defaults. A stored breed keeps its own bands. */
export function mergeGrowthConfig(partial: Partial<GrowthConfig> | null | undefined): GrowthConfig {
  const d = DEFAULT_GROWTH_CONFIG;
  const x = partial ?? {};
  const breeds: Record<GrowthBreed, GrowthBreedConfig> = { ...d.breeds };
  for (const [k, v] of Object.entries(x.breeds ?? {})) {
    if (!v || k === 'PABNA') continue; // PABNA was an early group name; the catalogue has no such breed
    const code = k === 'NATIVE' ? 'LOCAL' : k; // NATIVE was the early name of LOCAL
    const def = d.breeds[code];
    breeds[code] = def
      ? { ...def, ...v, nameBn: v.nameBn || def.nameBn, bands: v.bands?.length ? v.bands : def.bands }
      : { ...v, nameBn: v.nameBn || code };
  }
  return { adaptationDays: x.adaptationDays ?? d.adaptationDays, adaptationFactor: x.adaptationFactor ?? d.adaptationFactor, breeds };
}

export function validateGrowthConfig(g: GrowthConfig): string[] {
  const p: string[] = [];
  if (!(Number.isInteger(g.adaptationDays) && g.adaptationDays >= 0 && g.adaptationDays <= 45)) p.push('growth.adaptationDays must be an integer 0..45');
  if (!(g.adaptationFactor >= 0.3 && g.adaptationFactor <= 1)) p.push('growth.adaptationFactor must be 0.3..1');
  if (!g.breeds?.[FALLBACK_GROWTH_BREED]) p.push(`growth.breeds.${FALLBACK_GROWTH_BREED} is required (used when a breed has no table)`);
  for (const b of Object.keys(g.breeds ?? {})) {
    if (!/^[A-Z0-9_]{1,40}$/.test(b)) p.push(`growth.breeds key ${b} is invalid`);
    const c = g.breeds[b];
    if (!c) {
      p.push(`growth.breeds.${b} is missing`);
      continue;
    }
    if (!c.nameBn || !c.nameBn.trim()) p.push(`growth.${b}.nameBn is required`);
    if (!(c.matureWeightKg >= 100 && c.matureWeightKg <= 1200)) p.push(`growth.${b}.matureWeightKg must be 100..1200`);
    if (!(c.peakAdgKgPerDay > 0 && c.peakAdgKgPerDay <= 2.5)) p.push(`growth.${b}.peakAdgKgPerDay must be >0 and <=2.5`);
    if (!['ESTIMATE', 'LITERATURE', 'FIELD_VERIFIED'].includes(c.evidence)) p.push(`growth.${b}.evidence invalid`);
    if (!Array.isArray(c.bands) || c.bands.length < 2 || c.bands.length > 24) {
      p.push(`growth.${b}.bands must have 2..24 rows`);
      continue;
    }
    c.bands.forEach((band, i) => {
      const at = `growth.${b}.bands[${i}]`;
      if (i === 0 && band.fromKg !== 0) p.push(`${at}.fromKg must be 0 (the first band starts at 0)`);
      if (!(band.toKg > band.fromKg)) p.push(`${at}.toKg must be greater than fromKg`);
      const next = c.bands[i + 1];
      if (next && next.fromKg !== band.toKg) p.push(`${at} and the next band must touch (toKg = next fromKg)`);
      if (i === c.bands.length - 1 && band.toKg < 1000) p.push(`${at}.toKg of the last band must be at least 1000`);
      for (const k of KEYS) {
        const r = band.adg?.[k];
        if (!r || !(Number.isFinite(r.min) && Number.isFinite(r.max) && r.min >= 0 && r.max <= 2.5 && r.min <= r.max)) p.push(`${at}.adg.${k} must be min<=max within 0..2.5`);
      }
      if (band.adg?.HIGH && band.adg?.MEDIUM && band.adg?.LOW) {
        if (band.adg.HIGH.max < band.adg.MEDIUM.max || band.adg.MEDIUM.max < band.adg.LOW.max) p.push(`${at}: gain must go high >= medium >= low`);
      }
    });
  }
  return p;
}

// ---------- evaluation ----------

type Side = 'min' | 'max';

/** Gain (kg/day) at an exact weight: linear between neighbouring band mid-points, flat beyond the ends. */
export function adgAtWeight(c: GrowthBreedConfig, key: QurbaniPackageKey, weightKg: number, side: Side): number {
  const bands = c.bands;
  const mids = bands.map((b, i) => (i === 0 ? Math.min(75, b.toKg / 2) : i === bands.length - 1 ? b.fromKg + 50 : (b.fromKg + b.toKg) / 2));
  const val = (i: number): number => bands[i]!.adg[key][side];
  if (weightKg <= mids[0]!) return val(0);
  const last = bands.length - 1;
  if (weightKg >= mids[last]!) return val(last);
  for (let i = 1; i < bands.length; i++) {
    if (weightKg <= mids[i]!) {
      const t = (weightKg - mids[i - 1]!) / (mids[i]! - mids[i - 1]!);
      return val(i - 1) + (val(i) - val(i - 1)) * t;
    }
  }
  return val(last);
}

export interface GrowthPoint {
  day: number;
  weightKg: Range;
}

export interface GrowthProjection {
  days: number;
  gainKg: Range;
  endWeightKg: Range;
  /** Average live weight over the feeding period (mid of both paths) — the ration is built for this. */
  averageWeightKg: number;
  /** Mean daily gain over the period (min..max) and its midpoint. */
  averageAdgKgPerDay: Range;
  midAverageAdgKgPerDay: number;
  /** Gain at today's weight (before adaptation), min..max. */
  adgNowKgPerDay: Range;
  /** Weight every ~30 days and at the end. */
  monthly: GrowthPoint[];
  /** The animal is already near its mature size: little gain is possible whatever is fed. */
  nearMatureWeight: boolean;
}

export function projectGrowth(g: GrowthConfig, b: GrowthBreed, key: QurbaniPackageKey, startWeightKg: number, days: number): GrowthProjection {
  const c = g.breeds[b] ?? g.breeds[FALLBACK_GROWTH_BREED]!;
  const n = Math.max(0, Math.round(days));
  const path = (side: Side): { weights: number[]; avgW: number } => {
    const weights = [startWeightKg];
    let w = startWeightKg;
    let sum = 0;
    for (let d = 0; d < n; d++) {
      const f = d < g.adaptationDays ? g.adaptationFactor : 1;
      sum += w;
      w += adgAtWeight(c, key, w, side) * f;
      weights.push(w);
    }
    return { weights, avgW: n > 0 ? sum / n : startWeightKg };
  };
  const lo = path('min');
  const hi = path('max');
  const gainMin = (lo.weights[n] ?? startWeightKg) - startWeightKg;
  const gainMax = (hi.weights[n] ?? startWeightKg) - startWeightKg;
  const monthly: GrowthPoint[] = [];
  for (let d = 30; d < n; d += 30) monthly.push({ day: d, weightKg: { min: r1(lo.weights[d]!), max: r1(hi.weights[d]!) } });
  if (n > 0) monthly.push({ day: n, weightKg: { min: r1(lo.weights[n]!), max: r1(hi.weights[n]!) } });
  const avgAdg = { min: n > 0 ? r2(gainMin / n) : 0, max: n > 0 ? r2(gainMax / n) : 0 };
  return {
    days: n,
    gainKg: { min: r1(gainMin), max: r1(gainMax) },
    endWeightKg: { min: r1(startWeightKg + gainMin), max: r1(startWeightKg + gainMax) },
    averageWeightKg: r1((lo.avgW + hi.avgW) / 2),
    averageAdgKgPerDay: avgAdg,
    midAverageAdgKgPerDay: r2((avgAdg.min + avgAdg.max) / 2),
    adgNowKgPerDay: { min: r2(adgAtWeight(c, key, startWeightKg, 'min')), max: r2(adgAtWeight(c, key, startWeightKg, 'max')) },
    monthly,
    nearMatureWeight: startWeightKg >= c.matureWeightKg * 0.95,
  };
}
