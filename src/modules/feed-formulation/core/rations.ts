/** Builds the three rations shown to the farmer (economy / balanced / high-performance) and a rule-based recommendation. */
import { formulateRation } from './formulate.js';
import type { FormulationIngredient, FormulationResult, FormulationStatus, IngredientClass, NutrientKey, RationRequirement } from './types.js';
import { buildMealPlan, buildNotices, buildSafety, SAFETY_GATE_DRAFT, type MealPlan, type RationNotice, type SafetyReport } from './meals.js';
import { completeRationPolicy, DEFAULT_RATION_POLICY, type FeedingPurpose } from './requirement.js';
import type { RationPolicy } from './types.js';

export type RationTier = 'ECONOMY' | 'BALANCED' | 'HIGH';

/** Safety margin over the computed requirement for each tier (draft, vet-reviewable). */
export const TIER_MARGIN: Record<RationTier, number> = DEFAULT_RATION_POLICY.tierMargin;

/** The ration policy of the requirement (from the active set), or the default when the requirement carries none. */
const completed = new WeakMap<object, RationPolicy>();
export const policyOf = (requirement: RationRequirement): RationPolicy => {
  const raw = requirement.policy;
  if (!raw) return DEFAULT_RATION_POLICY;
  let p = completed.get(raw);
  if (!p) {
    p = completeRationPolicy(raw);
    completed.set(raw, p);
  }
  return p;
};
const marginOf = (tier: RationTier, requirement: RationRequirement): number => policyOf(requirement).tierMargin[tier];

export interface TierRation {
  tier: RationTier;
  margin: number;
  result: FormulationResult;
  withinBudget: boolean;
  /** Same feed mix as the economy ration (so showing it adds nothing). */
  sameAsEconomy: boolean;
  pros: string[];
  cons: string[];
  /** The day split into morning / noon / evening sittings (null when no ration could be built). */
  meals: MealPlan | null;
  /** Acidosis guard summary: concentrate share vs. the ceiling. */
  safety: SafetyReport;
  /** Short notices (tap for detail). */
  notices: RationNotice[];
  /** true = every nutrient requirement is met AND the safety gate passes. Only qualified rations are offered to the farmer. */
  qualified: boolean;
  /** Why a ration is not qualified (unmet nutrients / safety reasons), in Bengali. Empty when qualified. */
  unmetBn: string[];
}

/** The same requirement met with only green fodder/silage, or only dry roughage (straw) - for farms that lack one of them. */
export interface RoughageAlternative {
  kind: 'NO_GREEN' | 'NO_DRY';
  labelBn: string;
  status: FormulationStatus;
  costTk: number;
  lines: { code: string; nameBn: string; klass: IngredientClass; asFedKg: number; dmKg: number }[];
  meals: MealPlan | null;
}

export interface RationSet {
  rations: TierRation[];
  /** Present only when the farmer chose both green and dry roughage. */
  roughageAlternatives: RoughageAlternative[];
  recommended: RationTier | null;
  recommendationReasons: string[];
  /** When NO ration qualifies: what stands in the way (shown to the farmer with what to add). */
  unqualifiedReasonsBn: string[];
  /** Feeds the farmer did NOT pick that the system added on its own (from the catalogue) because his own feeds could not complete a ration. */
  addedCodes: string[];
}

const isGreenClass = (k: IngredientClass): boolean => k === 'GREEN_FODDER' || k === 'SILAGE';

export function buildRoughageAlternatives(
  ingredients: FormulationIngredient[],
  requirement: RationRequirement,
  budgetTkPerDay?: number,
): RoughageAlternative[] {
  const usable = ingredients.filter((i) => Number.isFinite(i.priceTkPerKgAsFed));
  const hasGreen = usable.some((i) => isGreenClass(i.klass));
  const hasDry = usable.some((i) => i.klass === 'DRY_ROUGHAGE');
  if (!(hasGreen && hasDry)) return [];
  const variants: { kind: RoughageAlternative['kind']; labelBn: string; keep: (i: FormulationIngredient) => boolean }[] = [
    { kind: 'NO_GREEN', labelBn: 'ঘাস না থাকলে (শুধু খড় দিয়ে)', keep: (i) => !isGreenClass(i.klass) },
    { kind: 'NO_DRY', labelBn: 'খড় না থাকলে (শুধু ঘাস দিয়ে)', keep: (i) => i.klass !== 'DRY_ROUGHAGE' },
  ];
  const out: RoughageAlternative[] = [];
  for (const v of variants) {
    const result = formulateRation(ingredients.filter(v.keep), requirement, {
      minimumMargin: Math.min(marginOf('BALANCED', requirement), 1.08),
      ...(budgetTkPerDay !== undefined ? { budgetTkPerDay } : {}),
    });
    if (result.lines.length === 0 || !(result.status === 'OPTIMAL' || result.status === 'BUDGET_TOO_LOW')) continue;
    out.push({
      kind: v.kind,
      labelBn: v.labelBn,
      status: result.status,
      costTk: result.totals.costTk,
      lines: result.lines.map((l) => ({ code: l.code, nameBn: l.nameBn, klass: l.klass, asFedKg: l.asFedKg, dmKg: l.dmKg })),
      meals: buildMealPlan(result, requirement),
    });
  }
  return out;
}

