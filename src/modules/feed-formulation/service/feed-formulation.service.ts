/**
 * Use-case layer for the LP feed-formulation engine. Storage is behind `FeedStore` so this stays testable
 * without a database; the Prisma-backed store is added once the new tables are migrated and the client regenerated.
 */
import {
  adviseFeeds,
  applyIngredientLimits,
  applySpecs,
  type IngredientSpec,
  buildRationSet,
  canCompleteRation,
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
  type IngredientConfig,
  type PdProductConfig,
  type MainPrice,
  type PriceSource,
  type RationRequirement,
  type RationSet,
  type RationTier,
  type NutrientStandardsConfig,
  type NutritionComparison,
  compareWithStandards,
  type RequirementBreakdown,
  type RequirementCoefficients,
  type RequirementWarning,
} from '../core/index.js';
import { classifyIngredient } from '../core/adapter.js';
import { resolvePdCatalog } from '../core/pd-product-config.js';
import { FEED_ENGINE_REV } from '../core/ration-review.js';
import { analyzeCurrentRation, type CurrentFeedAmount } from '../core/current-ration.js';
import {
  bnDigits,
  pdFixedIngredient,
  pdGapFillRecord,
  planPdProducts,
  summarizeFixedDose,
  type PdFixedLineSummary,
  type PdPlan,
  type PdPlanWarning,
  type PdProductCode,
} from '../core/pd-products.js';

/** A mineral feed the system added by itself so calcium / phosphorus can be met (a few per cent of the dry matter at most). */
export interface AutoSupplement {
  code: string;
  nameBn: string;
  /** true when no approved market price exists and the catalogue average was used (tiny quantity, shown as an estimate). */
  priceEstimated: boolean;
  /** MINERAL = calcium / phosphorus source; FEED = another catalogue feed added because the picked feeds could not complete a ration. */
  kind?: 'MINERAL' | 'FEED';
}

/**
 * Shown when NO ration could be completed from the farmer's feeds (the catalogue feeds were already tried on top of them).
 *  ADD_FEEDS = a ration IS possible once these catalogue feeds (usually roughage the farmer did not pick) are added to his list.
 *  TARGET_TOO_HIGH = even all catalogue feeds together cannot give what the animal needs (typically a very high milk yield for the
 *  body weight / dry-matter intake); `maxMilkKgPerDay` is the highest milk yield that CAN be met.
 */
export interface RationAdvice {
  kind: 'ADD_FEEDS' | 'TARGET_TOO_HIGH';
  addFeeds: { code: string; nameBn: string; klass: string; priceEstimated: boolean }[];
  maxMilkKgPerDay?: number;
  messageBn: string;
}

