/**
 * Nutrient requirement calculator for ONE animal per day (pure, no DB).
 *
 * STATUS: DRAFT coefficients — to be reviewed and approved by the veterinarian
 * (draft → review → active, versioned) before farmers see any number.
 *
 * Basis: tropical standards (ICAR-NIANP 2013) as the main reference; maintenance, per-kg-milk, pregnancy and
 * young-growth coefficients are calibrated to the ICAR rows in icar-reference.ts (tested). Heavier growing /
 * fattening cattle use NRC beef equations (no ICAR rows found). Cross-checked with NRC 2001 / NASEM 2021.
 * ICAR numbers were gathered from secondary sources and MUST be verified against
 * the primary tables before activation. Minerals/vitamins are out of scope
 * (Ca/P are only reported as a gap signal).
 */
import type { RationPolicy, RationRequirement } from './types.js';


/**
 * Physiological groups the LP engine can formulate for:
 *  DAIRY = lactating cow · DRY_PREGNANT = pregnant, not milking · DRY_OPEN = not pregnant, not milking ·
 *  HEIFER = growing female · GROWING = growing male (also the legacy "growing" group) · FATTENING = finishing ·
 *  CALF = weaned calf, over ~3 months. Calves under 3 months are handled by core/preweaning.ts (milk + starter).
 */
export type FeedingPurpose = 'DAIRY' | 'FATTENING' | 'GROWING' | 'CALF' | 'DRY_PREGNANT' | 'DRY_OPEN' | 'HEIFER';
export type BreedGroup = 'CROSSBRED' | 'EXOTIC';

export interface AnimalProfile {
  purpose: FeedingPurpose;
  breedGroup: BreedGroup;
  bodyWeightKg: number;
  ageMonths?: number | undefined;
  /** Lactating cows. */
  milkKgPerDay?: number | undefined;
  milkFatPercent?: number | undefined;
  /** Target daily gain in kg (fattening / growing / calf / heifers). */
  targetAdgKg?: number | undefined;
  /** Days since conception (pregnant animals). Pregnancy cost applies from day 190. */
  gestationDay?: number | undefined;
}

/** Pregnancy add-on points (ICAR months 6-7, 7-8, 8-9 at mid-month) — ME in Mcal, CP in g, DM in kg per day. */
export interface PregnancyPoint { day: number; meMcal: number; cpG: number; dmKg: number }

/** Tunable coefficients (one versioned object so the admin table can replace them; draft → review → active). */
export interface RequirementCoefficients {
  version: string;
  /** MJ ME per kg metabolic weight (BW^0.75) for maintenance (ICAR: 0.1325 Mcal). */
  meMaintenancePerMetabolicKg: number;
  /** Total CP g per kg^0.75 for maintenance (ICAR rows). */
  cpMaintenancePerMetabolicKg: number;
  /** Maintenance DM intake as % of body weight (ICAR: 2.16). */
  dmMaintenancePercentBw: number;
  /** Milk: ME Mcal per kg = base + perFat × fat% (ICAR 3–6% rows). */
  milkMeMcalBase: number;
  milkMeMcalPerFatPercent: number;
  /** Milk CP g per kg (ICAR: 96). */
  milkCpGPerKg: number;
  /** Milk DM kg per kg = base + perFat × fat%. */
  milkDmBase: number;
  milkDmPerFatPercent: number;
  /** Efficiency of ME use for gain (NRC beef equation, mixed diets). */
  kgain: number;
  /** CP g per kg gain = max(min, intercept + perKgBw × BW) — fitted to ICAR young-growth rows. */
  cpPerKgGain: { intercept: number; perKgBw: number; min: number };
  /** 1 kg TDN ≈ 15.1 MJ ME. */
  mjMePerKgTdn: number;
  /** Pregnancy add-on from `pregnancyStartDay`; linear between points, extrapolated beyond the last (with a warning). */
  pregnancyStartDay: number;
  pregnancyTable: PregnancyPoint[];
  /** Maximum practical DM intake as % of body weight. */
  dmiCapPercentBw: Record<FeedingPurpose, number>;
  /** Fill limit: NDF intake as % of body weight. */
  ndfIntakeCapPercentBw: number;
  /** ADG ceilings, kg/day, by purpose and breed group (owner/admin sets). */
  adgCap: Record<FeedingPurpose, Record<BreedGroup, number>>;
  adgDefault: Record<FeedingPurpose, number>;
  /** Roughage share of ration DM (min/max) and minimum NDF %, by purpose. */
  roughageMin: Record<FeedingPurpose, number>;
  roughageMax: Record<FeedingPurpose, number>;
  /** Acidosis guard: most concentrate (everything that is not roughage) allowed, % of ration DM. DRAFT - vet review. */
  concentrateMax: Record<FeedingPurpose, number>;
  ndfMin: Record<FeedingPurpose, number>;
  /** Practical CP floor (% DM). */
  cpFloor: Record<FeedingPurpose, number>;
  /** Report-only mineral gap signals (% DM). */
  caMin: number;
  pMin: number;
  /** Energy density above which a ration is unrealistic for ruminants (MJ ME/kg DM). */
  meDensityPractical: number;
  /** Milk + starter schedule for calves under 3 months (core/preweaning.ts). */
  preWeaning: PreWeaningCoefficients;
  /** How the three rations are built (margins, concentrate kg guide, fibre bands, preferences). Older sets lack it: filled from the default. */
  rationPolicy: RationPolicy;
}

