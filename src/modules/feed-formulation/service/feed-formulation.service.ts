/**
 * Use-case layer for the LP feed-formulation engine. Storage is behind `FeedStore` so this stays testable
 * without a database; the Prisma-backed store is added once the new tables are migrated and the client regenerated.
 */
import {
  buildRationSet,
  computeRequirement,
  resolvePrices,
  toFormulationIngredients,
  validateCoefficients,
  type AnimalProfile,
  type FeedIngredientRecord,
  type MainPrice,
  type PriceSource,
  type RationRequirement,
  type RationSet,
  type RationTier,
  type RequirementBreakdown,
  type RequirementCoefficients,
  type RequirementWarning,
} from '../core/index.js';

export interface FeedStore {
  /** The ACTIVE (vet-approved) coefficient set, or null when none has been activated yet. */
  getActiveCoefficients(): Promise<RequirementCoefficients | null>;
  listIngredientRecords(): Promise<FeedIngredientRecord[]>;
  listMainPrices(regionKey?: string): Promise<MainPrice[]>;
}

export interface RationRequestInput {
  animal: AnimalProfile;
  /** Daily budget for ONE animal, BDT. */
  budgetTkPerDay?: number | undefined;
  /** Ingredients the farmer has chosen (codes). */
  ingredientCodes: string[];
  /** Per-ingredient daily availability for this animal, kg as-fed (e.g. own grass). */
  availableKgPerDay?: Record<string, number> | undefined;
  /** The farmer's own prices, used for his ration only; never written to the main table. */
  farmerPrices?: Record<string, number> | undefined;
  regionKey?: string | undefined;
  now?: Date | undefined;
}

export type RationOptionsFailure =
  | { ok: false; reason: 'NO_ACTIVE_REQUIREMENT_SET' }
  | { ok: false; reason: 'INVALID_ACTIVE_REQUIREMENT_SET'; problems: string[] }
  | { ok: false; reason: 'NO_INGREDIENTS_SELECTED' }
  | { ok: false; reason: 'INVALID_INPUT'; problems: string[] };

export interface RationOptionsSuccess {
  ok: true;
  coefficientVersion: string;
  requirement: RationRequirement;
  breakdown: RequirementBreakdown;
  requirementWarnings: RequirementWarning[];
  rations: RationSet;
  prices: { sources: Record<string, PriceSource>; staleCodes: string[]; missingCodes: string[] };
  unknownCodes: string[];
}

export type RationOptionsResult = RationOptionsFailure | RationOptionsSuccess;

export function validateRequest(input: RationRequestInput): string[] {
  const p: string[] = [];
  const a = input.animal;
  if (!(a.bodyWeightKg >= 30 && a.bodyWeightKg <= 1200)) p.push('bodyWeightKg must be between 30 and 1200');
  if (input.budgetTkPerDay !== undefined && !(input.budgetTkPerDay > 0)) p.push('budgetTkPerDay must be positive');
  if (a.milkKgPerDay !== undefined && !(a.milkKgPerDay >= 0 && a.milkKgPerDay <= 60)) p.push('milkKgPerDay out of range');
  if (a.milkFatPercent !== undefined && !(a.milkFatPercent >= 2 && a.milkFatPercent <= 8)) p.push('milkFatPercent out of range');
  if (a.gestationDay !== undefined && !(a.gestationDay >= 0 && a.gestationDay <= 320)) p.push('gestationDay out of range');
  if (a.targetAdgKg !== undefined && !(a.targetAdgKg >= 0)) p.push('targetAdgKg must be ≥ 0');
  for (const [code, kg] of Object.entries(input.availableKgPerDay ?? {})) {
    if (!(kg >= 0)) p.push(`availableKgPerDay.${code} must be ≥ 0`);
  }
  return p;
}

/** Computes the three rations. Farmers never see draft numbers: without an ACTIVE coefficient set nothing is produced. */
export async function generateRationOptions(store: FeedStore, input: RationRequestInput): Promise<RationOptionsResult> {
  const problems = validateRequest(input);
  if (problems.length > 0) return { ok: false, reason: 'INVALID_INPUT', problems };
  if (input.ingredientCodes.length === 0) return { ok: false, reason: 'NO_INGREDIENTS_SELECTED' };

  const coefficients = await store.getActiveCoefficients();
  if (!coefficients) return { ok: false, reason: 'NO_ACTIVE_REQUIREMENT_SET' };
  const bad = validateCoefficients(coefficients);
  if (bad.length > 0) return { ok: false, reason: 'INVALID_ACTIVE_REQUIREMENT_SET', problems: bad };

  const [records, mainPrices] = await Promise.all([store.listIngredientRecords(), store.listMainPrices(input.regionKey)]);
  const wanted = new Set(input.ingredientCodes);
  const chosen = records.filter((r) => wanted.has(r.ingredientCode));
  const unknownCodes = input.ingredientCodes.filter((c) => !records.some((r) => r.ingredientCode === c));

  const resolved = resolvePrices(
    chosen.map((r) => r.ingredientCode),
    mainPrices,
    { ...(input.farmerPrices ? { farmerPrivate: input.farmerPrices } : {}), ...(input.now ? { now: input.now } : {}) },
  );

  const req = computeRequirement(input.animal, coefficients);
  const { ingredients } = toFormulationIngredients(chosen, {
    purpose: input.animal.purpose,
    priceOverrides: resolved.prices, // only approved main prices (or the farmer's own) — never the catalogue average
    ...(input.availableKgPerDay ? { availableAsFedKg: input.availableKgPerDay } : {}),
  });
  // An ingredient with no approved price has no entry in resolved.prices → the adapter would fall back to the
  // catalogue average; strip those so the core drops them with PRICE_MISSING instead.
  const priced = ingredients.map((i) => (i.code in resolved.prices ? i : { ...i, priceTkPerKgAsFed: Number.NaN }));

  const rations = buildRationSet(priced, req.requirement, input.animal.purpose, input.budgetTkPerDay);
  return {
    ok: true,
    coefficientVersion: req.coefficientVersion,
    requirement: req.requirement,
    breakdown: req.breakdown,
    requirementWarnings: req.warnings,
    rations,
    prices: { sources: resolved.sources, staleCodes: resolved.staleCodes, missingCodes: resolved.missingCodes },
    unknownCodes,
  };
}

export interface RationPlanDraft {
  selectedTier: RationTier;
  recommendedTier: RationTier | null;
  coefficientVersion: string;
  costBdtPerDay: number;
  input: RationRequestInput;
  requirement: RationRequirement;
  ration: RationSet['rations'][number]['result'];
}

/** Turns the farmer's choice into the payload that becomes the active plan. Refuses rations that did not solve. */
export function selectRation(
  options: RationOptionsSuccess,
  input: RationRequestInput,
  tier: RationTier,
): { ok: true; plan: RationPlanDraft } | { ok: false; reason: 'TIER_NOT_AVAILABLE' | 'RATION_NOT_VALID'; detail?: string } {
  const chosen = options.rations.rations.find((r) => r.tier === tier);
  if (!chosen) return { ok: false, reason: 'TIER_NOT_AVAILABLE' };
  if (chosen.result.lines.length === 0) return { ok: false, reason: 'RATION_NOT_VALID', detail: chosen.result.status };
  return {
    ok: true,
    plan: {
      selectedTier: tier,
      recommendedTier: options.rations.recommended,
      coefficientVersion: options.coefficientVersion,
      costBdtPerDay: chosen.result.totals.costTk,
      input,
      requirement: options.requirement,
      ration: chosen.result,
    },
  };
}