export interface FeedStore {
  /** The ACTIVE (vet-approved) coefficient set, or null when none has been activated yet. */
  getActiveCoefficients(): Promise<RequirementCoefficients | null>;
  listIngredientRecords(): Promise<FeedIngredientRecord[]>;
  /** Every published catalogue row — evidence-marked or not — for screens that only want to list and price what people actually feed. Optional so simple stores (tests) need not implement it. */
  listCatalogueRecords?(): Promise<FeedIngredientRecord[]>;
  /** Supplier COA / batch analyses of the given ingredients (ACTIVE only). Optional so simple stores (tests) need not implement it. */
  listIngredientSpecs?(codes?: string[]): Promise<IngredientSpec[]>;
  listMainPrices(regionKey?: string): Promise<MainPrice[]>;
  /** Admin limits / overrides per ingredient. Optional so simple stores (tests) need not implement it. */
  getIngredientConfig?(): Promise<IngredientConfig>;
  /** Admin changes to the "প্রাণী ডাক্তার" products (names, doses, nutrition, on/off). Optional so simple stores (tests) need not implement it. */
  getPdProductConfig?(): Promise<PdProductConfig>;
  /** Admin nutrient standards (min / ideal / max per purpose). Optional so simple stores (tests) need not implement it. */
  getNutrientStandards?(): Promise<NutrientStandardsConfig>;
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
  /** Codes the farmer wants used less (mild preference only). */
  limitedCodes?: string[] | undefined;
  /** Codes the farmer will not use at all. */
  excludedCodes?: string[] | undefined;
  /** Ingredients the farmer has chosen (codes). */
  ingredientCodes: string[];
  /** true = only these feeds are used: no automatic extra feeds or minerals from the catalogue (the farm's library is the only source). Missing minerals / feeds come back as advice instead. */
  libraryOnly?: boolean | undefined;
  /** Per ingredient code: the supplier and / or batch whose COA numbers to use (optional). */
  specSelections?: Record<string, { supplierCode?: string | undefined; batchNo?: string | undefined }> | undefined;
  /** Feeds the farmer adds himself (company feed with the bag-label values, etc.); priced by his own price. */
  customIngredients?: CustomIngredientInput[] | undefined;
  /** Per-ingredient daily availability for this animal, kg as-fed (e.g. own grass). */
  availableKgPerDay?: Record<string, number> | undefined;
  /** Ingredients that must make up at least this % of the ration's dry matter (admin-mandated, e.g. Qurbani high package). */
  requiredMinPercentDm?: Record<string, number> | undefined;
  /** code → highest share of the ration's dry matter the farmer allows (a farmer-chosen cut on top of the admin limits). */
  maxPercentDm?: Record<string, number> | undefined;
  /** The farmer's own prices, used for his ration only; never written to the main table. */
  farmerPrices?: Record<string, number> | undefined;
  regionKey?: string | undefined;
  now?: Date | undefined;
  /** false = do not add the "প্রাণী ডাক্তার" products (ফ্যাটেনিং গুরু / দুধ মাস্টার / ক্যালসিয়াম মাস্টার). Default true. */
  usePdProducts?: boolean | undefined;
  /** Farmer-chosen gap-fill product(s) to add even when the animal type does not get them by default (e.g. calcium for a calf). */
  addPdGapFill?: 'PD_CALCIUM_MASTER'[] | undefined;
}

/** What the PD products add to the ration (see core/pd-products.ts). */
export interface PdProductsOutcome {
  /** Exact-dose products (গ্রাম/দিন, মাসে কত কেজি, দাম). */
  fixed: PdFixedLineSummary[];
  /** Products the optimiser sizes by the Ca/P shortfall (ক্যালসিয়াম মাস্টার, দুধেল গাভীর জন্য). Quantity is in each ration's lines. */
  gapFillCodes: PdProductCode[];
  warnings: PdPlanWarning[];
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
  /** Mineral feeds the system added on its own (calcium / phosphorus). */
  autoAdded: AutoSupplement[];
  /** The cash budget the optimiser actually used (BDT/day) and how it was derived. */
  budget: { cashTkPerDay: number | null; basis: 'DAILY' | 'MONTHLY' | 'DAILY_AND_MONTHLY' | 'NONE'; planningDays: number };
  /** "খাদ্য ও পুষ্টি": each tier's nutrients against the admin standard band (null when no confirmed standard / no ration). */
  nutrition: Record<RationTier, NutritionComparison | null>;
  /** The "প্রাণী ডাক্তার" products included in every ration (null when switched off or none apply). */
  pdProducts: PdProductsOutcome | null;
  /** Present only when no ration qualified: what to add / why the target cannot be met. */
  advice: RationAdvice | null;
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
  for (const [code, pct] of Object.entries(input.maxPercentDm ?? {})) {
    if (!(pct > 0 && pct <= 40)) p.push(`maxPercentDm.${code} must be >0 and ≤40`);
  }
  for (const [code, pct] of Object.entries(input.requiredMinPercentDm ?? {})) {
    if (!(pct > 0 && pct <= 40)) p.push(`requiredMinPercentDm.${code} must be >0 and ≤40`);
  }
  return p;
}