export interface AgeBand { fromDay: number; value: number }

/** DRAFT schedule for pre-weaning calves — every number needs the veterinarian's review. */
export interface PreWeaningCoefficients {
  /** Colostrum in the first 24 h as % of body weight, and the share for the FIRST feed (within ~1–2 h of birth). */
  colostrumPercentBw: number;
  colostrumFirstFeedPercentBw: number;
  /** Days on colostrum / transition milk before whole milk. */
  colostrumDays: number;
  /** Whole milk per day as % of body weight, and the absolute ceiling (litres/day). */
  milkPercentBw: number;
  milkMaxLitersPerDay: number;
  /** Feeds per day in the first 2 weeks and afterwards. */
  feedsPerDayEarly: number;
  feedsPerDayLater: number;
  /** Final days before weaning during which the milk is halved. */
  weaningTaperDays: number;
  /** Earliest / usual weaning age (days) and the starter intake (kg as-fed/day, 3 days running) that allows it. */
  weaningDayMin: number;
  weaningDayDefault: number;
  weaningStarterKgThreshold: number;
  /** Clean water from this day on. */
  waterFromDay: number;
  /** Starter offered as % of body weight (as-fed) by age; 0 before `starterStartDay`. */
  starterPercentBwByAge: AgeBand[];
  /** Green/dry forage (kg DM per 100 kg body weight) by age. */
  foragePercentBwDmByAge: AgeBand[];
  /** Starter ration targets (% of DM). */
  starter: { cpMin: number; tdnMin: number; ndfMin: number; ndfMax: number; roughageMax: number };
}

const MCAL = 4.184;

/** DRAFT (vet to confirm) — every number here is meant to be edited and activated from the admin panel. */
export const DEFAULT_RATION_POLICY: RationPolicy = {
  tierMargin: { ECONOMY: 1.0, BALANCED: 1.15, HIGH: 1.3 },
  tierCostSpread: 0.2,
  roughageBonus: { ECONOMY: 20, BALANCED: 10, HIGH: 0 },
  roughageFloorMax: 80,
  dairyConcentrate: { base: 1.0, perKgMilk: { ECONOMY: 0.45, BALANCED: 0.55, HIGH: 0.65 } },
  fatteningConcentratePercentBw: { ECONOMY: 0.9, BALANCED: 1.1, HIGH: 1.3 },
  tierSpread: 0.2,
  feedKgCapPer100kgBw: { energy: 0.6, byproduct: 0.5, protein: 0.4, molasses: 0.2 },
  roughagePairShare: { dryMin: 0.3, dryMax: 0.55 },
  guideRelaxMax: 1.5,
  lowYieldMilkKg: 40,
  lowYieldNdfCapPercentBw: 1.6,
  preferredDiscount: 0.25,
  limitedPenalty: 1.6,
};

/** Policy of an older / partial stored set: every missing number comes from the default (nested records merged key by key). */
export function completeRationPolicy(p: Partial<RationPolicy> | undefined): RationPolicy {
  const d = DEFAULT_RATION_POLICY;
  const x = p ?? {};
  return {
    ...d,
    ...x,
    tierMargin: { ...d.tierMargin, ...(x.tierMargin ?? {}) },
    roughageBonus: { ...d.roughageBonus, ...(x.roughageBonus ?? {}) },
    dairyConcentrate: { ...d.dairyConcentrate, ...(x.dairyConcentrate ?? {}), perKgMilk: { ...d.dairyConcentrate.perKgMilk, ...(x.dairyConcentrate?.perKgMilk ?? {}) } },
    fatteningConcentratePercentBw: { ...d.fatteningConcentratePercentBw, ...(x.fatteningConcentratePercentBw ?? {}) },
    feedKgCapPer100kgBw: { ...d.feedKgCapPer100kgBw, ...(x.feedKgCapPer100kgBw ?? {}) },
    roughagePairShare: { ...d.roughagePairShare, ...(x.roughagePairShare ?? {}) },
  };
}

