/** Pure domain types for the ration formulation core (no DB / framework imports). */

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

export interface RationRequirement {
  /** Daily dry-matter intake target for ONE animal, kg DM. */
  dmIntakeKg: number;
  minimums: Partial<Record<NutrientKey, number>>;
  maximums: Partial<Record<NutrientKey, number>>;
  roughageMinPercentDm?: number;
  roughageMaxPercentDm?: number;
}

export interface FormulationOptions {
  /** Daily CASH budget for ONE animal, BDT (own stock costs no cash and does not count against it). */
  budgetTkPerDay?: number;
  /** Multiplies minimum targets of the hard nutrients (1 = exactly the requirement). */
  minimumMargin?: number;
  /** Nutrients enforced as constraints. Others are only reported. */
  hardNutrients?: NutrientKey[];
  excludedClasses?: readonly IngredientClass[];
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
  warnings: FormulationWarning[];
}