/** Analyze the farmer's actual daily quantities using the same active requirements and catalogue as formulation. */
export async function analyzeFarmRation(store: FeedStore, input: RationRequestInput, amounts: CurrentFeedAmount[]) {
  const problems = validateRequest(input);
  if (problems.length) return { ok: false as const, reason: 'INVALID_INPUT' as const, problems };
  const stored = await store.getActiveCoefficients();
  if (!stored) return { ok: false as const, reason: 'NO_ACTIVE_REQUIREMENT_SET' as const };
  const coefficients = completeCoefficients(stored);
  const bad = validateCoefficients(coefficients);
  if (bad.length) return { ok: false as const, reason: 'INVALID_ACTIVE_REQUIREMENT_SET' as const, problems: bad };
  const req = computeRequirement(input.animal, coefficients);
  const wanted = new Set(amounts.map((a) => a.code));
  const [catalogue, prices, config] = await Promise.all([
    store.listIngredientRecords(), store.listMainPrices(input.regionKey), store.getIngredientConfig?.(),
  ]);
  const custom = input.customIngredients ?? [];
  const records = [...catalogue, ...customToRecords(custom)].filter((r) => wanted.has(r.ingredientCode));
  const resolved = resolvePrices([...wanted], prices, {
    farmerPrivate: { ...input.farmerPrices, ...Object.fromEntries(custom.map((c) => [c.code, c.priceTkPerKg])) },
    ...(input.now ? { now: input.now } : {}),
  });
  const adapted = toFormulationIngredients(records, { purpose: input.animal.purpose, priceOverrides: resolved.prices });
  const unpriced = adapted.ingredients.map((i) => ({ ...i, priceTkPerKgAsFed: resolved.prices[i.code] ?? Number.NaN }));
  const ingredients = config ? applyIngredientLimits(unpriced, config, {
    purpose: input.animal.purpose, dmIntakeKg: req.requirement.dmIntakeKg, bodyWeightKg: input.animal.bodyWeightKg,
  }).ingredients : unpriced;
  try {
    const analysis = analyzeCurrentRation(amounts, ingredients, req.requirement);
    return { ok: true as const, coefficientVersion: req.coefficientVersion, requirement: req.requirement,
      requirementWarnings: req.warnings, analysis, prices: resolved };
  } catch (error) {
    return { ok: false as const, reason: 'INVALID_INPUT' as const, problems: [error instanceof Error ? error.message : 'INVALID_RATION'] };
  }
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
  const pdCatalog = resolvePdCatalog(store.getPdProductConfig ? await store.getPdProductConfig() : null);
  let pdPlan = input.usePdProducts === false ? undefined : planPdProducts(input.animal, pdCatalog);
  if (input.addPdGapFill?.includes('PD_CALCIUM_MASTER') && pdCatalog.products.PD_CALCIUM_MASTER.disabled !== true) {
    const base = pdPlan ?? { purpose: input.animal.purpose, fixed: [], gapFill: [], warnings: [] };
    if (!base.gapFill.some((p) => p.code === 'PD_CALCIUM_MASTER')) base.gapFill.push(pdCatalog.products.PD_CALCIUM_MASTER);
    pdPlan = base;
  }
  const standards = store.getNutrientStandards ? await store.getNutrientStandards() : null;
  const advise: AdviseSpec = {
    milkKg: input.animal.milkKgPerDay ?? 0,
    requirementAt: (milk) => computeRequirement({ ...input.animal, milkKgPerDay: milk }, coefficients).requirement,
  };
  let run = await formulateFor(store, input, req.requirement, input.animal.purpose, pdPlan, advise);
  if (!run.ok) return run;
  // The admin standard's ceiling for phosphorus / calcium is respected when that still gives complete rations (so a ration is not
  // "complete" yet far too rich in phosphorus from bran and polish). When it cannot, the plain rations above are kept.
  const std = standards && standards.status === 'CONFIRMED' ? standards.purposes.find((p) => p.purpose === input.animal.purpose) : undefined;
  const extraMax: Partial<Record<'p' | 'ca', number>> = {};
  for (const n of ['p', 'ca'] as const) {
    const m = std?.rows.find((r) => r.nutrient === n)?.max;
    if (typeof m === 'number' && m > 0 && req.requirement.maximums[n] == null) extraMax[n] = m;
  }
  if (Object.keys(extraMax).length > 0) {
    const capped = await formulateFor(store, input, { ...req.requirement, maximums: { ...req.requirement.maximums, ...extraMax } }, input.animal.purpose, pdPlan, advise);
    const okCount = (r: FormulateRun): number => r.rations.rations.filter((t) => t.qualified).length;
    if (capped.ok && okCount(capped) >= okCount(run)) run = capped;
  }
  const nutrition = { ECONOMY: null, BALANCED: null, HIGH: null } as Record<RationTier, NutritionComparison | null>;
  if (standards) {
    for (const t of run.rations.rations) {
      nutrition[t.tier] = t.result.lines.length > 0 ? compareWithStandards(t.result.nutrients, input.animal.purpose, standards) : null;
    }
  }
  return {
    ok: true,
    nutrition,
    coefficientVersion: req.coefficientVersion,
    requirement: req.requirement,
    breakdown: req.breakdown,
    requirementWarnings: req.warnings,
    rations: run.rations,
    prices: run.prices,
    unknownCodes: run.unknownCodes,
    autoAdded: run.autoAdded,
    budget: run.budget,
    pdProducts: run.pdProducts,
    advice: run.advice,
  };
}

