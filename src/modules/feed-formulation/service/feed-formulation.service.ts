/**
 * Use-case layer for the LP feed-formulation engine. Storage is behind `FeedStore` so this stays testable
 * without a database; the Prisma-backed store is added once the new tables are migrated and the client regenerated.
 */
import {
  buildRationSet,
  completeCoefficients,
  computePreWeaning,
  computeRequirement,
  validatePreWeaningInput,
  type PreWeaningPlan,
  type IngredientClass,
  resolvePrices,
  toFormulationIngredients,
  validateCoefficients,
  type AnimalProfile,
  type FarmSupply,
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

/** What the farmer has / can buy for one ingredient. Quantities are for the WHOLE herd group being fed, per the stated period. */
export interface FarmIngredientSupply {
  /** Own stock on hand, kg as-fed (total). Spread over `planningDays`. */
  ownStockKg?: number | undefined;
  /** Own supply per day for THIS animal, kg as-fed (e.g. grass from own plot). Used when `ownStockKg` is absent. */
  ownKgPerDay?: number | undefined;
  /** Value of own stock per kg as-fed (BDT) — only for reporting the market value; own stock costs no cash. */
  ownValueTkPerKg?: number | undefined;
  /** false = cannot / does not want to buy this. Default true. */
  canPurchase?: boolean | undefined;
  /** Most the farmer can buy per month, kg as-fed (total for this animal). */
  maxPurchaseKgPerMonth?: number | undefined;
  /** Most the farmer can buy per day, kg as-fed. */
  maxPurchaseKgPerDay?: number | undefined;
}

export const DEFAULT_PLANNING_DAYS = 30;

/** A feed the farmer adds himself (typically a company feed, with the values printed on the bag). */
export interface CustomIngredientInput {
  /** Stable code within the request, e.g. CUSTOM_1. Must start with CUSTOM_. */
  code: string;
  nameBn: string;
  /** COMMERCIAL = ready-made company feed; OTHER = any other local feed. */
  kind: 'COMMERCIAL' | 'OTHER';
  dmPercent: number;
  cpPercent: number;
  /** Give TDN % of DM or ME (MJ/kg DM); if both are missing the ingredient cannot be used. */
  tdnPercent?: number | undefined;
  meMjPerKgDm?: number | undefined;
  ndfPercent?: number | undefined;
  caPercent?: number | undefined;
  pPercent?: number | undefined;
  /** Price per kg as bought (as-fed). */
  priceTkPerKg: number;
}

export function validateCustomIngredients(list: CustomIngredientInput[] | undefined): string[] {
  const p: string[] = [];
  const seen = new Set<string>();
  for (const c of list ?? []) {
    if (!/^CUSTOM_[A-Za-z0-9_]{1,40}$/.test(c.code)) p.push(`custom code ${c.code} must look like CUSTOM_1`);
    if (seen.has(c.code)) p.push(`duplicate custom code ${c.code}`);
    seen.add(c.code);
    if (!c.nameBn?.trim()) p.push(`${c.code}: nameBn is required`);
    const r = (name: string, v: number | undefined, lo: number, hi: number, required = false): void => {
      if (v === undefined) {
        if (required) p.push(`${c.code}.${name} is required`);
        return;
      }
      if (!(Number.isFinite(v) && v >= lo && v <= hi)) p.push(`${c.code}.${name} must be between ${lo} and ${hi}`);
    };
    r('dmPercent', c.dmPercent, 10, 100, true);
    r('cpPercent', c.cpPercent, 0, 70, true);
    r('tdnPercent', c.tdnPercent, 20, 95);
    r('meMjPerKgDm', c.meMjPerKgDm, 3, 18);
    r('ndfPercent', c.ndfPercent, 0, 90);
    r('caPercent', c.caPercent, 0, 40);
    r('pPercent', c.pPercent, 0, 25);
    r('priceTkPerKg', c.priceTkPerKg, 0.01, 2000, true);
    if (c.tdnPercent === undefined && c.meMjPerKgDm === undefined) p.push(`${c.code}: give tdnPercent or meMjPerKgDm`);
  }
  return p;
}

function customToRecords(list: CustomIngredientInput[] | undefined): FeedIngredientRecord[] {
  return (list ?? []).map((c) => ({
    ingredientCode: c.code,
    nameBn: c.nameBn.trim(),
    dmPercent: c.dmPercent,
    cpPercent: c.cpPercent,
    ...(c.tdnPercent !== undefined ? { tdnPercent: c.tdnPercent } : {}),
    ...(c.meMjPerKgDm !== undefined ? { meValueMjPerKg: c.meMjPerKgDm } : {}),
    ...(c.ndfPercent !== undefined ? { ndfPercent: c.ndfPercent } : {}),
    ...(c.caPercent !== undefined ? { caPercent: c.caPercent } : {}),
    ...(c.pPercent !== undefined ? { pPercent: c.pPercent } : {}),
    klass: (c.kind === 'COMMERCIAL' ? 'COMPOUND_FEED' : undefined) as IngredientClass | undefined,
  })) as FeedIngredientRecord[];
}

export interface RationRequestInput {
  animal: AnimalProfile;
  /** Daily CASH budget for ONE animal, BDT (own stock is free of cash). */
  budgetTkPerDay?: number | undefined;
  /** Monthly cash budget for ONE animal, BDT. If both are given the stricter daily figure applies. */
  budgetTkPerMonth?: number | undefined;
  /** Days the stock / monthly figures are spread over. Default 30. */
  planningDays?: number | undefined;
  /** Per-ingredient own stock and purchase limits. Ingredients absent here follow the legacy behaviour. */
  supply?: Record<string, FarmIngredientSupply> | undefined;
  /** Codes the farmer wants used when possible (mild preference only). */
  preferredCodes?: string[] | undefined;
  /** Codes the farmer will not use at all. */
  excludedCodes?: string[] | undefined;
  /** Ingredients the farmer has chosen (codes). */
  ingredientCodes: string[];
  /** Feeds the farmer adds himself (company feed with the bag-label values, etc.); priced by his own price. */
  customIngredients?: CustomIngredientInput[] | undefined;
  /** Per-ingredient daily availability for this animal, kg as-fed (e.g. own grass). */
  availableKgPerDay?: Record<string, number> | undefined;
  /** Ingredients that must make up at least this % of the ration's dry matter (admin-mandated, e.g. Qurbani high package). */
  requiredMinPercentDm?: Record<string, number> | undefined;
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
  /** The cash budget the optimiser actually used (BDT/day) and how it was derived. */
  budget: { cashTkPerDay: number | null; basis: 'DAILY' | 'MONTHLY' | 'DAILY_AND_MONTHLY' | 'NONE'; planningDays: number };
}

export type RationOptionsResult = RationOptionsFailure | RationOptionsSuccess;

export function validateRequest(input: RationRequestInput): string[] {
  const p: string[] = [];
  const a = input.animal;
  if (!(a.bodyWeightKg >= 30 && a.bodyWeightKg <= 1200)) p.push('bodyWeightKg must be between 30 and 1200');
  if (input.budgetTkPerDay !== undefined && !(input.budgetTkPerDay > 0)) p.push('budgetTkPerDay must be positive');
  if (input.budgetTkPerMonth !== undefined && !(input.budgetTkPerMonth > 0)) p.push('budgetTkPerMonth must be positive');
  if (input.planningDays !== undefined && !(input.planningDays >= 1 && input.planningDays <= 366)) p.push('planningDays must be between 1 and 366');
  for (const [code, s] of Object.entries(input.supply ?? {})) {
    for (const k of ['ownStockKg', 'ownKgPerDay', 'ownValueTkPerKg', 'maxPurchaseKgPerMonth', 'maxPurchaseKgPerDay'] as const) {
      const v = s[k];
      if (v !== undefined && !(Number.isFinite(v) && v >= 0)) p.push(`supply.${code}.${k} must be ≥ 0`);
    }
  }
  p.push(...validateCustomIngredients(input.customIngredients));
  if (a.milkKgPerDay !== undefined && !(a.milkKgPerDay >= 0 && a.milkKgPerDay <= 60)) p.push('milkKgPerDay out of range');
  if (a.milkFatPercent !== undefined && !(a.milkFatPercent >= 2 && a.milkFatPercent <= 8)) p.push('milkFatPercent out of range');
  if (a.gestationDay !== undefined && !(a.gestationDay >= 0 && a.gestationDay <= 320)) p.push('gestationDay out of range');
  if (a.targetAdgKg !== undefined && !(a.targetAdgKg >= 0)) p.push('targetAdgKg must be ≥ 0');
  for (const [code, kg] of Object.entries(input.availableKgPerDay ?? {})) {
    if (!(kg >= 0)) p.push(`availableKgPerDay.${code} must be ≥ 0`);
  }
  for (const [code, pct] of Object.entries(input.requiredMinPercentDm ?? {})) {
    if (!(pct > 0 && pct <= 40)) p.push(`requiredMinPercentDm.${code} must be >0 and ≤40`);
  }
  return p;
}

/** Computes the three rations. Farmers never see draft numbers: without an ACTIVE coefficient set nothing is produced. */
export async function generateRationOptions(store: FeedStore, input: RationRequestInput): Promise<RationOptionsResult> {
  const problems = validateRequest(input);
  if (problems.length > 0) return { ok: false, reason: 'INVALID_INPUT', problems };
  if (input.ingredientCodes.length === 0 && (input.customIngredients?.length ?? 0) === 0) return { ok: false, reason: 'NO_INGREDIENTS_SELECTED' };

  const stored = await store.getActiveCoefficients();
  if (!stored) return { ok: false, reason: 'NO_ACTIVE_REQUIREMENT_SET' };
  const coefficients = completeCoefficients(stored);
  const bad = validateCoefficients(coefficients);
  if (bad.length > 0) return { ok: false, reason: 'INVALID_ACTIVE_REQUIREMENT_SET', problems: bad };

  const req = computeRequirement(input.animal, coefficients);
  const run = await formulateFor(store, input, req.requirement, input.animal.purpose);
  if (!run.ok) return run;
  return {
    ok: true,
    coefficientVersion: req.coefficientVersion,
    requirement: req.requirement,
    breakdown: req.breakdown,
    requirementWarnings: req.warnings,
    rations: run.rations,
    prices: run.prices,
    unknownCodes: run.unknownCodes,
    budget: run.budget,
  };
}

interface FormulateRun {
  ok: true;
  rations: RationSet;
  prices: { sources: Record<string, PriceSource>; staleCodes: string[]; missingCodes: string[] };
  unknownCodes: string[];
  budget: { cashTkPerDay: number | null; basis: 'DAILY' | 'MONTHLY' | 'DAILY_AND_MONTHLY' | 'NONE'; planningDays: number };
}

type FormulateInput = Pick<
  RationRequestInput,
  'budgetTkPerDay' | 'budgetTkPerMonth' | 'planningDays' | 'supply' | 'preferredCodes' | 'excludedCodes' | 'ingredientCodes' | 'customIngredients' | 'availableKgPerDay' | 'requiredMinPercentDm' | 'farmerPrices' | 'regionKey' | 'now'
>;

/** Shared by the rations and the calf starter: resolve ingredients and prices, then build the three rations for a requirement. */
async function formulateFor(
  store: FeedStore,
  input: FormulateInput,
  requirement: RationRequirement,
  purpose: AnimalProfile['purpose'],
): Promise<FormulateRun | { ok: false; reason: 'NO_INGREDIENTS_SELECTED' }> {
  const custom = input.customIngredients ?? [];
  const [dbRecords, mainPrices] = await Promise.all([store.listIngredientRecords(), store.listMainPrices(input.regionKey)]);
  const records = [...dbRecords, ...customToRecords(custom)];
  const excluded = new Set(input.excludedCodes ?? []);
  const wanted = new Set([...input.ingredientCodes, ...custom.map((c) => c.code)].filter((c) => !excluded.has(c)));
  if (wanted.size === 0) return { ok: false, reason: 'NO_INGREDIENTS_SELECTED' };
  const chosen = records.filter((r) => wanted.has(r.ingredientCode));
  const unknownCodes = input.ingredientCodes.filter((c) => !records.some((r) => r.ingredientCode === c));

  const farmerPrivate = { ...(input.farmerPrices ?? {}), ...Object.fromEntries(custom.map((c) => [c.code, c.priceTkPerKg])) };
  const resolved = resolvePrices(chosen.map((r) => r.ingredientCode), mainPrices, {
    ...(Object.keys(farmerPrivate).length > 0 ? { farmerPrivate } : {}),
    ...(input.now ? { now: input.now } : {}),
  });

  const planningDays = input.planningDays ?? DEFAULT_PLANNING_DAYS;
  const farmSupply = toFarmSupply(input.supply, planningDays);
  const { ingredients } = toFormulationIngredients(chosen, {
    purpose,
    priceOverrides: resolved.prices, // only approved main prices (or the farmer's own) — never the catalogue average
    ...(input.availableKgPerDay ? { availableAsFedKg: input.availableKgPerDay } : {}),
    ...(farmSupply ? { farmSupply } : {}),
    ...(input.preferredCodes ? { preferredCodes: input.preferredCodes } : {}),
  });
  // An ingredient with no approved price has no entry in resolved.prices → the adapter would fall back to the
  // catalogue average; strip those so the core drops them with PRICE_MISSING instead.
  const required = input.requiredMinPercentDm ?? {};
  const priced = ingredients.map((i) => {
    const base = i.code in resolved.prices ? i : { ...i, priceTkPerKgAsFed: Number.NaN };
    const req = required[i.code];
    return req !== undefined ? { ...base, minPercentDm: Math.max(base.minPercentDm ?? 0, req) } : base;
  });

  const budget = effectiveBudget(input.budgetTkPerDay, input.budgetTkPerMonth, planningDays);
  const rations = buildRationSet(priced, requirement, purpose, budget.cashTkPerDay ?? undefined);
  return {
    ok: true,
    rations,
    prices: { sources: resolved.sources, staleCodes: resolved.staleCodes, missingCodes: resolved.missingCodes },
    unknownCodes,
    budget: { ...budget, planningDays },
  };
}

// ---------- calves under ~3 months: milk + starter schedule ----------

export interface PreWeaningRequestInput {
  ageDays: number;
  bodyWeightKg: number;
  /** Ingredients for the calf STARTER mix (codes). Optional: without them only the schedule is returned. */
  ingredientCodes?: string[] | undefined;
  customIngredients?: CustomIngredientInput[] | undefined;
  supply?: Record<string, FarmIngredientSupply> | undefined;
  farmerPrices?: Record<string, number> | undefined;
  preferredCodes?: string[] | undefined;
  excludedCodes?: string[] | undefined;
  /** Price of the milk the calf drinks, BDT per litre (0 or absent = the dam's own milk, not valued). */
  milkPriceTkPerLiter?: number | undefined;
  regionKey?: string | undefined;
  now?: Date | undefined;
}

export type PreWeaningFailure =
  | { ok: false; reason: 'NO_ACTIVE_REQUIREMENT_SET' }
  | { ok: false; reason: 'INVALID_ACTIVE_REQUIREMENT_SET'; problems: string[] }
  | { ok: false; reason: 'INVALID_INPUT'; problems: string[] };

export interface PreWeaningSuccess {
  ok: true;
  coefficientVersion: string;
  plan: PreWeaningPlan;
  /** Three starter mixes (economy / balanced / high) when ingredients were given and the calf is on starter. */
  starterRations: RationSet | null;
  prices: { sources: Record<string, PriceSource>; staleCodes: string[]; missingCodes: string[] } | null;
  unknownCodes: string[];
  milkCostTkPerDay: number;
}

export async function generatePreWeaningPlan(store: FeedStore, input: PreWeaningRequestInput): Promise<PreWeaningSuccess | PreWeaningFailure> {
  const problems = [...validatePreWeaningInput(input), ...validateCustomIngredients(input.customIngredients)];
  if (input.milkPriceTkPerLiter !== undefined && !(input.milkPriceTkPerLiter >= 0 && input.milkPriceTkPerLiter <= 500)) problems.push('milkPriceTkPerLiter out of range');
  if (problems.length > 0) return { ok: false, reason: 'INVALID_INPUT', problems };
  const stored = await store.getActiveCoefficients();
  if (!stored) return { ok: false, reason: 'NO_ACTIVE_REQUIREMENT_SET' };
  const coefficients = completeCoefficients(stored);
  const bad = validateCoefficients(coefficients);
  if (bad.length > 0) return { ok: false, reason: 'INVALID_ACTIVE_REQUIREMENT_SET', problems: bad };

  const plan = computePreWeaning({ ageDays: input.ageDays, bodyWeightKg: input.bodyWeightKg }, coefficients);
  const milkCostTkPerDay = Math.round(plan.milk.litersPerDay * (input.milkPriceTkPerLiter ?? 0) * 100) / 100;
  const hasIngredients = (input.ingredientCodes?.length ?? 0) > 0 || (input.customIngredients?.length ?? 0) > 0;
  if (!plan.starter.requirement || !hasIngredients) {
    return { ok: true, coefficientVersion: coefficients.version, plan, starterRations: null, prices: null, unknownCodes: [], milkCostTkPerDay };
  }
  const run = await formulateFor(
    store,
    {
      ingredientCodes: input.ingredientCodes ?? [],
      ...(input.customIngredients ? { customIngredients: input.customIngredients } : {}),
      ...(input.supply ? { supply: input.supply } : {}),
      ...(input.farmerPrices ? { farmerPrices: input.farmerPrices } : {}),
      ...(input.preferredCodes ? { preferredCodes: input.preferredCodes } : {}),
      ...(input.excludedCodes ? { excludedCodes: input.excludedCodes } : {}),
      ...(input.regionKey !== undefined ? { regionKey: input.regionKey } : {}),
      ...(input.now ? { now: input.now } : {}),
    },
    plan.starter.requirement,
    'CALF',
  );
  if (!run.ok) return { ok: true, coefficientVersion: coefficients.version, plan, starterRations: null, prices: null, unknownCodes: [], milkCostTkPerDay };
  return { ok: true, coefficientVersion: coefficients.version, plan, starterRations: run.rations, prices: run.prices, unknownCodes: run.unknownCodes, milkCostTkPerDay };
}

/** Daily cash budget from the daily and/or monthly figure. Both given → the stricter one wins. */
export function effectiveBudget(
  daily: number | undefined,
  monthly: number | undefined,
  planningDays: number,
): { cashTkPerDay: number | null; basis: 'DAILY' | 'MONTHLY' | 'DAILY_AND_MONTHLY' | 'NONE' } {
  const fromMonth = monthly !== undefined ? monthly / planningDays : undefined;
  if (daily !== undefined && fromMonth !== undefined) return { cashTkPerDay: Math.min(daily, fromMonth), basis: 'DAILY_AND_MONTHLY' };
  if (daily !== undefined) return { cashTkPerDay: daily, basis: 'DAILY' };
  if (fromMonth !== undefined) return { cashTkPerDay: fromMonth, basis: 'MONTHLY' };
  return { cashTkPerDay: null, basis: 'NONE' };
}

/** Converts the farmer's stock/limits (totals) into per-day figures for the core. */
export function toFarmSupply(
  supply: Record<string, FarmIngredientSupply> | undefined,
  planningDays: number,
): Record<string, FarmSupply> | undefined {
  if (!supply) return undefined;
  const out: Record<string, FarmSupply> = {};
  for (const [code, s] of Object.entries(supply)) {
    const own = s.ownStockKg !== undefined ? s.ownStockKg / planningDays : s.ownKgPerDay;
    const monthlyCap = s.maxPurchaseKgPerMonth !== undefined ? s.maxPurchaseKgPerMonth / 30 : undefined;
    const caps = [s.maxPurchaseKgPerDay, monthlyCap].filter((v): v is number => v !== undefined);
    out[code] = {
      ...(own !== undefined ? { ownStockKgPerDay: own } : {}),
      ...(s.ownValueTkPerKg !== undefined ? { ownValueTkPerKgAsFed: s.ownValueTkPerKg } : {}),
      ...(s.canPurchase !== undefined ? { canPurchase: s.canPurchase } : {}),
      ...(caps.length > 0 ? { purchaseMaxKgPerDay: Math.min(...caps) } : {}),
    };
  }
  return out;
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