export const DRAFT_COEFFICIENTS: RequirementCoefficients = {
  version: 'DRAFT-2026-11-C',
  meMaintenancePerMetabolicKg: 0.5544,
  cpMaintenancePerMetabolicKg: 4.87,
  dmMaintenancePercentBw: 2.16,
  milkMeMcalBase: 0.6,
  milkMeMcalPerFatPercent: 0.15,
  milkCpGPerKg: 96,
  milkDmBase: 0.261,
  milkDmPerFatPercent: 0.063,
  kgain: 0.42,
  cpPerKgGain: { intercept: 848, perKgBw: -1.8, min: 280 },
  mjMePerKgTdn: 15.1,
  pregnancyStartDay: 190,
  pregnancyTable: [
    { day: 197.6, meMcal: 2.3, cpG: 169, dmKg: 0.85 },
    { day: 228, meMcal: 2.67, cpG: 216, dmKg: 0.99 },
    { day: 258.4, meMcal: 3.05, cpG: 263, dmKg: 1.13 },
  ],
  dmiCapPercentBw: { DAIRY: 3.5, FATTENING: 3.0, GROWING: 2.8, CALF: 2.6, DRY_PREGNANT: 2.6, DRY_OPEN: 2.4, HEIFER: 2.8 },
  ndfIntakeCapPercentBw: 1.3,
  adgCap: {
    FATTENING: { CROSSBRED: 1.2, EXOTIC: 1.4 },
    GROWING: { CROSSBRED: 0.7, EXOTIC: 0.8 },
    CALF: { CROSSBRED: 0.6, EXOTIC: 0.7 },
    DAIRY: { CROSSBRED: 0.3, EXOTIC: 0.3 },
    DRY_PREGNANT: { CROSSBRED: 0.3, EXOTIC: 0.3 },
    DRY_OPEN: { CROSSBRED: 0.3, EXOTIC: 0.3 },
    HEIFER: { CROSSBRED: 0.6, EXOTIC: 0.7 },
  },
  adgDefault: { FATTENING: 0.8, GROWING: 0.5, CALF: 0.4, DAIRY: 0, DRY_PREGNANT: 0, DRY_OPEN: 0, HEIFER: 0.5 },
  roughageMin: { DAIRY: 40, FATTENING: 30, GROWING: 60, CALF: 35, DRY_PREGNANT: 60, DRY_OPEN: 60, HEIFER: 60 },
  roughageMax: { DAIRY: 75, FATTENING: 70, GROWING: 85, CALF: 75, DRY_PREGNANT: 90, DRY_OPEN: 100, HEIFER: 90 },
  concentrateMax: { DAIRY: 60, FATTENING: 65, GROWING: 50, CALF: 65, DRY_PREGNANT: 40, DRY_OPEN: 40, HEIFER: 50 },
  ndfMin: { DAIRY: 27, FATTENING: 25, GROWING: 30, CALF: 25, DRY_PREGNANT: 40, DRY_OPEN: 40, HEIFER: 35 },
  cpFloor: { DAIRY: 12, FATTENING: 11, GROWING: 12, CALF: 16, DRY_PREGNANT: 10, DRY_OPEN: 9, HEIFER: 12 },
  caMin: 0.5,
  pMin: 0.3,
  meDensityPractical: 11.5,
  preWeaning: {
    colostrumPercentBw: 10,
    colostrumFirstFeedPercentBw: 5,
    colostrumDays: 3,
    milkPercentBw: 10,
    milkMaxLitersPerDay: 6,
    feedsPerDayEarly: 3,
    feedsPerDayLater: 2,
    weaningTaperDays: 7,
    weaningDayMin: 56,
    weaningDayDefault: 70,
    weaningStarterKgThreshold: 0.6,
    waterFromDay: 3,
    starterPercentBwByAge: [
      { fromDay: 0, value: 0 },
      { fromDay: 7, value: 0.3 },
      { fromDay: 15, value: 0.8 },
      { fromDay: 29, value: 1.5 },
      { fromDay: 43, value: 2.2 },
      { fromDay: 57, value: 2.8 },
      { fromDay: 71, value: 3.0 },
    ],
    foragePercentBwDmByAge: [
      { fromDay: 0, value: 0 },
      { fromDay: 29, value: 0.3 },
      { fromDay: 57, value: 0.8 },
      { fromDay: 85, value: 1.2 },
    ],
    starter: { cpMin: 18, tdnMin: 72, ndfMin: 10, ndfMax: 30, roughageMax: 10 },
  },
  rationPolicy: DEFAULT_RATION_POLICY,
};