/** How the advice can re-test a lower milk yield (DAIRY only). */
interface AdviseSpec {
  milkKg: number;
  requirementAt: (milkKg: number) => RationRequirement;
}

interface FormulateRun {
  ok: true;
  pdProducts: PdProductsOutcome | null;
  rations: RationSet;
  prices: { sources: Record<string, PriceSource>; staleCodes: string[]; missingCodes: string[] };
  unknownCodes: string[];
  autoAdded: AutoSupplement[];
  budget: { cashTkPerDay: number | null; basis: 'DAILY' | 'MONTHLY' | 'DAILY_AND_MONTHLY' | 'NONE'; planningDays: number };
  advice: RationAdvice | null;
}

type FormulateInput = Pick<
  RationRequestInput,
  'budgetTkPerDay' | 'budgetTkPerMonth' | 'planningDays' | 'supply' | 'preferredCodes' | 'limitedCodes' | 'excludedCodes' | 'ingredientCodes' | 'libraryOnly' | 'specSelections' | 'customIngredients' | 'availableKgPerDay' | 'requiredMinPercentDm' | 'maxPercentDm' | 'farmerPrices' | 'regionKey' | 'now'
>;

/** Shared by the rations and the calf starter: resolve ingredients and prices, then build the three rations for a requirement. */
async function formulateFor(
  store: FeedStore,
  input: FormulateInput,
  requirement: RationRequirement,
  purpose: AnimalProfile['purpose'],
  pd?: PdPlan,
  advise?: AdviseSpec,
): Promise<FormulateRun | { ok: false; reason: 'NO_INGREDIENTS_SELECTED' }> {
  const custom = input.customIngredients ?? [];
  const [dbRecordsBase, mainPrices] = await Promise.all([store.listIngredientRecords(), store.listMainPrices(input.regionKey)]);
  // Supplier COA / batch analysis: laid over the ingredient's own numbers ONLY when the request names a supplier or batch.
  const specSel = input.specSelections;
  const dbRecords =
    specSel && Object.keys(specSel).length > 0 && store.listIngredientSpecs
      ? applySpecs(dbRecordsBase, await store.listIngredientSpecs(Object.keys(specSel)), specSel, new Date().toISOString().slice(0, 10)).records
      : dbRecordsBase;
  const pdGapFill = (pd?.gapFill ?? []).map((p) => ({ ...pdGapFillRecord(p), avgPriceBdtPerKg: p.defaultPriceTkPerKg }));
  // ক্যালসিয়াম মাস্টার takes the place of the generic DCP for lactating cows (the farmer buys one calcium product, ours).
  // The generic mineral mix is dropped whenever one of our fixed-dose premixes is in the ration: they already carry the mineral source.
  const hasFixedPd = (pd?.fixed.length ?? 0) > 0;
  const generic = dbRecords.filter((r) => !(pdGapFill.length > 0 && r.ingredientCode === 'BD_DCP') && !(hasFixedPd && r.ingredientCode === 'BD_MINERAL_MIX'));
  const records = [...generic, ...pdGapFill, ...customToRecords(custom)];
  const excluded = new Set(input.excludedCodes ?? []);
  const wanted = new Set([...input.ingredientCodes, ...custom.map((c) => c.code)].filter((c) => !excluded.has(c)));
  if (wanted.size === 0) return { ok: false, reason: 'NO_INGREDIENTS_SELECTED' };
  const picked = records.filter((r) => wanted.has(r.ingredientCode));
  // Calcium and phosphorus cannot be met from grass, straw and grains alone, so the mineral feeds of the catalogue (DCP,
  // mineral mix) are added automatically — at most a few per cent of the dry matter (capped in the engine).
  const libraryOnly = input.libraryOnly === true;
  // In farm-library mode no catalogue mineral is added, but our own gap-fill product (ক্যালসিয়াম মাস্টার) always is: it is the
  // farm's own product, not an outside feed.
  const pdGapCodes = new Set(pdGapFill.map((r) => r.ingredientCode));
  const autoRecords = records.filter(
    (r) =>
      !wanted.has(r.ingredientCode) &&
      !r.manualOnly &&
      !excluded.has(r.ingredientCode) &&
      (!libraryOnly || pdGapCodes.has(r.ingredientCode)) &&
      (r.klass ?? classifyIngredient(r.ingredientCode, r.dmPercent, r.cpPercent, r.ndfPercent)) === 'MINERAL' &&
      (Number(r.caPercent ?? 0) > 0 || Number(r.pPercent ?? 0) > 0),
  );
  // Feeds the farmer did not pick: held back, and used ONLY if his own feeds cannot complete a ration (or a tier would repeat a cheaper
  // one). Roughage stays his own choice; calves have a fixed starter mix.
  const NOT_EXTRA = new Set(['GREEN_FODDER', 'SILAGE', 'DRY_ROUGHAGE', 'MINERAL', 'ADDITIVE']);
  const pickedOrAuto = new Set([...picked, ...autoRecords].map((r) => r.ingredientCode));
  const extraRecords =
    purpose === 'CALF' || libraryOnly
      ? []
      : records.filter(
          (r) =>
            !pickedOrAuto.has(r.ingredientCode) &&
            !r.manualOnly &&
            !excluded.has(r.ingredientCode) &&
            !r.ingredientCode.startsWith('PD_') &&
            !r.ingredientCode.startsWith('CUSTOM_') &&
            !NOT_EXTRA.has(r.klass ?? classifyIngredient(r.ingredientCode, r.dmPercent, r.cpPercent, r.ndfPercent)) &&
            (Number(r.avgPriceBdtPerKg ?? 0) > 0 || mainPrices.some((m) => m.code === r.ingredientCode)),
        );
  const extraCodes = new Set(extraRecords.map((r) => r.ingredientCode));
  // Remaining catalogue feeds (mostly roughage the farmer did not pick): never used in a ration, only to find what he should ADD.
  const usedOrExtra = new Set([...pickedOrAuto, ...extraCodes]);
  const candidateRecords =
    purpose === 'CALF' || !advise
      ? []
      : records.filter(
          (r) =>
            !usedOrExtra.has(r.ingredientCode) &&
            !r.manualOnly &&
            !excluded.has(r.ingredientCode) &&
            !r.ingredientCode.startsWith('PD_') &&
            !r.ingredientCode.startsWith('CUSTOM_') &&
            (r.klass ?? classifyIngredient(r.ingredientCode, r.dmPercent, r.cpPercent, r.ndfPercent)) !== 'ADDITIVE' &&
            (libraryOnly || (r.klass ?? classifyIngredient(r.ingredientCode, r.dmPercent, r.cpPercent, r.ndfPercent)) !== 'MINERAL') &&
            (Number(r.avgPriceBdtPerKg ?? 0) > 0 || mainPrices.some((m) => m.code === r.ingredientCode)),
        );
  const candidateCodes = new Set(candidateRecords.map((r) => r.ingredientCode));
  const chosen = [...picked, ...autoRecords, ...extraRecords, ...candidateRecords];
  const unknownCodes = input.ingredientCodes.filter((c) => !records.some((r) => r.ingredientCode === c));

  const farmerPrivate = { ...(input.farmerPrices ?? {}), ...Object.fromEntries(custom.map((c) => [c.code, c.priceTkPerKg])) };
  const resolved = resolvePrices(chosen.map((r) => r.ingredientCode), mainPrices, {
    ...(Object.keys(farmerPrivate).length > 0 ? { farmerPrivate } : {}),
    ...(input.now ? { now: input.now } : {}),
  });

  // Feeds that have a real price (approved market price or the farmer's own): only these can be recommended in "add these feeds" advice,
  // because a feed the farmer adds WITHOUT a price is dropped again by the engine (PRICE_MISSING) and the advice would not work.
  const adviceReady = new Set(Object.keys(resolved.prices));
  // A mineral with no approved market price falls back to the catalogue average (tiny quantity); it is flagged as an estimate.
  const autoAdded: AutoSupplement[] = [];
  for (const r of autoRecords) {
    const approved = r.ingredientCode in resolved.prices;
    const avg = Number(r.avgPriceBdtPerKg ?? Number.NaN);
    if (!approved && Number.isFinite(avg) && avg > 0) {
      resolved.prices[r.ingredientCode] = avg;
      resolved.missingCodes = resolved.missingCodes.filter((c) => c !== r.ingredientCode);
    }
    if (r.ingredientCode in resolved.prices) autoAdded.push({ code: r.ingredientCode, nameBn: r.nameBn ?? r.ingredientCode, priceEstimated: !approved });
  }

  // The farmer never picked these, so a missing price for them is not shown as a warning.
  const autoCodes = new Set([...autoRecords, ...extraRecords, ...candidateRecords].map((r) => r.ingredientCode));
  resolved.missingCodes = resolved.missingCodes.filter((c) => !autoCodes.has(c));
  // Catalogue feeds without an approved market price use the catalogue average (flagged as an estimate when one of them is used).
  const extraEstimated = new Set<string>();
  for (const r of [...extraRecords, ...candidateRecords]) {
    const avg = Number(r.avgPriceBdtPerKg ?? Number.NaN);
    if (!(r.ingredientCode in resolved.prices) && Number.isFinite(avg) && avg > 0) {
      resolved.prices[r.ingredientCode] = avg;
      extraEstimated.add(r.ingredientCode);
    }
  }

  const planningDays = input.planningDays ?? DEFAULT_PLANNING_DAYS;
  const farmSupply = toFarmSupply(input.supply, planningDays);
  const { ingredients } = toFormulationIngredients(chosen, {
    purpose,
    priceOverrides: resolved.prices, // only approved main prices (or the farmer's own) — never the catalogue average
    ...(input.availableKgPerDay ? { availableAsFedKg: input.availableKgPerDay } : {}),
    ...(farmSupply ? { farmSupply } : {}),
    ...(input.preferredCodes ? { preferredCodes: input.preferredCodes } : {}),
    ...(input.limitedCodes ? { limitedCodes: input.limitedCodes } : {}),
  });
  // An ingredient with no approved price has no entry in resolved.prices → the adapter would fall back to the
  // catalogue average; strip those so the core drops them with PRICE_MISSING instead.
  const required = input.requiredMinPercentDm ?? {};
  // Admin limits (max/min share, kg per day, kg per 100 kg body weight): the engine never exceeds them.
  const ingConfig = store.getIngredientConfig ? await store.getIngredientConfig() : null;
  const limited = ingConfig
    ? applyIngredientLimits(ingredients, ingConfig, { purpose, dmIntakeKg: requirement.dmIntakeKg, bodyWeightKg: requirement.bodyWeightKg })
    : { ingredients, notes: [] };
  const priced = limited.ingredients.map((i) => {
    const own = i.code in resolved.prices ? i : { ...i, priceTkPerKgAsFed: Number.NaN };
    const cap = input.maxPercentDm?.[i.code];
    const base = cap === undefined ? own : { ...own, maxPercentDm: own.maxPercentDm !== undefined ? Math.min(own.maxPercentDm, cap) : cap };
    const req = required[i.code];
    if (req === undefined) return base;
    // a mandatory share can never exceed the admin's maximum for that ingredient (else the model is unsolvable)
    const wanted = Math.max(base.minPercentDm ?? 0, req);
    return { ...base, minPercentDm: base.maxPercentDm !== undefined ? Math.min(wanted, base.maxPercentDm) : wanted };
  });

  // PD products with an exact daily dose (ফ্যাটেনিং গুরু / দুধ মাস্টার): added at min = max share of the dry matter, so every
  // ration carries them and their calcium / phosphorus and cash cost count in the optimisation.
  let pdOutcome: PdProductsOutcome | null = null;
  if (pd && (pd.fixed.length > 0 || pd.gapFill.length > 0 || pd.warnings.length > 0)) {
    const pdPrices = resolvePrices(pd.fixed.map((d) => d.product.code), mainPrices, { ...(input.now ? { now: input.now } : {}) });
    const fixed: PdFixedLineSummary[] = [];
    for (const d of pd.fixed) {
      const approved = d.product.code in pdPrices.prices;
      const price = approved ? pdPrices.prices[d.product.code]! : d.product.defaultPriceTkPerKg;
      priced.push(pdFixedIngredient(d, requirement.dmIntakeKg, price));
      fixed.push(summarizeFixedDose(d, price, !approved));
    }
    pdOutcome = { fixed, gapFillCodes: pd.gapFill.map((p) => p.code), warnings: pd.warnings };
  }

  const budget = effectiveBudget(input.budgetTkPerDay, input.budgetTkPerMonth, planningDays);
  const ownPriced = priced.filter((i) => !extraCodes.has(i.code) && !candidateCodes.has(i.code));
  const extraPriced = priced.filter((i) => extraCodes.has(i.code) && Number.isFinite(i.priceTkPerKgAsFed));
  const candidatePriced = priced.filter((i) => candidateCodes.has(i.code) && Number.isFinite(i.priceTkPerKgAsFed));
  const rations = buildRationSet(ownPriced, requirement, purpose, budget.cashTkPerDay ?? undefined, extraPriced);
  const nameOf = new Map(records.map((r) => [r.ingredientCode, r.nameBn ?? r.ingredientCode]));
  for (const code of rations.addedCodes) autoAdded.push({ code, nameBn: nameOf.get(code) ?? code, priceEstimated: extraEstimated.has(code), kind: 'FEED' });

  // No ration at all: tell the farmer exactly what to add, or that the target itself is beyond what feed can give.
  let advice: RationAdvice | null = null;
  if (advise && purpose !== 'CALF' && !rations.rations.some((r) => r.qualified)) {
    const base = [...ownPriced, ...extraPriced];
    const adviceCandidates = candidatePriced.filter((c) => adviceReady.has(c.code));
    const found = adviseFeeds(base, adviceCandidates, requirement, purpose);
    if (found.feasible && found.addCodes.length > 0) {
      const addFeeds = found.addCodes.map((code) => ({
        code,
        nameBn: nameOf.get(code) ?? code,
        klass: String(((): string | undefined => { const r = records.find((x) => x.ingredientCode === code); return r ? (r.klass ?? classifyIngredient(r.ingredientCode, r.dmPercent, r.cpPercent, r.ndfPercent)) : undefined; })() ?? ''),
        priceEstimated: extraEstimated.has(code),
      }));
      advice = {
        kind: 'ADD_FEEDS',
        addFeeds,
        messageBn: `আপনার বাছাই করা খাবারে সব চাহিদা নিরাপদে মেটানো যাচ্ছে না। তালিকায় এই ${bnDigits(addFeeds.length)}টি খাবার যোগ করুন: ${addFeeds.map((f) => f.nameBn).join(', ')}। যোগ করে আবার হিসাব করলে রেশন হবে।`,
      };
    } else if (!found.feasible) {
      const pool = [...base, ...adviceCandidates];
      let maxMilk: number | undefined;
      if (purpose === 'DAIRY' && advise.milkKg > 1) {
        for (let m = Math.floor(advise.milkKg) - (Number.isInteger(advise.milkKg) ? 1 : 0); m >= 1; m--) {
          if (canCompleteRation(pool, advise.requirementAt(m), purpose)) {
            maxMilk = m;
            break;
          }
        }
      }
      const meNeed = requirement.minimums.me;
      const lead =
        purpose === 'DAIRY' && advise.milkKg > 0
          ? `দৈনিক ${bnDigits(Math.round(advise.milkKg * 10) / 10)} কেজি দুধ দিলে এই গাভীর শক্তি-চাহিদা শুকনো খাবারের প্রতি কেজিতে প্রায় ${bnDigits(Math.round((meNeed ?? 0) * 10) / 10)} MJ — পেটের ধারণক্ষমতা (${bnDigits(Math.round(requirement.dmIntakeKg * 10) / 10)} কেজি শুকনো খাবার) ও দানাদারের নিরাপদ সীমা মেনে ক্যাটালগের সব খাবার মিলিয়েও ততটা পুষ্টি দেওয়া যায় না।`
          : 'এই লক্ষ্যের পুষ্টি-চাহিদা ক্যাটালগের সব খাবার মিলিয়েও নিরাপদে মেটানো যায় না।';
      const tail =
        maxMilk !== undefined
          ? ` এই খাবারে সর্বোচ্চ প্রায় ${bnDigits(maxMilk)} কেজি দুধের রেশন সম্ভব। বাড়তি দুধের জন্য বাইপাস ফ্যাট/বিশেষ খাবার বা পশুচিকিৎসকের পরামর্শ লাগবে।`
          : ' খাবার যোগ করে লাভ হবে না — লক্ষ্য (দুধ/ওজন বৃদ্ধি) কমিয়ে দেখুন বা পশুচিকিৎসকের পরামর্শ নিন।';
      advice = { kind: 'TARGET_TOO_HIGH', addFeeds: [], ...(maxMilk !== undefined ? { maxMilkKgPerDay: maxMilk } : {}), messageBn: lead + tail };
    }
  }
  return {
    ok: true,
    pdProducts: pdOutcome,
    rations,
    prices: { sources: resolved.sources, staleCodes: resolved.staleCodes, missingCodes: resolved.missingCodes },
    unknownCodes,
    autoAdded,
    budget: { ...budget, planningDays },
    advice,
  };
}