/**
 * DRAFT (vet to confirm): when both green fodder/silage and straw are in the ration, straw is kept between these
 * shares of the ROUGHAGE dry matter, so the animal cannot be fed grass only. Fed as one chopped, mixed lot.
 */
export const ROUGHAGE_PAIR_DRAFT = { dryMinShare: 0.5, dryMaxShare: 0.85 } as const;

/**
 * DRAFT (vet to confirm): per-feed ceiling, % of total dry matter, by feed class — so no single concentrate (maize, bran,
 * polish, cake) can dominate the ration. Molasses has its own, lower ceiling. A feed the package REQUIRES at a higher
 * minimum keeps that minimum. Relaxed (with a warning) when the targets cannot be met under them.
 */
export const INGREDIENT_SHARE_CAP_DRAFT: Partial<Record<IngredientClass, number>> = {
  ENERGY_CONCENTRATE: 20,
  BYPRODUCT: 15,
  PROTEIN_CONCENTRATE: 12,
};
export const MOLASSES_SHARE_CAP_DRAFT = 8;

/** Minerals (DCP, mineral mix) are only a few per cent of the dry matter. */
export const MINERAL_SHARE_CAP_DRAFT = 2;

/** Every nutrient is enforced, calcium and phosphorus included — a ration is only offered when ALL requirements are met. */
export const ALL_HARD_NUTRIENTS: NutrientKey[] = ['cp', 'tdn', 'me', 'ndf', 'ca', 'p'];

/** Most of one feed (kg as-fed per day) the policy allows for this animal, or undefined for no cap. Relaxed at most 1.5x. */
function kgCapPercentDm(ing: FormulationIngredient, scale: number | null, requirement: RationRequirement): number | undefined {
  const bw = requirement.bodyWeightKg;
  const dmi = requirement.dmIntakeKg;
  if (!(bw !== undefined && bw > 0 && dmi > 0 && ing.dmPercent > 0)) return undefined;
  const caps = policyOf(requirement).feedKgCapPer100kgBw;
  const per100 = ing.code.toUpperCase().includes('MOLASSES')
    ? caps.molasses
    : ing.klass === 'ENERGY_CONCENTRATE'
      ? caps.energy
      : ing.klass === 'BYPRODUCT'
        ? caps.byproduct
        : ing.klass === 'PROTEIN_CONCENTRATE'
          ? caps.protein
          : 0;
  if (!(per100 > 0)) return undefined;
  const kg = ((per100 * bw) / 100) * Math.min(scale ?? 1.5, 1.5);
  return Math.min(60, ((kg * ing.dmPercent) / 100 / dmi) * 100);
}

function withShareCaps(ingredients: FormulationIngredient[], scale: number | null, requirement: RationRequirement): FormulationIngredient[] {
  return ingredients.map((ing) => {
    let base: number | undefined;
    if (ing.klass === 'MINERAL') base = MINERAL_SHARE_CAP_DRAFT;
    else if (scale !== null) {
      const raw = ing.code.toUpperCase().includes('MOLASSES') ? MOLASSES_SHARE_CAP_DRAFT : INGREDIENT_SHARE_CAP_DRAFT[ing.klass];
      base = raw === undefined ? undefined : Math.min(raw * scale, 60);
    }
    const kgCap = ing.klass === 'MINERAL' ? undefined : kgCapPercentDm(ing, scale, requirement);
    if (kgCap !== undefined) base = base === undefined ? kgCap : Math.min(base, kgCap);
    if (base === undefined) return ing;
    const cap = Math.max(base, ing.minPercentDm ?? 0);
    return { ...ing, maxPercentDm: ing.maxPercentDm === undefined ? cap : Math.min(ing.maxPercentDm, cap) };
  });
}

/**
 * The search ladder, strictest first. Each rung keeps every safety rule (concentrate ceiling, starchy-grain ceiling,
 * straw share) and relaxes only COMFORT rules: how tightly one feed is capped and how large the straw share must be.
 */