/** Old stored sets (before the 8-group model) lack the newer keys: fill them from the defaults so they stay usable. */
export function completeCoefficients(c: RequirementCoefficients): RequirementCoefficients {
  const d = DRAFT_COEFFICIENTS;
  const fill = <T>(cur: Record<FeedingPurpose, T> | undefined, def: Record<FeedingPurpose, T>): Record<FeedingPurpose, T> => ({ ...def, ...(cur ?? {}) });
  const adg = { ...d.adgCap };
  for (const k of PURPOSES) adg[k] = c.adgCap?.[k] ?? d.adgCap[k];
  return {
    ...c,
    dmiCapPercentBw: fill(c.dmiCapPercentBw, d.dmiCapPercentBw),
    adgCap: adg,
    adgDefault: fill(c.adgDefault, d.adgDefault),
    roughageMin: fill(c.roughageMin, d.roughageMin),
    roughageMax: fill(c.roughageMax, d.roughageMax),
    concentrateMax: fill(c.concentrateMax, d.concentrateMax),
    ndfMin: fill(c.ndfMin, d.ndfMin),
    cpFloor: fill(c.cpFloor, d.cpFloor),
    preWeaning: c.preWeaning ?? d.preWeaning,
    rationPolicy: completeRationPolicy(c.rationPolicy),
  };
}

export const PURPOSES: FeedingPurpose[] = ['DAIRY', 'FATTENING', 'GROWING', 'CALF', 'DRY_PREGNANT', 'DRY_OPEN', 'HEIFER'];
const BREEDS: BreedGroup[] = ['CROSSBRED', 'EXOTIC'];

const TIER_KEYS = ['ECONOMY', 'BALANCED', 'HIGH'] as const;

/** Problems of a ration policy (empty = usable). A missing policy is fine (the default is used); a present one must make sense. */
export function validateRationPolicy(raw: RationPolicy | undefined): string[] {
  if (raw === undefined) return [];
  const p: string[] = [];
  const x = completeRationPolicy(raw);
  const between = (name: string, v: unknown, lo: number, hi: number): void => {
    if (!(typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi)) p.push(`rationPolicy.${name} must be between ${lo} and ${hi}`);
  };
  for (const k of TIER_KEYS) {
    between(`tierMargin.${k}`, x.tierMargin[k], 1, 1.6);
    between(`roughageBonus.${k}`, x.roughageBonus[k], 0, 40);
    between(`dairyConcentrate.perKgMilk.${k}`, x.dairyConcentrate.perKgMilk[k], 0.1, 1.5);
    between(`fatteningConcentratePercentBw.${k}`, x.fatteningConcentratePercentBw[k], 0.3, 3);
  }
  if (!(x.tierMargin.ECONOMY <= x.tierMargin.BALANCED && x.tierMargin.BALANCED <= x.tierMargin.HIGH)) p.push('rationPolicy.tierMargin must not decrease from economy to high');
  if (!(x.roughageBonus.ECONOMY >= x.roughageBonus.BALANCED && x.roughageBonus.BALANCED >= x.roughageBonus.HIGH)) p.push('rationPolicy.roughageBonus must not increase from economy to high (economy keeps the most fibre)');
  if (!(x.dairyConcentrate.perKgMilk.ECONOMY <= x.dairyConcentrate.perKgMilk.BALANCED && x.dairyConcentrate.perKgMilk.BALANCED <= x.dairyConcentrate.perKgMilk.HIGH)) p.push('rationPolicy.dairyConcentrate.perKgMilk must not decrease from economy to high');
  if (!(x.fatteningConcentratePercentBw.ECONOMY <= x.fatteningConcentratePercentBw.BALANCED && x.fatteningConcentratePercentBw.BALANCED <= x.fatteningConcentratePercentBw.HIGH)) p.push('rationPolicy.fatteningConcentratePercentBw must not decrease from economy to high');
  between('roughageFloorMax', x.roughageFloorMax, 50, 95);
  between('dairyConcentrate.base', x.dairyConcentrate.base, 0, 4);
  between('guideRelaxMax', x.guideRelaxMax, 1, 2.5);
  between('tierSpread', x.tierSpread, 0, 0.5);
  between('tierCostSpread', x.tierCostSpread, 0, 1);
  for (const k of ['energy', 'byproduct', 'protein', 'molasses'] as const) between(`feedKgCapPer100kgBw.${k}`, x.feedKgCapPer100kgBw[k], 0, 3);
  between('roughagePairShare.dryMin', x.roughagePairShare.dryMin, 0.25, 0.9);
  between('roughagePairShare.dryMax', x.roughagePairShare.dryMax, 0.3, 0.95);
  if (x.roughagePairShare.dryMin > x.roughagePairShare.dryMax) p.push('rationPolicy.roughagePairShare.dryMin must not exceed dryMax');
  between('lowYieldMilkKg', x.lowYieldMilkKg, 0, 40);
  between('lowYieldNdfCapPercentBw', x.lowYieldNdfCapPercentBw, 0.8, 2.2);
  between('preferredDiscount', x.preferredDiscount, 0.05, 1);
  between('limitedPenalty', x.limitedPenalty, 1, 5);
  return p;
}