// ---------- calves under ~3 months: milk + starter schedule ----------

export interface PreWeaningRequestInput {
  libraryOnly?: boolean | undefined;
  limitedCodes?: string[] | undefined;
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
      ...(input.libraryOnly ? { libraryOnly: true } : {}),
      ...(input.customIngredients ? { customIngredients: input.customIngredients } : {}),
      ...(input.supply ? { supply: input.supply } : {}),
      ...(input.farmerPrices ? { farmerPrices: input.farmerPrices } : {}),
      ...(input.preferredCodes ? { preferredCodes: input.preferredCodes } : {}),
      ...(input.limitedCodes ? { limitedCodes: input.limitedCodes } : {}),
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
  /** The solved ration plus its meal split, acidosis summary and notices (so the care plan can show meal times). */
  ration: RationSet['rations'][number]['result'] & Pick<RationSet['rations'][number], 'meals' | 'safety' | 'notices'> & { engineRev: number };
}

/** Turns the farmer's choice into the payload that becomes the active plan. Refuses rations that did not solve. */
export function selectRation(
  options: RationOptionsSuccess,
  input: RationRequestInput,
  tier: RationTier,
): { ok: true; plan: RationPlanDraft } | { ok: false; reason: 'TIER_NOT_AVAILABLE' | 'RATION_NOT_VALID' | 'RATION_UNSAFE'; detail?: string } {
  const chosen = options.rations.rations.find((r) => r.tier === tier);
  if (!chosen) return { ok: false, reason: 'TIER_NOT_AVAILABLE' };
  if (chosen.result.lines.length === 0) return { ok: false, reason: 'RATION_NOT_VALID', detail: chosen.result.status };
  // Safety gate: a ration with too little fibre or too much concentrate / grain is never put into use.
  if (!chosen.qualified || chosen.safety.blocked) return { ok: false, reason: 'RATION_UNSAFE', detail: [...chosen.unmetBn, ...chosen.safety.blockReasonsBn].join('; ') };
  return {
    ok: true,
    plan: {
      selectedTier: tier,
      recommendedTier: options.rations.recommended,
      coefficientVersion: options.coefficientVersion,
      costBdtPerDay: chosen.result.totals.costTk,
      input,
      requirement: options.requirement,
      ration: { ...chosen.result, meals: chosen.meals, safety: chosen.safety, notices: chosen.notices, engineRev: FEED_ENGINE_REV },
    },
  };
}