const LADDER: { capScale: number | null; pair: (pol: RationPolicy) => { dryMinShare: number; dryMaxShare: number } }[] = [
  { capScale: 1, pair: (p) => ({ dryMinShare: p.roughagePairShare.dryMin, dryMaxShare: p.roughagePairShare.dryMax }) },
  { capScale: 1.25, pair: (p) => ({ dryMinShare: p.roughagePairShare.dryMin, dryMaxShare: Math.min(0.95, p.roughagePairShare.dryMax + 0.1) }) },
  { capScale: 1.5, pair: (p) => ({ dryMinShare: Math.max(SAFETY_GATE_DRAFT.minDryShareOfRoughage, p.roughagePairShare.dryMin - 0.05), dryMaxShare: Math.min(0.95, p.roughagePairShare.dryMax + 0.2) }) },
  { capScale: 2, pair: () => ({ dryMinShare: SAFETY_GATE_DRAFT.minDryShareOfRoughage, dryMaxShare: 0.85 }) },
  { capScale: null, pair: () => ({ dryMinShare: SAFETY_GATE_DRAFT.minDryShareOfRoughage, dryMaxShare: 0.9 }) },
];

/** Margins to try for a tier, richest first. A higher tier that can only reach a lower margin falls back step by step. */
const marginsFor = (tier: RationTier, requirement: RationRequirement): number[] => {
  const m = marginOf(tier, requirement);
  return m <= 1 ? [1] : [...[1, 0.75, 0.5, 0.3, 0.15].map((f) => 1 + (m - 1) * f), 1];
};

const solvedStatus = (r: FormulationResult): boolean => r.status === 'OPTIMAL' || r.status === 'BUDGET_TOO_LOW';

/** Every nutrient met (none below its minimum or above its maximum). */
const nutrientsMet = (r: FormulationResult): boolean => r.lines.length > 0 && r.nutrients.every((n) => n.status === 'met' || n.status === 'info');

const NUTRIENT_BN: Record<string, string> = { cp: 'প্রোটিন', tdn: 'TDN', me: 'শক্তি (ME)', ndf: 'আঁশ (NDF)', ca: 'ক্যালসিয়াম', p: 'ফসফরাস' };

function unmetReasons(r: FormulationResult, safety: SafetyReport): string[] {
  const out: string[] = [];
  if (r.lines.length === 0) return ['এই খাবার দিয়ে কোনো রেশন তৈরি করা যায়নি'];
  for (const n of r.nutrients) {
    if (n.status === 'below_min') out.push(`${NUTRIENT_BN[n.nutrient] ?? n.nutrient} কম পড়ছে`);
    if (n.status === 'above_max') out.push(`${NUTRIENT_BN[n.nutrient] ?? n.nutrient} বেশি হয়ে যাচ্ছে`);
  }
  out.push(...safety.blockReasonsBn);
  return out;
}

/**
 * The deep search for ONE tier: walk margins (richest first) × the ladder (strictest first) and keep the first ration that
 * meets every nutrient AND passes the safety gate. If none does, return the closest effort, marked not qualified.
 */
/** A mineral that was explicitly asked for (a calcium source, a premix) may take part in a calf ration; only vitamins / additives stay out.
 *  Calcium / phosphorus are not hard limits for a calf, so a mineral enters only when it is forced (min share) — never on cost alone. */
const CALF_EXCLUDED: IngredientClass[] = ['ADDITIVE'];