/** Returns a list of problems (empty = usable). Used before an admin set is saved or activated. */
export function validateCoefficients(c: RequirementCoefficients): string[] {
  const p: string[] = [];
  if (!c.version || !c.version.trim()) p.push('version is required');
  const pos = (name: string, v: number): void => {
    if (!(typeof v === 'number' && Number.isFinite(v) && v > 0)) p.push(`${name} must be a positive number`);
  };
  pos('meMaintenancePerMetabolicKg', c.meMaintenancePerMetabolicKg);
  pos('cpMaintenancePerMetabolicKg', c.cpMaintenancePerMetabolicKg);
  pos('dmMaintenancePercentBw', c.dmMaintenancePercentBw);
  pos('milkMeMcalBase', c.milkMeMcalBase);
  pos('milkCpGPerKg', c.milkCpGPerKg);
  pos('kgain', c.kgain);
  pos('mjMePerKgTdn', c.mjMePerKgTdn);
  pos('ndfIntakeCapPercentBw', c.ndfIntakeCapPercentBw);
  pos('meDensityPractical', c.meDensityPractical);
  if (!(c.kgain <= 1)) p.push('kgain must be ≤ 1');
  for (const k of PURPOSES) {
    for (const b of BREEDS) {
      const v = c.adgCap?.[k]?.[b];
      if (!(typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 3)) p.push(`adgCap.${k}.${b} must be between 0 and 3 kg/day`);
    }
    const d = c.adgDefault?.[k];
    if (!(typeof d === 'number' && Number.isFinite(d) && d >= 0)) p.push(`adgDefault.${k} must be ≥ 0`);
    else {
      for (const b of BREEDS) {
        const cap = c.adgCap?.[k]?.[b];
        if (typeof cap === 'number' && d > cap) p.push(`adgDefault.${k} (${d}) exceeds adgCap.${k}.${b} (${cap})`);
      }
    }
    const lo = c.roughageMin?.[k];
    const hi = c.roughageMax?.[k];
    if (!(typeof lo === 'number' && typeof hi === 'number' && lo >= 0 && hi <= 100 && lo <= hi)) p.push(`roughage range for ${k} must satisfy 0 ≤ min ≤ max ≤ 100`);
    const cmx = c.concentrateMax?.[k];
    if (cmx !== undefined && !(typeof cmx === 'number' && cmx >= 0 && cmx <= 100 && 100 - cmx <= (c.roughageMax?.[k] ?? 100))) p.push(`concentrateMax.${k} must be 0-100 and consistent with the roughage maximum`);
    const cap = c.dmiCapPercentBw?.[k];
    if (!(typeof cap === 'number' && cap >= c.dmMaintenancePercentBw && cap <= 6)) p.push(`dmiCapPercentBw.${k} must be between the maintenance intake and 6`);
    const nm = c.ndfMin?.[k];
    if (!(typeof nm === 'number' && nm >= 0 && nm <= 100)) p.push(`ndfMin.${k} out of range`);
    const cf = c.cpFloor?.[k];
    if (!(typeof cf === 'number' && cf >= 0 && cf <= 40)) p.push(`cpFloor.${k} out of range`);
  }
  const pw = c.preWeaning;
  if (!pw) p.push('preWeaning is required');
  else {
    const inRange = (name: string, v: number, lo: number, hi: number): void => {
      if (!(typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi)) p.push(`preWeaning.${name} must be between ${lo} and ${hi}`);
    };
    inRange('colostrumPercentBw', pw.colostrumPercentBw, 5, 20);
    inRange('colostrumFirstFeedPercentBw', pw.colostrumFirstFeedPercentBw, 2, 10);
    inRange('colostrumDays', pw.colostrumDays, 1, 7);
    inRange('milkPercentBw', pw.milkPercentBw, 5, 20);
    inRange('milkMaxLitersPerDay', pw.milkMaxLitersPerDay, 2, 12);
    inRange('feedsPerDayEarly', pw.feedsPerDayEarly, 1, 6);
    inRange('feedsPerDayLater', pw.feedsPerDayLater, 1, 6);
    inRange('weaningTaperDays', pw.weaningTaperDays, 0, 21);
    inRange('weaningDayMin', pw.weaningDayMin, 28, 120);
    inRange('weaningDayDefault', pw.weaningDayDefault, 28, 120);
    inRange('weaningStarterKgThreshold', pw.weaningStarterKgThreshold, 0.2, 2);
    inRange('waterFromDay', pw.waterFromDay, 0, 14);
    if (pw.weaningDayDefault < pw.weaningDayMin) p.push('preWeaning.weaningDayDefault must be ≥ weaningDayMin');
    for (const [name, bands] of [['starterPercentBwByAge', pw.starterPercentBwByAge], ['foragePercentBwDmByAge', pw.foragePercentBwDmByAge]] as const) {
      if (!Array.isArray(bands) || bands.length < 1) p.push(`preWeaning.${name} needs at least one band`);
      else {
        for (let i = 0; i < bands.length; i++) {
          if (!(bands[i]!.value >= 0 && bands[i]!.value <= 10)) p.push(`preWeaning.${name}[${i}] out of range`);
          if (i > 0 && !(bands[i]!.fromDay > bands[i - 1]!.fromDay)) p.push(`preWeaning.${name} days must be increasing`);
        }
      }
    }
    const st = pw.starter;
    if (!(st && st.cpMin >= 10 && st.cpMin <= 30 && st.tdnMin >= 55 && st.tdnMin <= 90 && st.ndfMin >= 0 && st.ndfMax > st.ndfMin && st.ndfMax <= 60 && st.roughageMax >= 0 && st.roughageMax <= 30)) {
      p.push('preWeaning.starter targets out of range');
    }
  }
  p.push(...validateRationPolicy(c.rationPolicy));
  const t = c.pregnancyTable;
  if (!Array.isArray(t) || t.length < 2) p.push('pregnancyTable needs at least two points');
  else {
    for (let i = 1; i < t.length; i++) if (!(t[i]!.day > t[i - 1]!.day)) p.push('pregnancyTable days must be increasing');
    for (const x of t) if (!(x.meMcal >= 0 && x.cpG >= 0 && x.dmKg >= 0)) p.push('pregnancyTable values must be ≥ 0');
  }
  return p;
}

