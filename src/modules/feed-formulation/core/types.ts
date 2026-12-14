/** Pure domain types for the ration formulation core (no DB / framework imports). */
import type { CaPhosphorusReport } from './ca-p-ratio.js';

/** % of dry matter, except `me` which is MJ per kg dry matter. */
export type NutrientKey = 'cp' | 'tdn' | 'me' | 'ndf' | 'ca' | 'p';

export type IngredientClass =
  | 'DRY_ROUGHAGE'
  | 'GREEN_FODDER'
  | 'SILAGE'
  | 'ENERGY_CONCENTRATE'
  | 'PROTEIN_CONCENTRATE'
  | 'BYPRODUCT'
  | 'COMPOUND_FEED'
  | 'MINERAL'
  | 'ADDITIVE';

export const ROUGHAGE_CLASSES: readonly IngredientClass[] = ['DRY_ROUGHAGE', 'GREEN_FODDER', 'SILAGE'];

/** Minerals / vitamins / additives belong to the separate mineral-vitamin engine. */
export const EXCLUDED_CLASSES_DEFAULT: readonly IngredientClass[] = ['MINERAL', 'ADDITIVE'];

export interface FormulationIngredient {
  code: string;
  nameBn: string;
  nameEn?: string | undefined;
  klass: IngredientClass;
  /** Dry matter, % of as-fed weight. */
  dmPercent: number;
  /** Price per kg AS-FED, in BDT. */
  priceTkPerKgAsFed: number;
  /** Nutrient content on a dry-matter basis. Missing = unknown. */
  composition: Partial<Record<NutrientKey, number>>;
  /** Limits as % of the ration's dry matter. */
  minPercentDm?: number;
  maxPercentDm?: number;
  /** Legacy: a single daily stock cap, kg as-fed (priced at `priceTkPerKgAsFed`). Ignored when `farm` is set. */
  availableAsFedKg?: number;
  /** Farm-specific supply: own stock (no cash cost) vs. purchasable (priced, optionally capped). */
  farm?: FarmSupply;
  /** Farmer's preference: a mild objective discount (never overrides nutrition, safety or budget). */
  preferred?: boolean;
  /** Farmer's wish to use it less: a mild objective penalty (never removes it when the nutrition needs it). Ignored when `preferred`. */
  limited?: boolean;
}

export interface FarmSupply {
  /** Own stock usable per day for ONE animal, kg as-fed. Cash cost 0. */
  ownStockKgPerDay?: number;
  /** Opportunity value of own stock per kg as-fed (BDT). Default 0 → own stock is used first. */
  ownValueTkPerKgAsFed?: number;
  /** false = the farmer cannot / will not buy this ingredient. Default true. */
  canPurchase?: boolean;
  /** Most the farmer can buy per day for ONE animal, kg as-fed. Unset = no cap. */
  purchaseMaxKgPerDay?: number;
}

export type RationSource = 'OWN' | 'PURCHASED';

export type RationTierKey = 'ECONOMY' | 'BALANCED' | 'HIGH';

/**
 * How the three rations (economy / balanced / high) are built. Lives inside the versioned requirement set so the veterinarian
 * can edit, review and activate it in the admin panel (no code change). DRAFT values: see DEFAULT_RATION_POLICY.
 */
export interface RationPolicy {
  /** Nutrient safety margin over the requirement, by tier (1 = exactly the requirement). */
  tierMargin: Record<RationTierKey, number>;
  /** Percentage points ADDED to the stored roughage floor, by tier (used when a purpose has no kg guide). */
  roughageBonus: Record<RationTierKey, number>;
  /** A tier's roughage floor never rises above this share of the dry matter. */
  roughageFloorMax: number;
  /** Dairy: concentrate as-fed kg per day = base + perKgMilk[tier] x milk (kg/day). */
  dairyConcentrate: { base: number; perKgMilk: Record<RationTierKey, number> };
  /** Fattening: concentrate as-fed kg per day = % of body weight, by tier. */
  fatteningConcentratePercentBw: Record<RationTierKey, number>;
  /** The kg guide may be relaxed up to this factor (in 4 equal steps) before the tier falls back to the stored ceiling. */
  guideRelaxMax: number;
  /** Each richer tier keeps at least this fraction more concentrate (dry-matter share) than the tier below, so the three rations really differ (0.2 = 20%). */
  tierSpread: number;
  /** A richer tier may cost up to this fraction more than the tier below it (0.2 = 20%); it buys the richest nutrient margin that fits. */
  tierCostSpread: number;
  /** Dairy cows below this milk yield (kg/day), and growing / heifer / dry animals, use the larger NDF intake cap below (if it is bigger than the set's). */
  lowYieldMilkKg: number;
  lowYieldNdfCapPercentBw: number;
  /**
   * Most of ONE feed (kg as-fed per day) per 100 kg body weight, by kind of feed, so no single grain, bran, cake or molasses can
   * dominate the ration (460 kg cow with 0.6: maize at most 2.8 kg). 0 = no cap for that kind. Relaxed at most 1.5x when the
   * targets cannot be met; after that the ration is reported as not possible and feeds are suggested instead.
   */
  feedKgCapPer100kgBw: { energy: number; byproduct: number; protein: number; molasses: number };
  /** When grass / silage is in the ration, straw (dry roughage) is kept between these shares of the ROUGHAGE dry matter - grass-first. */
  roughagePairShare: { dryMin: number; dryMax: number };
  /** A feed marked "use more" looks this fraction of its price to the optimiser (0.25 = four times cheaper). */
  preferredDiscount: number;
  /** A feed marked "use less" looks this many times dearer. */
  limitedPenalty: number;
}