function searchTierAt(
  tier: RationTier,
  ingredients: FormulationIngredient[],
  requirement: RationRequirement,
  budgetTkPerDay: number | undefined,
  purpose: FeedingPurpose,
  costCap?: number,
): { result: FormulationResult; margin: number; qualified: boolean; safety: SafetyReport; unmet: string[] } {
  if (purpose === 'CALF') {
    // A weaned calf eats a grain-rich ration by design: no share caps and no grain ceiling. But it still needs real straw beside
    // the grass (the safety gate), so the straw share is enforced, and a richer tier steps back margin by margin until it solves.
    const pol = policyOf(requirement);
    const pairs = [
      { dryMinShare: pol.roughagePairShare.dryMin, dryMaxShare: Math.min(0.95, pol.roughagePairShare.dryMax + 0.1) },
      { dryMinShare: SAFETY_GATE_DRAFT.minDryShareOfRoughage, dryMaxShare: 0.9 },
    ];
    const budgetOpt = budgetTkPerDay !== undefined ? { budgetTkPerDay } : {};
    for (const margin of marginsFor(tier, requirement)) {
      for (const pair of pairs) {
        const result = formulateRation(ingredients, requirement, { ...budgetOpt, minimumMargin: margin, roughagePair: pair, noPairRelax: true, excludedClasses: CALF_EXCLUDED });
        // calcium / phosphorus are reported, not enforced, for a calf (a mineral product supplies them) - same as before this search was added
        if (!solvedStatus(result) || !result.lines.length || result.nutrients.some((n) => n.status !== 'met' && n.status !== 'info' && n.nutrient !== 'ca' && n.nutrient !== 'p')) continue;
        const safety = buildSafety(result, requirement);
        if (!safety.blocked) return { result, margin, qualified: true, safety, unmet: [] };
      }
    }
    // nothing complete and safe: report the closest effort (never offered for use)
    const margin = marginOf(tier, requirement);
    const result = formulateRation(ingredients, requirement, { minimumMargin: margin, roughagePair: pairs[1]!, ...budgetOpt, excludedClasses: CALF_EXCLUDED });
    const safety = buildSafety(result, requirement);
    return { result, margin, qualified: false, safety, unmet: unmetReasons(result, safety) };
  }
  const base = {
    hardNutrients: ALL_HARD_NUTRIENTS,
    excludedClasses: [] as IngredientClass[],
    starchyGrainMaxPercentDm: SAFETY_GATE_DRAFT.maxStarchyGrainPercentDm,
    ...(budgetTkPerDay !== undefined ? { budgetTkPerDay } : {}),
  };
  for (const margin of marginsFor(tier, requirement)) {
    for (const rung of LADDER) {
      const result = formulateRation(withShareCaps(ingredients, rung.capScale, requirement), requirement, { ...base, minimumMargin: margin, roughagePair: rung.pair(policyOf(requirement)), noPairRelax: true });
      if (!solvedStatus(result) || !nutrientsMet(result)) continue;
      // spend level of the tier: the richest margin whose cost stays within the cap (cap = the tier below x (1 + cost spread))
      if (costCap !== undefined && valueTk(result) > costCap + 0.01) continue;
      const safety = buildSafety(result, requirement);
      if (!safety.blocked) return { result, margin, qualified: true, safety, unmet: [] };
    }
  }
  if (costCap !== undefined) return { result: formulateRation([], requirement), margin: marginOf(tier, requirement), qualified: false, safety: buildSafety(formulateRation([], requirement), requirement), unmet: ['cap'] };
  // Nothing meets everything: report the closest effort (never offered for use) — protein/energy/fibre enforced, calcium/phosphorus reported.
  const margin = marginOf(tier, requirement);
  const budgetOpt = budgetTkPerDay !== undefined ? { budgetTkPerDay } : {};
  let closest = formulateRation(withShareCaps(ingredients, 1.5, requirement), requirement, { minimumMargin: margin, roughagePair: { dryMinShare: policyOf(requirement).roughagePairShare.dryMin, dryMaxShare: Math.min(0.95, policyOf(requirement).roughagePairShare.dryMax + 0.2) }, ...budgetOpt });
  if (closest.lines.length === 0) closest = formulateRation(withShareCaps(ingredients, null, requirement), requirement, { minimumMargin: margin, ...budgetOpt });
  if (closest.lines.length === 0) closest = formulateRation(ingredients, requirement, { minimumMargin: 1, ...budgetOpt });
  const safety = buildSafety(closest, requirement);
  return { result: closest, margin, qualified: false, safety, unmet: unmetReasons(closest, safety) };
}

/**
 * DRAFT (vet to confirm): the three rations differ in HOW MUCH FIBRE they keep, not only in the nutrient margin. The cheaper
 * the tier, the more roughage (straw + grass) and the less concentrate it must keep: economy is the leanest ration that still
 * keeps the animal healthy, high is the richest the safety ceiling allows. Each value is percentage points ADDED to the
 * stored roughage floor of the purpose. A tier that cannot be built under its band steps back toward the stored floor
 * (never below it), so the stored floor / concentrate ceiling remain the only hard limits.
 */
export const TIER_ROUGHAGE_BONUS_DRAFT: Record<RationTier, number> = DEFAULT_RATION_POLICY.roughageBonus;
/** The roughage floor of a tier is never pushed above this share of the dry matter (a ration needs some concentrate). */
export const TIER_ROUGHAGE_FLOOR_MAX_DRAFT = DEFAULT_RATION_POLICY.roughageFloorMax;

/**
 * DRAFT (vet to confirm): a guide for how much concentrate (as-fed kg) a tier may give, tied to what the animal produces or
 * weighs, so a ration cannot drift to the grain ceiling just because grain is cheap per nutrient.
 *   dairy      : base + perKgMilk x milk (kg/day)           e.g. 8 kg milk: economy 4.6 / balanced 5.4 / high 6.2 kg
 *   fattening  : % of body weight                            e.g. 300 kg  : economy 2.4 / balanced 3.3 / high 4.2 kg
 * Other purposes have no kg guide (their % ceilings apply).
 */
export const CONCENTRATE_KG_GUIDE_DRAFT = {
  DAIRY: DEFAULT_RATION_POLICY.dairyConcentrate,
  FATTENING: { percentBw: DEFAULT_RATION_POLICY.fatteningConcentratePercentBw },
} as const;
/** The guide is relaxed in 4 equal steps up to `guideRelaxMax` (default 1.5: 1, 1.17, 1.33, 1.5) before the tier falls back to the stored ceiling. */
export const guideSteps = (policy: RationPolicy): number[] => [0, 1, 2, 3].map((i) => Math.round((1 + ((policy.guideRelaxMax - 1) * i) / 3) * 1000) / 1000);
const CONC_DM_OF_ASFED = 0.9;