/** Builds a new versioned set from a base plus changes; throws when the result is not valid. */
export function mergeCoefficients(base: RequirementCoefficients, changes: Partial<RequirementCoefficients> & { version: string }): RequirementCoefficients {
  const merged: RequirementCoefficients = { ...base, ...changes };
  const problems = validateCoefficients(merged);
  if (problems.length > 0) throw new Error(`Invalid coefficients: ${problems.join('; ')}`);
  return merged;
}

export interface RequirementBreakdown {
  metabolicWeight: number;
  meMaintenanceMj: number;
  meMilkMj: number;
  meGainMj: number;
  mePregnancyMj: number;
  meTotalMj: number;
  cpTotalG: number;
  dmIntakeKg: number;
  dmIntakeDemandKg: number;
  dmIntakeCapKg: number;
  adgKg: number;
}

export interface RequirementWarning {
  code: string;
  message: string;
}

export interface RequirementResult {
  coefficientVersion: string;
  requirement: RationRequirement;
  breakdown: RequirementBreakdown;
  warnings: RequirementWarning[];
}

const round = (v: number, d = 2): number => Math.round(v * 10 ** d) / 10 ** d;

function pregnancyAddOn(day: number, c: RequirementCoefficients): { meMcal: number; cpG: number; dmKg: number; extrapolated: boolean } {
  const t = c.pregnancyTable;
  const first = t[0]!;
  const last = t[t.length - 1]!;
  const lerp = (a: PregnancyPoint, b: PregnancyPoint, d: number): { meMcal: number; cpG: number; dmKg: number } => {
    const f = (d - a.day) / (b.day - a.day);
    return { meMcal: a.meMcal + f * (b.meMcal - a.meMcal), cpG: a.cpG + f * (b.cpG - a.cpG), dmKg: a.dmKg + f * (b.dmKg - a.dmKg) };
  };
  let seg: { meMcal: number; cpG: number; dmKg: number };
  if (day <= first.day) seg = lerp(first, t[1]!, day); // from start day up to the first point: same slope backwards
  else if (day >= last.day) seg = lerp(t[t.length - 2]!, last, day);
  else {
    let i = 1;
    while (i < t.length - 1 && day > t[i]!.day) i++;
    seg = lerp(t[i - 1]!, t[i]!, day);
  }
  // ~9th month starts one table step after the last point's mid-month (last.day + 15.2 days): beyond it we extrapolate.
  const extrapolated = day > last.day + 15.2;
  return { meMcal: Math.max(0, seg.meMcal), cpG: Math.max(0, seg.cpG), dmKg: Math.max(0, seg.dmKg), extrapolated };
}