export interface RationRequirement {
  /** Daily dry-matter intake target for ONE animal, kg DM. */
  dmIntakeKg: number;
  minimums: Partial<Record<NutrientKey, number>>;
  maximums: Partial<Record<NutrientKey, number>>;
  roughageMinPercentDm?: number;
  roughageMaxPercentDm?: number;
  /** Acidosis guard (already folded into roughageMinPercentDm); kept for reporting. */
  concentrateMaxPercentDm?: number;
  /** Body weight of the animal (kg) - used to split the day into meals. */
  bodyWeightKg?: number;
  /** Milk yield the ration is worked out for (kg/day), dairy cows only - used for the concentrate kg guide. */
  milkKgPerDay?: number;
  /** The set's ration policy this requirement was computed with (tiers, kg guide, preferences). */
  policy?: RationPolicy;
}

export interface FormulationOptions {
  /** Daily CASH budget for ONE animal, BDT (own stock costs no cash and does not count against it). */
  budgetTkPerDay?: number;
  /** Multiplies minimum targets of the hard nutrients (1 = exactly the requirement). */
  minimumMargin?: number;
  /** Nutrients enforced as constraints. Others are only reported. */
  hardNutrients?: NutrientKey[];
  excludedClasses?: readonly IngredientClass[];
  /**
   * Green + dry roughage pairing: when the ration offers BOTH green fodder / silage AND dry roughage (straw), the dry
   * share of the roughage dry matter is kept inside [dryMinShare, dryMaxShare], so the animal cannot be fed grass only.
   * Skipped (with a warning) when only one kind is available or the pairing cannot be met.
   */
  roughagePair?: { dryMinShare: number; dryMaxShare: number } | undefined;
  /** Starchy grains (ENERGY_CONCENTRATE except molasses) together may not exceed this share of the dry matter. */
  starchyGrainMaxPercentDm?: number | undefined;
  /** When set, a ration that cannot keep the roughage pairing is reported as INFEASIBLE instead of silently dropping it. */
  noPairRelax?: boolean | undefined;
}

export interface RationLine {
  code: string;
  nameBn: string;
  nameEn?: string | undefined;
  klass: IngredientClass;
  dmKg: number;
  asFedKg: number;
  /** Cash cost, BDT/day. 0 for own stock. */
  costTk: number;
  /** Market value of this quantity, BDT/day (own stock valued at the market price when known). */
  marketValueTk: number;
  /** Own stock or bought. */
  source: RationSource;
  percentDm: number;
}

export type NutrientStatus = 'met' | 'below_min' | 'above_max' | 'info';

export interface NutrientReport {
  nutrient: NutrientKey;
  achieved: number;
  min?: number | undefined;
  max?: number | undefined;
  status: NutrientStatus;
  enforced: boolean;
}

export type FormulationStatus =
  | 'OPTIMAL' // every enforced target met at minimum cost
  | 'RELAXED' // best effort — some targets could not be met (see shortfalls)
  | 'BUDGET_TOO_LOW' // targets can be met, but not within the budget (see minCostTk)
  | 'NO_INGREDIENTS'
  | 'INFEASIBLE';

export interface Shortfall {
  nutrient: NutrientKey;
  kind: 'below_min' | 'above_max';
  target: number;
  achieved: number;
}

export interface FormulationWarning {
  code: string;
  message: string;
  ingredients?: string[] | undefined;
}

export interface FormulationResult {
  status: FormulationStatus;
  lines: RationLine[];
  /** costTk = cash to be spent per day; marketValueTk = value of everything fed, own stock included. */
  totals: { dmKg: number; asFedKg: number; costTk: number; marketValueTk: number; costPerKgDmTk: number };
  /** What has to be bought per day (PURCHASED lines only). */
  purchases: { code: string; nameBn: string; asFedKg: number; costTk: number }[];
  nutrients: NutrientReport[];
  shortfalls: Shortfall[];
  /** Cheapest cost (BDT/day) that meets all enforced targets, when known. */
  minCostTk?: number | undefined;
  roughagePercentDm: number;
  /** Ca:P balance of this solution (absent only on an empty result). */
  caPhosphorus?: CaPhosphorusReport | undefined;
  warnings: FormulationWarning[];
}