export function concentrateKgGuide(tier: RationTier, purpose: FeedingPurpose, requirement: RationRequirement): number | null {
  if (purpose === 'DAIRY') {
    const milk = requirement.milkKgPerDay;
    const d = policyOf(requirement).dairyConcentrate;
    return milk !== undefined && milk > 0 ? d.base + d.perKgMilk[tier] * milk : null;
  }
  if (purpose === 'FATTENING') {
    const bw = requirement.bodyWeightKg;
    return bw !== undefined && bw > 0 ? (policyOf(requirement).fatteningConcentratePercentBw[tier] / 100) * bw : null;
  }
  return null;
}

const round1 = (v: number): number => Math.round(v * 10) / 10;

/**
 * Requirements to try for a tier, strictest first; the stored requirement is always tried last by the caller.
 * With a kg guide the roughage floor follows from it (100 - the concentrate share the guide allows); without one the tier's
 * roughage bonus is used. The floor never drops below the stored one nor rises above TIER_ROUGHAGE_FLOOR_MAX_DRAFT.
 */
export function tierBandRequirements(tier: RationTier, purpose: FeedingPurpose, requirement: RationRequirement): RationRequirement[] {
  const base = requirement.roughageMinPercentDm ?? 0;
  if (base <= 0) return [];
  const pol = policyOf(requirement);
  const top = Math.min(pol.roughageFloorMax, requirement.roughageMaxPercentDm ?? 100);
  const floors: number[] = [];
  const guide = concentrateKgGuide(tier, purpose, requirement);
  if (guide !== null && requirement.dmIntakeKg > 0) {
    for (const s of guideSteps(pol)) {
      const concPct = ((guide * s * CONC_DM_OF_ASFED) / requirement.dmIntakeKg) * 100;
      floors.push(round1(Math.min(top, Math.max(base, 100 - concPct))));
    }
  } else {
    const bonus = pol.roughageBonus[tier];
    for (const f of [1, 0.75, 0.5, 0.25]) floors.push(round1(Math.min(top, base + bonus * f)));
  }
  return [...new Set(floors)]
    .filter((f) => f > base)
    .map((f) => ({ ...requirement, roughageMinPercentDm: f, concentrateMaxPercentDm: Math.min(requirement.concentrateMaxPercentDm ?? 100, round1(100 - f)) }));
}

/** Roughage floors of a tier's bands (for reporting / tests). */
export function roughageFloorsFor(tier: RationTier, requirement: RationRequirement, purpose: FeedingPurpose = 'GROWING'): number[] {
  const base = requirement.roughageMinPercentDm ?? 0;
  return [...tierBandRequirements(tier, purpose, requirement).map((r) => r.roughageMinPercentDm ?? base), base];
}

/** One tier: try its band first, then step back toward the stored requirement; the last attempt is the plain search. */
function searchTier(
  tier: RationTier,
  ingredients: FormulationIngredient[],
  requirement: RationRequirement,
  budgetTkPerDay: number | undefined,
  purpose: FeedingPurpose,
  costCap?: number,
): { result: FormulationResult; margin: number; qualified: boolean; safety: SafetyReport; unmet: string[] } {
  if (purpose === 'CALF') return searchTierAt(tier, ingredients, requirement, budgetTkPerDay, purpose);
  for (const band of tierBandRequirements(tier, purpose, requirement)) {
    const f = searchTierAt(tier, ingredients, band, budgetTkPerDay, purpose, costCap);
    if (f.qualified) return f;
  }
  return searchTierAt(tier, ingredients, requirement, budgetTkPerDay, purpose, costCap);
}

/** true when the feeds can make a complete, safe ration at the plain (economy) margin. */
export function canCompleteRation(ingredients: FormulationIngredient[], requirement: RationRequirement, purpose: FeedingPurpose): boolean {
  if (purpose === 'CALF' || ingredients.length === 0) return false;
  return searchTierAt('ECONOMY', ingredients, requirement, undefined, purpose).qualified;
}

/**
 * "What must be added?" when the farmer's feeds (plus the catalogue feeds already tried) cannot complete a ration.
 * `candidates` are the remaining catalogue feeds. Returns feasible=false when even ALL of them together cannot complete it
 * (the target itself is beyond what feed can give); otherwise the smallest set of candidates found by dropping feeds one by
 * one (dearest first) while the ration stays complete.
 */
