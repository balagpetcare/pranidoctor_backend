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
  /** Farmer's stock limit per day, kg as-fed. */
  availableAsFedKg?: number;
}

export interface RationRequirement {
  /** Daily dry-matter intake target for ONE animal, kg DM. */
  dmIntakeKg: number;
  minimums: Partial<Record<NutrientKey, number>>;
  maximums: Partial<Record<NutrientKey, number>>;
  roughageMinPercentDm?: number;
  roughageMaxPercentDm?: number;
}

export interface FormulationOptions {
  /** Daily budget for ONE animal, BDT. */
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
  costTk: number;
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
  totals: { dmKg: number; asFedKg: number; costTk: number; costPerKgDmTk: number };
  nutrients: NutrientReport[];
  shortfalls: Shortfall[];
  /** Cheapest cost (BDT/day) that meets all enforced targets, when known. */
  minCostTk?: number | undefined;
  roughagePercentDm: number;
  warnings: FormulationWarning[];
}