/**
 * DRAFT (vet to confirm): a hard ceiling on the concentrate share of dry matter that no stored (admin) value can raise —
 * the stricter of the two always wins, like the ingredient caps. Finishing cattle on village feeds are kept well below
 * the feed-lot figures, so there is always plenty of fibre (straw + grass) in the ration.
 */
export const CONCENTRATE_SAFETY_CEILING: Partial<Record<FeedingPurpose, number>> = { FATTENING: 60 };

function concentrateCeiling(c: RequirementCoefficients, purpose: FeedingPurpose): number {
  const stored = c.concentrateMax?.[purpose] ?? DRAFT_COEFFICIENTS.concentrateMax[purpose];
  const ceil = CONCENTRATE_SAFETY_CEILING[purpose];
  return ceil === undefined ? stored : Math.min(stored, ceil);
}

export function computeRequirement(a: AnimalProfile, c: RequirementCoefficients = DRAFT_COEFFICIENTS): RequirementResult {
  const warnings: RequirementWarning[] = [];
  if (!(a.bodyWeightKg > 0)) throw new Error('bodyWeightKg must be positive');
  const bw = a.bodyWeightKg;
  const mw = bw ** 0.75;

  if ((a.purpose === 'CALF' || a.purpose === 'HEIFER' || a.purpose === 'GROWING') && a.ageMonths !== undefined && a.ageMonths < 3) {
    warnings.push({ code: 'CALF_UNDER_3_MONTHS', message: 'Calves under 3 months depend on milk and starter — use the pre-weaning schedule (core/preweaning.ts), not this ration.' });
  }

  // ---- gain
  const cap = c.adgCap[a.purpose][a.breedGroup];
  let adg = a.targetAdgKg ?? c.adgDefault[a.purpose];
  if (adg < 0) adg = 0;
  if (adg > cap) {
    warnings.push({ code: 'ADG_CAPPED', message: `Target gain ${adg} kg/day exceeds the ceiling ${cap}; capped.` });
    adg = cap;
  }

  // ---- milk (ICAR per-kg rows, linear in fat %)
  const milk = a.purpose === 'DAIRY' ? Math.max(0, a.milkKgPerDay ?? 0) : 0;
  const gestationDay = a.purpose === 'DRY_OPEN' ? undefined : a.gestationDay;
  const fat = a.milkFatPercent ?? 4;
  const meMilkMj = milk * (c.milkMeMcalBase + c.milkMeMcalPerFatPercent * fat) * MCAL;
  const dmMilkKg = milk * (c.milkDmBase + c.milkDmPerFatPercent * fat);

  // ---- gain energy: NRC beef NEg = 0.0557·EQSBW^0.75·ADG^1.097 (Mcal) ÷ kgain
  const eqsbw = 0.891 * bw;
  const megMcal = 0.0557 * eqsbw ** 0.75 * adg ** 1.097;
  const meGainMj = adg > 0 ? (megMcal * MCAL) / c.kgain : 0;
  const cpPerKgGain = Math.max(c.cpPerKgGain.min, c.cpPerKgGain.intercept + c.cpPerKgGain.perKgBw * bw);

  // ---- pregnancy add-on (ICAR monthly steps)
  let mePregMj = 0;
  let cpPreg = 0;
  let dmPreg = 0;
  if (gestationDay !== undefined && gestationDay >= c.pregnancyStartDay) {
    const pa = pregnancyAddOn(gestationDay, c);
    mePregMj = pa.meMcal * MCAL;
    cpPreg = pa.cpG;
    dmPreg = pa.dmKg;
    if (pa.extrapolated) {
      warnings.push({ code: 'PREGNANCY_TABLE_EXTRAPOLATED', message: 'Beyond the last ICAR month available (cow month 9–10 not found); the add-on is extrapolated.' });
    }
  }

  const meMaint = c.meMaintenancePerMetabolicKg * mw;
  const meTotal = meMaint + meMilkMj + meGainMj + mePregMj;
  const cpTotal = c.cpMaintenancePerMetabolicKg * mw + milk * c.milkCpGPerKg + adg * cpPerKgGain + cpPreg;

  // ---- dry matter intake
  const capKg = (c.dmiCapPercentBw[a.purpose] / 100) * bw;
  let demandKg: number;
  if (a.purpose === 'DAIRY' || a.purpose === 'DRY_PREGNANT' || a.purpose === 'DRY_OPEN') demandKg = (c.dmMaintenancePercentBw / 100) * bw + dmMilkKg + dmPreg;
  else demandKg = ((c.dmiCapPercentBw[a.purpose] * 0.9) / 100) * bw;
  const dmi = Math.min(Math.max(demandKg, 0.015 * bw), capKg);

  const meDensity = meTotal / dmi;
  if (meDensity > c.meDensityPractical) {
    warnings.push({ code: 'ENERGY_DENSITY_TOO_HIGH', message: `Needs ${round(meDensity)} MJ ME/kg DM; above the practical limit ${c.meDensityPractical}. Lower the target milk/gain.` });
  }

  const cpPct = Math.max((cpTotal / 1000 / dmi) * 100, c.cpFloor[a.purpose]);
  const ageCp = a.ageMonths !== undefined ? (a.ageMonths < 6 ? 18 : a.ageMonths < 12 ? 14 : 0) : 0;
  const minCp = Math.max(cpPct, a.purpose === 'CALF' || a.purpose === 'GROWING' || a.purpose === 'HEIFER' ? ageCp : 0);

  // Low-yield dairy cows can eat more fibre per kg body weight than the high-yield cap assumes; without this a roughage-based
  // ration for a 5–10 kg cow is called "too much fibre" and the optimiser fills the gap with grain.
  const policy = completeRationPolicy(c.rationPolicy);
  // Animals that live mostly on forage (growing / heifers / dry cows) and low-yield cows may eat more fibre per kg body weight than a
  // high-yield cow; with the 1.3 cap their rations were forced toward grain and little grass.
  const forageAnimal = a.purpose === 'GROWING' || a.purpose === 'HEIFER' || a.purpose === 'DRY_PREGNANT' || a.purpose === 'DRY_OPEN';
  const ndfCapBw = (a.purpose === 'DAIRY' && milk < policy.lowYieldMilkKg) || forageAnimal ? Math.max(c.ndfIntakeCapPercentBw, policy.lowYieldNdfCapPercentBw) : c.ndfIntakeCapPercentBw;
  const ndfMax = (((ndfCapBw / 100) * bw) / dmi) * 100;

  const requirement: RationRequirement = {
    dmIntakeKg: round(dmi),
    minimums: {
      cp: round(minCp),
      tdn: round((meTotal / c.mjMePerKgTdn / dmi) * 100),
      me: round(meDensity),
      ndf: c.ndfMin[a.purpose],
      ca: c.caMin,
      p: c.pMin,
    },
    maximums: { ndf: round(Math.min(ndfMax, 80)) },
    // acidosis guard: concentrate may not exceed concentrateMax, i.e. roughage is at least 100 - concentrateMax
    roughageMinPercentDm: Math.max(c.roughageMin[a.purpose], 100 - concentrateCeiling(c, a.purpose)),
    roughageMaxPercentDm: c.roughageMax[a.purpose],
    concentrateMaxPercentDm: concentrateCeiling(c, a.purpose),
    bodyWeightKg: bw,
    ...(milk > 0 ? { milkKgPerDay: milk } : {}),
    policy,
  };

  return {
    coefficientVersion: c.version,
    requirement,
    breakdown: {
      metabolicWeight: round(mw),
      meMaintenanceMj: round(meMaint),
      meMilkMj: round(meMilkMj),
      meGainMj: round(meGainMj),
      mePregnancyMj: round(mePregMj),
      meTotalMj: round(meTotal),
      cpTotalG: round(cpTotal, 0),
      dmIntakeKg: round(dmi),
      dmIntakeDemandKg: round(demandKg),
      dmIntakeCapKg: round(capKg),
      adgKg: adg,
    },
    warnings,
  };
}