export function adviseFeeds(
  base: FormulationIngredient[],
  candidates: FormulationIngredient[],
  requirement: RationRequirement,
  purpose: FeedingPurpose,
): { feasible: boolean; addCodes: string[] } {
  if (!canCompleteRation([...base, ...candidates], requirement, purpose)) return { feasible: false, addCodes: [] };
  // Dearest first, but a mineral supplement is dropped LAST: when only calcium / phosphorus is short, the advice should be the
  // mineral product, not a cheap feed that happens to carry some calcium (e.g. banana stem).
  const rank = (i: FormulationIngredient): number => (i.klass === 'MINERAL' ? 1 : 0);
  let needed = [...candidates].sort((a, b) => rank(a) - rank(b) || b.priceTkPerKgAsFed - a.priceTkPerKgAsFed);
  for (const c of [...needed]) {
    const trial = needed.filter((x) => x.code !== c.code);
    if (canCompleteRation([...base, ...trial], requirement, purpose)) needed = trial;
  }
  return { feasible: true, addCodes: needed.map((n) => n.code) };
}

const signature = (r: FormulationResult): string =>
  r.lines.map((l) => `${l.code}:${l.percentDm.toFixed(0)}`).join('|');

/** Daily worth of a ration: market value of everything fed (own stock included); the cash cost when no value is known. */
export const valueTk = (r: FormulationResult): number => (r.totals.marketValueTk > 0 ? r.totals.marketValueTk : r.totals.costTk);

export function buildRationSet(
  ingredients: FormulationIngredient[],
  requirement: RationRequirement,
  purpose: FeedingPurpose,
  budgetTkPerDay?: number,
  /**
   * Catalogue feeds the farmer did not pick. They are used ONLY when his own feeds cannot complete a tier (not qualified),
   * or when a tier would just repeat a cheaper one — so the farmer always gets three distinct, complete rations.
   */
  extras: FormulationIngredient[] = [],
): RationSet {
  const roughageAlternatives = buildRoughageAlternatives(ingredients, requirement, budgetTkPerDay);
  const tiers: RationTier[] = ['ECONOMY', 'BALANCED', 'HIGH'];
  const farmerCodes = new Set(ingredients.map((i) => i.code));
  // Tiers are ordered by what the ration is WORTH per day (own stock at market price, PD products included) - the figure the farmer
  // sees as the total - so low < mid < high holds for farms with their own feed too, not only for the cash they spend.
  const costOf = (f: { result: FormulationResult }): number => valueTk(f.result);
  const spreadCost = policyOf(requirement).tierCostSpread;
  const useCap = budgetTkPerDay === undefined && purpose !== 'CALF';

  // 1) ECONOMY = the cheapest safe ration: the roughage-first (band) search and the plain search are both tried, the cheaper wins,
  //    so a richer tier can never end up cheaper than it. His own feeds first; the catalogue feeds only when they cannot complete it.
  const cheapestEconomy = (pool: FormulationIngredient[]) => {
    const banded = searchTier('ECONOMY', pool, requirement, budgetTkPerDay, purpose);
    if (purpose === 'CALF') return banded;
    const plain = searchTierAt('ECONOMY', pool, requirement, budgetTkPerDay, purpose);
    if (plain.qualified && (!banded.qualified || costOf(plain) < costOf(banded) - 0.01)) return plain;
    return banded;
  };
  let pool = ingredients;
  let ecoFound = cheapestEconomy(pool);
  if (!ecoFound.qualified && extras.length > 0 && purpose !== 'CALF') {
    const w = cheapestEconomy([...ingredients, ...extras]);
    if (w.qualified) {
      ecoFound = w;
      pool = [...ingredients, ...extras];
    }
  }
  const founds = [ecoFound];
  // 2) BALANCED / HIGH use the same feeds and may spend up to `tierCostSpread` more than the tier below, buying the richest
  //    nutrient margin that fits (so the three really are three spend levels: minimum, middle, high).
  for (let i = 1; i < tiers.length; i++) {
    const prev = founds[i - 1]!;
    let f: ReturnType<typeof searchTier> | null = null;
    if (useCap && prev.qualified) {
      const cap = costOf(prev) * (1 + spreadCost);
      const c = searchTier(tiers[i]!, pool, requirement, budgetTkPerDay, purpose, cap);
      if (c.qualified) f = c;
    }
    founds.push(f ?? searchTier(tiers[i]!, pool, requirement, budgetTkPerDay, purpose));
  }
  if (extras.length > 0 && purpose !== 'CALF') {
    const all = [...ingredients, ...extras];
    // a tier his own feeds cannot complete: keep searching with the catalogue feeds added
    founds.forEach((f, i) => {
      if (f.qualified) return;
      const w = searchTier(tiers[i]!, all, requirement, budgetTkPerDay, purpose);
      if (w.qualified) founds[i] = w;
    });
    // a richer tier that only repeats a cheaper one: look for a genuinely different ration with the catalogue feeds added
    const seen: string[] = [];
    founds.forEach((f, i) => {
      const dup = f.qualified && seen.includes(signature(f.result));
      if (i > 0 && dup) {
        const w = searchTier(tiers[i]!, all, requirement, budgetTkPerDay, purpose);
        if (w.qualified && !seen.includes(signature(w.result))) founds[i] = w;
      }
      const cur = founds[i]!;
      if (cur.qualified) seen.push(signature(cur.result));
    });
  }
  // The three rations must really differ: each richer tier keeps at least `tierSpread` more concentrate (dry-matter share) than the one
  // below it. Tried at the full spread first, then smaller steps; a tier that cannot reach any of them keeps what it has (never unsafe:
  // every attempt still has to pass the safety gate and the concentrate ceiling).
  if (purpose !== 'CALF') {
    const spread = policyOf(requirement).tierSpread;
    for (let i = 1; i < tiers.length; i++) {
      const prev = founds[i - 1]!;
      const cur = founds[i]!;
      if (!prev.qualified) continue;
      const prevPct = prev.safety.concentratePercentDm;
      const ceiling = requirement.concentrateMaxPercentDm ?? 100;
      for (const f of [1, 0.7, 0.4]) {
        const target = prevPct * (1 + spread * f);
        if (cur.qualified && cur.safety.concentratePercentDm >= target - 0.3) break;
        if (target > ceiling - 1) continue;
        const req2: RationRequirement = { ...requirement, roughageMaxPercentDm: Math.min(requirement.roughageMaxPercentDm ?? 100, round1(100 - target)) };
        const cap = useCap && prev.qualified ? costOf(prev) * (1 + spreadCost) : undefined;
        const w = searchTier(tiers[i]!, pool, req2, budgetTkPerDay, purpose, cap);
        if (w.qualified && w.safety.concentratePercentDm >= target - 0.6 && costOf(w) >= costOf(prev) - 0.01) {
          founds[i] = w;
          break;
        }
      }
    }
  }
  const addedCodes = [...new Set(founds.filter((f) => f.qualified).flatMap((f) => f.result.lines.map((l) => l.code)))].filter((c) => !farmerCodes.has(c));
  const rations: TierRation[] = tiers.map((tier, ti) => {
    const found = founds[ti]!;
    const { result, safety } = found;
    const withinBudget = budgetTkPerDay === undefined || (result.status === 'OPTIMAL' && result.totals.costTk <= budgetTkPerDay + 1e-6);
    const meals = buildMealPlan(result, requirement);
    const notices = buildNotices(result, requirement, safety, meals, { purpose, budgetTkPerDay, hasAlternatives: roughageAlternatives.length > 0 });
    return { tier, margin: found.margin, result, withinBudget, sameAsEconomy: false, pros: [], cons: [], meals, safety, notices, qualified: found.qualified, unmetBn: found.unmet };
  });

  const eco = rations[0]!;
  // A higher tier must never cost less than a lower one. When it does, the two swap their rations, so low < mid < high always holds
  // (the cheaper ration is the lower tier, whatever feeds it is built from).
  const takeFrom = (a: TierRation, b: TierRation): void => {
    Object.assign(a, { margin: b.margin, result: b.result, withinBudget: b.withinBudget, meals: b.meals, safety: b.safety, notices: b.notices });
  };
  for (let pass = 0; pass < rations.length; pass++) {
    for (let i = rations.length - 1; i > 0; i--) {
      const hi = rations[i]!;
      const lo = rations[i - 1]!;
      if (hi.qualified && lo.qualified && valueTk(lo.result) > valueTk(hi.result) + 0.01) {
        const loCopy = { ...lo };
        takeFrom(lo, hi);
        takeFrom(hi, loCopy as TierRation);
      }
    }
  }
  for (const [i, r] of rations.slice(1).entries()) {
    const cheaper = rations.slice(0, i + 1).filter((c) => c.qualified);
    r.sameAsEconomy = r.qualified && cheaper.some((c) => signature(r.result) === signature(c.result));
  }

  // pros / cons from the numbers (never invented)
  const ecoCost = eco.result.totals.costTk;
  for (const r of rations) {
    const cost = r.result.totals.costTk;
    if (!r.qualified) {
      for (const u of r.unmetBn) r.cons.push(u);
    } else if (r.result.status === 'OPTIMAL') {
      r.pros.push(`সব পুষ্টির চাহিদা পূরণ হয় (নিরাপত্তা মার্জিন ${Math.round((r.margin - 1) * 100)}%)`);
      if (r.tier === 'ECONOMY' && rations.every((o) => !o.qualified || o.result.totals.costTk >= r.result.totals.costTk - 0.01)) r.pros.push('সবচেয়ে কম নগদ খরচ');
      if (r.result.lines.some((l) => l.source === 'OWN')) r.pros.push('নিজের মজুত আগে ব্যবহার হয়েছে');
      else if (cost > ecoCost) r.cons.push(`সাশ্রয়ী রেশনের চেয়ে দৈনিক ${(cost - ecoCost).toFixed(1)} টাকা বেশি`);
      if (r.tier === 'ECONOMY') r.cons.push('চাহিদার সীমায় — খাবারের মান কমলে ঘাটতি হতে পারে');
      if (r.tier === 'HIGH') r.pros.push('উৎপাদন/ওজন বৃদ্ধির বাড়তি নিরাপত্তা');
      r.pros.push(`ঘাস-খড় ${Math.round(r.safety.roughagePercentDm)}%, দানাদার ${Math.round(r.safety.concentratePercentDm)}% (শুষ্ক পদার্থে)`);
    } else if (r.result.status === 'BUDGET_TOO_LOW') {
      const min = r.result.minCostTk;
      r.cons.push(
        min !== undefined && budgetTkPerDay !== undefined
          ? `নগদ বাজেটে হচ্ছে না; সব চাহিদা পূরণে ন্যূনতম নগদ খরচ ${min.toFixed(1)} টাকা, বাজেট ${budgetTkPerDay.toFixed(1)} টাকা — ঘাটতি ${(min - budgetTkPerDay).toFixed(1)} টাকা/দিন`
          : `নগদ বাজেটে হচ্ছে না; ন্যূনতম খরচ ${min?.toFixed(1) ?? '?'} টাকা`,
      );
    } else if (r.result.status === 'RELAXED') {
      r.cons.push('সব চাহিদা পূরণ করা যায়নি — ঘাটতির তালিকা দেখুন');
    } else {
      r.cons.push('এই উপাদান দিয়ে রেশন তৈরি করা যায়নি');
    }
    if (budgetTkPerDay !== undefined && r.result.status === 'OPTIMAL') {
      r.pros.push(r.withinBudget ? 'বাজেটের মধ্যে' : 'বাজেটের বাইরে');
    }
  }

  // ---- recommendation
  const reasons: string[] = [];
  const ok = (t: TierRation): boolean => t.qualified && t.result.status === 'OPTIMAL' && t.withinBudget;
  const byTier = (t: RationTier): TierRation => rations.find((r) => r.tier === t)!;
  let rec: RationTier | null = null;

  const preferHigh = purpose === 'DAIRY' || purpose === 'DRY_PREGNANT' || purpose === 'CALF' || purpose === 'HEIFER';
  const order: RationTier[] = preferHigh ? ['BALANCED', 'ECONOMY'] : ['BALANCED', 'ECONOMY'];
  for (const t of order) {
    if (ok(byTier(t))) { rec = t; break; }
  }
  if (rec === 'BALANCED') {
    reasons.push('সব চাহিদা পূরণ করে নিরাপত্তা মার্জিনসহ এবং বাজেটের মধ্যে — সাধারণভাবে সবচেয়ে নিরাপদ পছন্দ');
    if (purpose === 'DRY_PREGNANT') reasons.push('গর্ভবতী গরুর জন্য ঘাটতির ঝুঁকি এড়াতে মার্জিনসহ রেশন বেছে নেওয়া হয়েছে');
    if (purpose === 'CALF') reasons.push('বাছুরের জন্য ঘাটতির ঝুঁকি এড়াতে মার্জিনসহ রেশন বেছে নেওয়া হয়েছে');
  } else if (rec === 'ECONOMY') {
    reasons.push('বাজেটের মধ্যে কেবল এই রেশনটিই সব চাহিদা পূরণ করে');
    if (purpose === 'DRY_PREGNANT' || purpose === 'CALF') reasons.push('সতর্কতা: চাহিদার সীমায় আছে, সম্ভব হলে বাজেট বাড়ানো ভালো');
  } else {
    // nothing fits the budget: fall back to the cheapest QUALIFIED ration (every requirement met, safe)
    const fallback = rations.find((r) => r.qualified && r.result.lines.length > 0);
    if (fallback) {
      rec = fallback.tier;
      reasons.push('বাজেটের মধ্যে সব চাহিদা পূরণ সম্ভব নয় — সব চাহিদা পূরণ করা সবচেয়ে সাশ্রয়ী রেশন দেখানো হয়েছে (খরচ বাজেটের চেয়ে বেশি)');
    } else reasons.push('এই খাবার দিয়ে সব চাহিদা নিরাপদে মেটানো যায়নি — নিচের কারণ দেখে খাবার যোগ করুন');
  }
  if (rations[0]!.qualified && rations.slice(1).every((r) => r.sameAsEconomy || !r.qualified)) {
    reasons.push('এই প্রাণীর পুষ্টি-চাহিদা এত ঘন যে নিরাপদ আঁশ-দানার সীমার মধ্যে এর চেয়ে বেশি পুষ্টির আলাদা রেশন সম্ভব নয় — তাই একটিই নিরাপদ রেশন দেখানো হয়েছে');
  }
  const anyQualified = rations.some((r) => r.qualified);
  const unqualifiedReasonsBn = anyQualified ? [] : [...new Set(rations.flatMap((r) => r.unmetBn))];
  return { rations, roughageAlternatives, recommended: rec, recommendationReasons: reasons, unqualifiedReasonsBn, addedCodes };
}
