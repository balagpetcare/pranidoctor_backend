import { z } from 'zod';

import { requireAdminApiActor } from '../../../legacy/web/lib/admin-auth/api-guard.js';
import { jsonError, jsonOk } from '../../../legacy/web/lib/api-response.js';
import { requireMobileCustomer } from '../../../legacy/web/lib/mobile-auth/guard.js';
import {
  createPrismaWeightStore,
  gateWeight,
  projectedWeight,
  type ServiceFailure,
  type WeightPurpose,
} from '../../animal-weight/index.js';
import { getPrisma } from '../../../shared/database/prisma.js';
import { listPdMediaForFarmer, pdMediaSummary } from './pd-product-media.adapter.js';
import { packPriceTk, pdSellPricePerKg } from './pd-product-order.adapter.js';
import { classifyIngredient } from '../../feed-formulation/core/adapter.js';
import { reviewSavedRation } from '../../feed-formulation/core/ration-review.js';
import { compareRationAmounts } from '../../feed-formulation/core/current-ration.js';
import { changedAnimalInputs } from '../../farm-ops/formula-eligibility.js';
import { rationNeedsChangeover } from '../../care-plan/care-plan.rules.js';
import {
  markFeedsRemoved,
  unmarkFeedsRemoved,
} from '../../feed-formulation/service/farm-feed-removed.js';
import {
  farmListKey,
  knownCatalogueCodes,
  linesOutsideLibrary,
  loadFarmLibrary,
} from '../../feed-formulation/service/farm-library.js';
import {
  addToFarmFeedList,
  FARM_FEED_LIST_MAX_CODES,
  FARM_FEED_LIST_MAX_CUSTOM,
  normalizeFarmFeedList,
  type FarmFeedListInput,
} from '../../feed-formulation/service/farm-feed-list.js';
import { Prisma } from '../../../generated/prisma/index.js';
import { PD_PRODUCT_CODES, isPdProductCode } from '../../feed-formulation/core/pd-products.js';
import {
  campaignWindow,
  DRAFT_COEFFICIENTS,
  mergeQurbaniConfig,
  growthBreedOrFallback,
  projectPackage,
  resolveGrowthBreed,
  QURBANI_PACKAGE_KEYS,
  validateQurbaniConfig,
  validateStandards,
  defaultStandards,
  compareWithStandards,
  type NutrientReport,
  type NutrientStandardsConfig,
  type RequirementCoefficients,
  EMERGENCY_REASONS,
  EMERGENCY_REASON_CODES,
  computeRecipe,
  resolvePdProduct,
  PD_CATEGORIES,
  type PdResolvedProduct,
  type PdProfilePatch,
} from '../../feed-formulation/core/index.js';
import {
  choicesToSupply,
  describeCampaign,
  describeQurbaniPackages,
  generateQurbaniPackages,
} from '../../feed-formulation/service/qurbani.service.js';
import {
  generatePreWeaningPlan,
  analyzeFarmRation,
  generateRationOptions,
  selectRation,
  validateCustomIngredients,
  type PreWeaningRequestInput,
  type RationRequestInput,
} from '../../feed-formulation/service/feed-formulation.service.js';
import {
  createPrismaFeedStore,
  createRequirementSet,
  decidePriceRequest,
  getActivePlan,
  getRationLock,
  releaseRationLock,
  listLockedRations,
  saveRationDraft,
  clearRationDraft,
  getQurbaniConfig,
  saveQurbaniConfig,
  getNutrientStandards,
  saveNutrientStandards,
  getRequirementSet,
  listIngredientAdminRows,
  listIngredientAudit,
  getPdProductConfig,
  savePdProduct,
  revertPdProduct,
  listPdAudit,
  listPdProducts,
  getPdProduct,
  createPdProduct,
  duplicatePdProduct,
  setPdArchived,
  bulkPdAction,
  PD_BULK_MAX,
  revertIngredientProfile,
  saveIngredientProfile,
  listMainPriceRows,
  listMyPriceRequests,
  listPriceAudit,
  listPriceRequests,
  listRequirementSets,
  moveRequirementSet,
  proposePrice,
  saveActivePlan,
  listActiveQurbaniPlans,
  listQurbaniAnimals,
  getActiveQurbaniPlanMeta,
  setMainPrice,
  updateDraftSet,
  type RepoResult,
} from '../../feed-formulation/service/feed-store.prisma.js';

type Ctx = { params: Promise<{ id: string }> };

async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return undefined;
  }
}
const bad = (detail?: unknown) =>
  jsonError(
    'VALIDATION_ERROR',
    'তথ্য সঠিক নয়',
    422,
    detail === undefined ? undefined : { detail }
  );
function respond<T>(r: RepoResult<T>): Response {
  return r.ok ? jsonOk(r.data) : jsonError(r.code, r.message, r.httpStatus);
}

// ---------- shared schemas ----------

const animalSchema = z
  .object({
    purpose: z.enum([
      'DAIRY',
      'FATTENING',
      'GROWING',
      'GROWING',
      'CALF',
      'DRY_PREGNANT',
      'DRY_OPEN',
      'DRY_OPEN',
      'HEIFER',
    ]),
    breedGroup: z.enum(['CROSSBRED', 'EXOTIC']),
    /** Only a projected weight (>= the confirmed weight, <= x1.8) is honoured; otherwise the server uses the confirmed weight. */
    bodyWeightKg: z.number().optional(),
    ageMonths: z.number().min(0).max(300).optional(),
    milkKgPerDay: z.number().optional(),
    milkFatPercent: z.number().optional(),
    targetAdgKg: z.number().optional(),
    gestationDay: z.number().optional(),
  })
  .strict();

const supplySchema = z
  .object({
    ownStockKg: z.number().min(0).optional(),
    ownKgPerDay: z.number().min(0).optional(),
    ownValueTkPerKg: z.number().min(0).optional(),
    canPurchase: z.boolean().optional(),
    maxPurchaseKgPerMonth: z.number().min(0).optional(),
    maxPurchaseKgPerDay: z.number().min(0).optional(),
  })
  .strict();

const customIngredientSchema = z
  .object({
    code: z.string().regex(/^CUSTOM_[A-Za-z0-9_]{1,60}$/),
    nameBn: z.string().min(1).max(80),
    kind: z.enum(['COMMERCIAL', 'OTHER']),
    dmPercent: z.number(),
    cpPercent: z.number(),
    tdnPercent: z.number().optional(),
    meMjPerKgDm: z.number().optional(),
    ndfPercent: z.number().optional(),
    caPercent: z.number().optional(),
    pPercent: z.number().optional(),
    priceTkPerKg: z.number().positive(),
  })
  .strict();

const rationSchema = z
  .object({
    livestockId: z.string().min(1, 'প্রাণী বাছাই করুন'),
    animal: animalSchema,
    budgetTkPerDay: z.number().positive().optional(),
    budgetTkPerMonth: z.number().positive().optional(),
    planningDays: z.number().min(1).max(366).optional(),
    supply: z.record(z.string().min(1).max(96), supplySchema).optional(),
    preferredCodes: z.array(z.string().min(1).max(96)).max(40).optional(),
    limitedCodes: z.array(z.string().min(1).max(96)).max(40).optional(),
    excludedCodes: z.array(z.string().min(1).max(96)).max(40).optional(),
    ingredientCodes: z.array(z.string().min(1).max(96)).max(40).default([]),
    customIngredients: z.array(customIngredientSchema).max(10).optional(),
    availableKgPerDay: z.record(z.string(), z.number().min(0)).optional(),
    requiredMinPercentDm: z.record(z.string().min(1).max(96), z.number().gt(0).max(40)).optional(),
    farmerPrices: z.record(z.string(), z.number().positive()).optional(),
    regionKey: z.string().max(64).optional(),
  })
  .strict();

/**
 * The farm's own stock (kg on hand, from the feed store) as "own stock" supply for the ration engine: the engine uses own stock
 * first (cash cost 0) and buys only the rest. The stock is shared between the farm's animals that have an active ration, so one
 * animal is offered its share (DRAFT: an equal share). Whatever the app sent for a feed wins over the store figure.
 */
async function farmStockSupply(
  customerId: string,
  animalId?: string
): Promise<Record<string, { ownStockKg: number }>> {
  const prisma = getPrisma();
  const [rows, plans] = await Promise.all([
    prisma.farmFeedStock.findMany({
      where: { customerId, isActive: true, onHandKg: { gt: 0 } },
      select: { feedCode: true, onHandKg: true },
    }),
    prisma.feedRationPlan.findMany({
      where: { customerId, status: 'ACTIVE', animalId: { not: null } },
      select: { animalId: true },
    }),
  ]);
  const others = new Set(
    plans.map((x) => x.animalId).filter((id): id is string => !!id && id !== animalId)
  );
  const sharing = others.size + 1;
  const out: Record<string, { ownStockKg: number }> = {};
  for (const r of rows) {
    const kg = Number(r.onHandKg) / sharing;
    if (kg > 0.001) out[r.feedCode] = { ownStockKg: Math.round(kg * 1000) / 1000 };
  }
  return out;
}

function toInput(
  p: z.infer<typeof rationSchema>,
  bodyWeightKg: number,
  stock: Record<string, { ownStockKg: number }> = {}
): RationRequestInput {
  const supply = { ...stock, ...(p.supply ?? {}) };
  return {
    animal: { ...p.animal, bodyWeightKg },
    ingredientCodes: p.ingredientCodes,
    libraryOnly: true,
    ...(p.customIngredients ? { customIngredients: p.customIngredients } : {}),
    ...(p.budgetTkPerDay !== undefined ? { budgetTkPerDay: p.budgetTkPerDay } : {}),
    ...(p.budgetTkPerMonth !== undefined ? { budgetTkPerMonth: p.budgetTkPerMonth } : {}),
    ...(p.planningDays !== undefined ? { planningDays: p.planningDays } : {}),
    ...(Object.keys(supply).length > 0 ? { supply } : {}),
    ...(p.preferredCodes ? { preferredCodes: p.preferredCodes } : {}),
    ...(p.limitedCodes ? { limitedCodes: p.limitedCodes } : {}),
    ...(p.excludedCodes ? { excludedCodes: p.excludedCodes } : {}),
    ...(p.availableKgPerDay ? { availableKgPerDay: p.availableKgPerDay } : {}),
    ...(p.requiredMinPercentDm ? { requiredMinPercentDm: p.requiredMinPercentDm } : {}),
    ...(p.farmerPrices ? { farmerPrices: p.farmerPrices } : {}),
    ...(p.regionKey !== undefined ? { regionKey: p.regionKey } : {}),
  };
}

type Failure = Extract<Awaited<ReturnType<typeof generateRationOptions>>, { ok: false }>;
function optionsFailure(f: Failure): Response {
  switch (f.reason) {
    case 'NO_ACTIVE_REQUIREMENT_SET':
      return jsonError(
        'NO_ACTIVE_REQUIREMENT_SET',
        'রেশন হিসাব এখনও চালু হয়নি। অনুগ্রহ করে পরে চেষ্টা করুন।',
        503
      );
    case 'INVALID_ACTIVE_REQUIREMENT_SET':
      return jsonError('REQUIREMENT_SET_INVALID', 'রেশন হিসাব সাময়িকভাবে অনুপলব্ধ।', 503);
    case 'NO_INGREDIENTS_SELECTED':
      return jsonError('NO_INGREDIENTS_SELECTED', 'অন্তত একটি খাদ্য উপাদান বাছাই করুন।', 422);
    default:
      return jsonError('INVALID_INPUT', 'তথ্য সঠিক নয়', 422, { problems: f.problems });
  }
}

const weightFailure = (f: ServiceFailure): Response =>
  jsonError(f.code, f.messageBn, f.httpStatus, f.extra);
const rationPurpose = (purpose: string): WeightPurpose =>
  purpose === 'FATTENING' ? 'FATTENING' : 'FEED';

// ---------- farmer ----------

/** GET /api/mobile/feed/ingredients?regionKey= — every feed the catalogue holds, with its full nutrition and the approved main price (if any). */
export async function handleIngredients(request: Request): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const regionKey = new URL(request.url).searchParams.get('regionKey') ?? '';
  const store = createPrismaFeedStore();
  const [records, prices] = await Promise.all([
    // The whole catalogue, not only what the optimiser may pick: the farmer can
    // write down a feed that has no evidence grade yet, and the app lists it.
    store.listCatalogueRecords?.() ?? store.listIngredientRecords(),
    store.listMainPrices(regionKey),
  ]);
  const byCode = new Map(prices.map((p) => [p.code, p]));
  return jsonOk({
    items: records.map((r) => ({
      code: r.ingredientCode,
      nameBn: r.nameBn ?? r.ingredientCode,
      nameEn: r.nameEn ?? null,
      localNamesBn: r.localNamesBn ?? [],
      group:
        r.klass ?? classifyIngredient(r.ingredientCode, r.dmPercent, r.cpPercent, r.ndfPercent),
      dmPercent: r.dmPercent,
      cpPercent: r.cpPercent ?? null,
      tdnPercent: r.tdnPercent ?? null,
      ndfPercent: r.ndfPercent ?? null,
      caPercent: r.caPercent ?? null,
      pPercent: r.pPercent ?? null,
      meValueMjPerKg: r.meValueMjPerKg ?? null,
      verified: r.verified ?? true,
      mainPriceBdtPerKg: byCode.get(r.ingredientCode)?.priceTkPerKg ?? null,
      priceConfirmedAt: byCode.get(r.ingredientCode)?.confirmedAt ?? null,
    })),
  });
}

const analyzeSchema = z.object({
  livestockId: z.string().min(1),
  animal: animalSchema,
  amounts: z.array(z.object({ code: z.string().min(1).max(96), asFedKgPerDay: z.number().finite().positive().max(500) }).strict()).min(1).max(80),
  includeSuggestions: z.boolean().optional(),
  /** Where the suggested fix may come from: the feeds already written here (CURRENT) or the whole farm library (LIBRARY, default). */
  suggestFrom: z.enum(['CURRENT', 'LIBRARY']).optional(),
  /** true = keep this check in the animal's history (the checker screen shows the last ones). */
  record: z.boolean().optional(),
}).strict();

const rationCheckKey = (customerId: string): string => `feed.ration-check:${customerId}`;
/** How many checks are kept per farm (the app shows only the last few, the rest is there for the vet). */
const RATION_CHECK_KEEP = 50;

export type RationCheckEntry = {
  id: string;
  at: string;
  livestockId: string;
  purpose: string;
  bodyWeightKg: number;
  suggestFrom: 'CURRENT' | 'LIBRARY';
  amounts: { code: string; asFedKgPerDay: number }[];
  dmKgPerDay: number;
  roughagePercentDm: number;
  marketCostTkPerDay: number | null;
  belowCount: number;
  aboveCount: number;
  nutrients: { nutrient: string; achieved: number | null; status: string }[];
};

async function readRationChecks(customerId: string): Promise<RationCheckEntry[]> {
  const row = await getPrisma().setting.findUnique({ where: { key: rationCheckKey(customerId) } });
  const items = (row?.valueJson as { items?: unknown } | null)?.items;
  return Array.isArray(items) ? (items as RationCheckEntry[]) : [];
}

/** Adds one check to the farm's history (newest first, latest 50). */
async function recordRationCheck(customerId: string, entry: RationCheckEntry): Promise<void> {
  const key = rationCheckKey(customerId);
  await getPrisma().$transaction(async (tx) => {
    const row = await tx.setting.findUnique({ where: { key } });
    const prev = (row?.valueJson as { items?: unknown } | null)?.items;
    const items = (Array.isArray(prev) ? (prev as RationCheckEntry[]) : []).slice(0, RATION_CHECK_KEEP - 1);
    const valueJson = { items: [entry, ...items] } as unknown as Prisma.InputJsonValue;
    await tx.setting.upsert({ where: { key }, create: { key, valueJson }, update: { valueJson } });
  });
}

/** GET /api/mobile/feed/analyze[?livestockId=&limit=] — the ration checks saved for this farm, newest first. */
export async function handleAnalyzeHistory(request: Request): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const q = new URL(request.url).searchParams;
  const livestockId = q.get('livestockId');
  const wanted = Number(q.get('limit'));
  const limit = Number.isFinite(wanted) && wanted > 0 ? Math.min(RATION_CHECK_KEEP, Math.floor(wanted)) : 20;
  const all = await readRationChecks(auth.ctx.customerProfileId);
  const items = all
    .filter((x): x is RationCheckEntry => Boolean(x) && typeof x === 'object')
    .filter((x) => !livestockId || x.livestockId === livestockId)
    .slice(0, limit);
  return jsonOk({ items, total: all.length });
}

/** POST /api/mobile/feed/analyze — assess actual amounts and optionally propose fresh alternatives. */
export async function handleAnalyzeRation(request: Request): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const p = analyzeSchema.safeParse(await readJson(request));
  if (!p.success) return bad(p.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`));
  const cid = auth.ctx.customerProfileId;
  const gate = await gateWeight(createPrismaWeightStore(), cid, p.data.livestockId,
    rationPurpose(p.data.animal.purpose), new Date());
  if (!gate.ok) return weightFailure(gate);
  const body = rationSchema.parse({ livestockId: p.data.livestockId, animal: p.data.animal,
    ingredientCodes: p.data.amounts.map((a) => a.code) });
  const libErr = await gateFarmLibrary(cid, body);
  if (libErr) return libErr;
  const bodyWeightKg = projectedWeight(p.data.animal.bodyWeightKg, gate.weight.kg);
  const result = await analyzeFarmRation(createPrismaFeedStore(),
    toInput(body, bodyWeightKg), p.data.amounts);
  if (!result.ok) return optionsFailure(result);
  const suggestFrom = p.data.suggestFrom ?? 'LIBRARY';
  let suggestions: Awaited<ReturnType<typeof generateRationOptions>> | null = null;
  if (p.data.includeSuggestions) {
    // CURRENT = only the feeds this ration already has; LIBRARY = the farm's whole feed list (the default).
    let alternatives = body;
    if (suggestFrom !== 'CURRENT') {
      alternatives = rationSchema.parse({ livestockId: p.data.livestockId, animal: p.data.animal });
      const error = await gateFarmLibrary(cid, alternatives);
      if (error) return error;
    }
    const stock = await farmStockSupply(cid, p.data.livestockId);
    suggestions = await generateRationOptions(createPrismaFeedStore(),
      toInput(alternatives, bodyWeightKg, stock));
  }
  // Feed names for the "what changes" lines: a feed that is dropped is only in the current ration, so both sides are read.
  const nameOf = new Map<string, string>([
    ...result.analysis.lines.map((l) => [l.code, l.nameBn] as const),
    ...(suggestions?.ok
      ? suggestions.rations.rations.flatMap((r) => r.result.lines.map((l) => [l.code, l.nameBn] as const))
      : []),
  ]);
  const changes = rationChanges(suggestions, p.data.amounts, nameOf);
  const belowCount = result.analysis.nutrients.filter((n) => n.status === 'BELOW_MIN').length;
  const aboveCount = result.analysis.nutrients.filter((n) => n.status === 'ABOVE_MAX').length;
  let recorded = false;
  if (p.data.record) {
    await recordRationCheck(cid, {
      id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
      at: new Date().toISOString(),
      livestockId: p.data.livestockId,
      purpose: p.data.animal.purpose,
      bodyWeightKg,
      suggestFrom,
      amounts: p.data.amounts.map((a) => ({ code: a.code, asFedKgPerDay: a.asFedKgPerDay })),
      dmKgPerDay: result.analysis.dmKgPerDay,
      roughagePercentDm: result.analysis.roughagePercentDm,
      marketCostTkPerDay: result.analysis.marketCostTkPerDay,
      belowCount,
      aboveCount,
      nutrients: result.analysis.nutrients.map((n) => ({ nutrient: n.nutrient, achieved: n.achieved, status: n.status })),
    });
    recorded = true;
  }
  return jsonOk({ ...result, weight: gate.weight, suggestions, changes, belowCount, aboveCount, suggestFrom, recorded });
}

/**
 * The "what to change" list for the fix screen. Every tier the solver produced is
 * included, the complete ones first: when no ration meets every requirement the
 * farmer still sees the closest one it could build and the reasons it falls short,
 * instead of a page claiming there is nothing to change.
 */
function rationChanges(
  suggestions: Awaited<ReturnType<typeof generateRationOptions>> | null,
  amounts: readonly { code: string; asFedKgPerDay: number }[],
  nameOf: ReadonlyMap<string, string>,
) {
  if (!suggestions?.ok) return [];
  return [...suggestions.rations.rations]
    .sort((a, b) => Number(b.qualified) - Number(a.qualified))
    .map((r) => ({
      tier: r.tier,
      /** true = this ration meets every requirement and passes the safety gate. */
      qualified: r.qualified,
      /** Why it is not qualified (Bengali); empty when it is. */
      unmetBn: r.unmetBn,
      lines: compareRationAmounts(amounts, r.result.lines)
        .map((l) => ({ ...l, nameBn: nameOf.get(l.code) ?? l.code })),
      /** What this tier costs per day once the changes are made (BDT). */
      costTkPerDay: Math.round(r.result.totals.costTk * 100) / 100,
      belowCount: r.result.nutrients.filter((n) => n.status === 'below_min').length,
      aboveCount: r.result.nutrients.filter((n) => n.status === 'above_max').length,
    }));
}

const quickAnimalSchema = animalSchema.extend({
  /** Nothing is stored for an animal that is not on the farm, so its weight has to come with the request. */
  bodyWeightKg: z.number().finite().positive().max(2000),
});

const quickCheckSchema = z
  .object({
    animal: quickAnimalSchema,
    amounts: z
      .array(
        z
          .object({ code: z.string().min(1).max(96), asFedKgPerDay: z.number().finite().positive().max(500) })
          .strict()
      )
      .min(1)
      .max(80),
    includeSuggestions: z.boolean().optional(),
    suggestFrom: z.enum(['CURRENT', 'LIBRARY']).optional(),
    regionKey: z.string().max(64).optional(),
  })
  .strict();

/**
 * POST /api/mobile/feed/quick-check — the same arithmetic for an animal the farm does not keep:
 * the weight is sent with the request instead of coming from a saved animal, the feeds come from the
 * whole catalogue instead of the farm's own list, and nothing is written to the animal's history.
 */
export async function handleQuickAnalyze(request: Request): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const p = quickCheckSchema.safeParse(await readJson(request));
  if (!p.success) return bad(p.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`));
  const store = createPrismaFeedStore();
  const bodyWeightKg = p.data.animal.bodyWeightKg;
  const current: RationRequestInput = {
    animal: { ...p.data.animal, bodyWeightKg },
    ingredientCodes: p.data.amounts.map((a) => a.code),
    libraryOnly: true,
    ...(p.data.regionKey ? { regionKey: p.data.regionKey } : {}),
  };
  const result = await analyzeFarmRation(store, current, p.data.amounts);
  if (!result.ok) return optionsFailure(result);
  const suggestFrom = p.data.suggestFrom ?? 'LIBRARY';
  let suggestions: Awaited<ReturnType<typeof generateRationOptions>> | null = null;
  if (p.data.includeSuggestions) {
    const alternatives: RationRequestInput =
      suggestFrom === 'CURRENT'
        ? current
        : {
            ...current,
            ingredientCodes: (await store.listIngredientRecords()).map((r) => r.ingredientCode),
          };
    suggestions = await generateRationOptions(store, alternatives);
  }
  const nameOf = new Map<string, string>([
    ...result.analysis.lines.map((l) => [l.code, l.nameBn] as const),
    ...(suggestions?.ok
      ? suggestions.rations.rations.flatMap((r) => r.result.lines.map((l) => [l.code, l.nameBn] as const))
      : []),
  ]);
  const changes = rationChanges(suggestions, p.data.amounts, nameOf);
  const belowCount = result.analysis.nutrients.filter((n) => n.status === 'BELOW_MIN').length;
  const aboveCount = result.analysis.nutrients.filter((n) => n.status === 'ABOVE_MAX').length;
  return jsonOk({ ...result, suggestions, changes, belowCount, aboveCount, suggestFrom, recorded: false, quick: true });
}

/** POST /api/mobile/feed/rations — compute the three rations (nothing is saved). */
export async function handleRations(request: Request): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const p = rationSchema.safeParse(await readJson(request));
  if (!p.success) return bad(p.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`));
  const libErr = await gateFarmLibrary(auth.ctx.customerProfileId, p.data);
  if (libErr) return libErr;
  const gate = await gateWeight(
    createPrismaWeightStore(),
    auth.ctx.customerProfileId,
    p.data.livestockId,
    rationPurpose(p.data.animal.purpose),
    new Date()
  );
  if (!gate.ok) return weightFailure(gate);
  const stock = await farmStockSupply(auth.ctx.customerProfileId, p.data.livestockId);
  const r = await generateRationOptions(
    createPrismaFeedStore(),
    toInput(p.data, projectedWeight(p.data.animal.bodyWeightKg, gate.weight.kg), stock)
  );
  return r.ok ? jsonOk({ ...r, weight: gate.weight }) : optionsFailure(r);
}

// ---------- the farm's own feed list: chosen ONCE, used for every animal ----------

const codeList = z
  .array(z.string().min(1).max(96))
  .max(FARM_FEED_LIST_MAX_CODES + FARM_FEED_LIST_MAX_CUSTOM);
const farmListSchema = z
  .object({
    codes: z.array(z.string().min(1).max(96)).max(FARM_FEED_LIST_MAX_CODES),
    custom: z.array(customIngredientSchema).max(FARM_FEED_LIST_MAX_CUSTOM).optional(),
    prices: z.record(z.string().min(1).max(96), z.number().positive().max(2000)).optional(),
    own: codeList.optional(),
    buy: codeList.optional(),
    preferred: codeList.optional(),
    limited: codeList.optional(),
    unavailable: codeList.optional(),
  })
  .strict();

/**
 * Every ration request may only use feeds from the farm's library (খামারের খাদ্য-ভাণ্ডার). Feeds are added there first, never
 * straight from a ration page. An empty selection means "the whole library". PD products stay allowed (engine suggestion).
 */
type LibraryBody = {
  ingredientCodes?: string[] | undefined;
  customIngredients?: unknown[] | undefined;
  preferredCodes?: string[] | undefined;
  limitedCodes?: string[] | undefined;
  excludedCodes?: string[] | undefined;
  farmerPrices?: Record<string, number> | undefined;
};

/** Checks (and narrows, in place) a request body against the library. Returns an error response, or null when the body is fine. */
async function gateFarmLibrary(customerId: string, d: LibraryBody): Promise<Response | null> {
  const lib = await loadFarmLibrary(customerId);
  if (lib.codes.size === 0) {
    return jsonError(
      'FARM_LIBRARY_EMPTY',
      'আগে খামারের খাদ্য-ভাণ্ডারে খাবার যোগ করুন — রেশন শুধু ভাণ্ডারের খাবার দিয়ে হয়।',
      422
    );
  }
  const chosen = d.ingredientCodes ?? [];
  const unavailable = new Set(lib.list.unavailable);
  const blocked = chosen.filter((c) => unavailable.has(c));
  if (blocked.length) return jsonError('FEED_UNAVAILABLE', 'এই খাবার বর্তমানে অনুপলব্ধ।', 422, { codes: blocked });
  const outside = chosen.filter((c) => !lib.codes.has(c) && !isPdProductCode(c));
  if (outside.length > 0)
    return jsonError(
      'FEED_NOT_IN_LIBRARY',
      'এই খাবার খামারের ভাণ্ডারে নেই — আগে ভাণ্ডারে যোগ করুন।',
      422,
      { codes: outside }
    );
  const inLib = (c: string): boolean => lib.codes.has(c) || isPdProductCode(c);
  d.ingredientCodes = chosen.length > 0 ? chosen : [...lib.codes].filter((c) => !unavailable.has(c));
  const wanted = new Set(d.ingredientCodes);
  const custom = lib.list.custom.filter((c) => wanted.has(c.code));
  if (custom.length > 0) d.customIngredients = custom;
  else delete d.customIngredients;
  d.preferredCodes = [...new Set([...(d.preferredCodes ?? []), ...lib.list.preferred])].filter(inLib);
  d.limitedCodes = [...new Set([...(d.limitedCodes ?? []), ...lib.list.limited])].filter(inLib);
  d.excludedCodes = [...new Set([...(d.excludedCodes ?? []), ...unavailable])];
  d.farmerPrices = { ...lib.list.prices, ...d.farmerPrices };
  return null;
}

/** GET /api/mobile/feed/farm-list — the feeds this farmer keeps on his farm (empty list when none chosen yet). */
export async function handleGetFarmFeedList(request: Request): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  // An old farm with no saved list gets one made once from its store and rations; after that the library is the only source.
  const lib = await loadFarmLibrary(auth.ctx.customerProfileId);
  const row = await getPrisma().setting.findUnique({
    where: { key: farmListKey(auth.ctx.customerProfileId) },
  });
  return jsonOk({ ...lib.list, inferred: false, updatedAt: row?.updatedAt ?? null });
}

/** PUT /api/mobile/feed/farm-list — replace the farm's feed list. Only known catalogue codes and valid custom feeds are kept. */
export async function handleSaveFarmFeedList(request: Request): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const p = farmListSchema.safeParse(await readJson(request));
  if (!p.success) return bad(p.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`));
  const problems = validateCustomIngredients(p.data.custom);
  if (problems.length > 0) return bad(problems);
  const list = normalizeFarmFeedList(p.data, await knownCatalogueCodes());
  const key = farmListKey(auth.ctx.customerProfileId);
  const before = await getPrisma().setting.findUnique({ where: { key } });
  const oldList = normalizeFarmFeedList(
    (before?.valueJson ?? null) as FarmFeedListInput | null,
    await knownCatalogueCodes()
  );
  const row = await getPrisma().setting.upsert({
    where: { key },
    create: { key, valueJson: list as unknown as Prisma.InputJsonValue },
    update: { valueJson: list as unknown as Prisma.InputJsonValue },
  });
  // feeds taken off the list on purpose: rations saved with them are flagged; feeds put back are cleared
  await markFeedsRemoved(
    auth.ctx.customerProfileId,
    [...oldList.codes, ...oldList.custom.map((c) => c.code)].filter((c) =>
      ![...list.codes, ...list.custom.map((v) => v.code)].includes(c) || list.unavailable.includes(c))
  );
  await unmarkFeedsRemoved(auth.ctx.customerProfileId,
    [...list.codes, ...list.custom.map((c) => c.code)].filter((c) => !list.unavailable.includes(c)));
  return jsonOk({ ...list, updatedAt: row.updatedAt });
}

const addFarmListSchema = z
  .object({ codes: z.array(z.string().min(1).max(96)).min(1).max(FARM_FEED_LIST_MAX_CODES) })
  .strict();

/** POST /api/mobile/feed/farm-list/add — add feeds to the list (what a "no ration" page asks for); the rest of the list is kept as it is. */
export async function handleAddToFarmFeedList(request: Request): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const p = addFarmListSchema.safeParse(await readJson(request));
  if (!p.success) return bad(p.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`));
  const known = await knownCatalogueCodes();
  const key = farmListKey(auth.ctx.customerProfileId);
  const prisma = getPrisma();
  const row = await prisma.setting.findUnique({ where: { key } });
  const next = addToFarmFeedList(
    normalizeFarmFeedList((row?.valueJson ?? null) as FarmFeedListInput | null, known),
    p.data.codes,
    known
  );
  const saved = await prisma.setting.upsert({
    where: { key },
    create: { key, valueJson: next as unknown as Prisma.InputJsonValue },
    update: { valueJson: next as unknown as Prisma.InputJsonValue },
  });
  await unmarkFeedsRemoved(auth.ctx.customerProfileId, p.data.codes.filter((c) => !next.unavailable.includes(c)));
  return jsonOk({ ...next, updatedAt: saved.updatedAt });
}

const preWeaningSchema = z
  .object({
    animalId: z.string().min(1, 'প্রাণী বাছাই করুন'),
    ageDays: z.number().min(0).max(180),
    ingredientCodes: z.array(z.string().min(1).max(96)).max(40).optional(),
    customIngredients: z.array(customIngredientSchema).max(10).optional(),
    supply: z.record(z.string().min(1).max(96), supplySchema).optional(),
    farmerPrices: z.record(z.string(), z.number().positive()).optional(),
    preferredCodes: z.array(z.string().min(1).max(96)).max(40).optional(),
    limitedCodes: z.array(z.string().min(1).max(96)).max(40).optional(),
    excludedCodes: z.array(z.string().min(1).max(96)).max(40).optional(),
    milkPriceTkPerLiter: z.number().min(0).max(500).optional(),
    regionKey: z.string().max(64).optional(),
  })
  .strict();

/** POST /api/mobile/feed/pre-weaning — newborn..3-month calf schedule (+ starter mix when ingredients are given). */
export async function handlePreWeaning(request: Request): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const p = preWeaningSchema.safeParse(await readJson(request));
  if (!p.success) return bad(p.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`));
  const d = p.data;
  if ((d.ingredientCodes?.length ?? 0) > 0 || (d.customIngredients?.length ?? 0) > 0) {
    d.ingredientCodes = [...new Set([...(d.ingredientCodes ?? []), ...(d.customIngredients ?? []).map((c) => c.code)])];
    const libErr = await gateFarmLibrary(auth.ctx.customerProfileId, d);
    if (libErr) return libErr;
  }
  const gate = await gateWeight(
    createPrismaWeightStore(),
    auth.ctx.customerProfileId,
    d.animalId,
    'FEED',
    new Date()
  );
  if (!gate.ok) return weightFailure(gate);
  const input: PreWeaningRequestInput = {
    libraryOnly: true,
    ageDays: d.ageDays,
    bodyWeightKg: gate.weight.kg,
    ...(d.ingredientCodes ? { ingredientCodes: d.ingredientCodes } : {}),
    ...(d.customIngredients ? { customIngredients: d.customIngredients } : {}),
    ...(d.supply ? { supply: d.supply } : {}),
    ...(d.farmerPrices ? { farmerPrices: d.farmerPrices } : {}),
    ...(d.preferredCodes ? { preferredCodes: d.preferredCodes } : {}),
    ...(d.limitedCodes ? { limitedCodes: d.limitedCodes } : {}),
    ...(d.excludedCodes ? { excludedCodes: d.excludedCodes } : {}),
    ...(d.milkPriceTkPerLiter !== undefined ? { milkPriceTkPerLiter: d.milkPriceTkPerLiter } : {}),
    ...(d.regionKey !== undefined ? { regionKey: d.regionKey } : {}),
  };
  const r = await generatePreWeaningPlan(createPrismaFeedStore(), input);
  if (r.ok) return jsonOk(r);
  switch (r.reason) {
    case 'NO_ACTIVE_REQUIREMENT_SET':
      return jsonError(
        'NO_ACTIVE_REQUIREMENT_SET',
        'রেশন হিসাব এখনও চালু হয়নি। অনুগ্রহ করে পরে চেষ্টা করুন।',
        503
      );
    case 'INVALID_ACTIVE_REQUIREMENT_SET':
      return jsonError('REQUIREMENT_SET_INVALID', 'রেশন হিসাব সাময়িকভাবে অনুপলব্ধ।', 503);
    default:
      return jsonError('INVALID_INPUT', 'তথ্য সঠিক নয়', 422, { problems: r.problems });
  }
}

/** Qurbani plans carry what is needed to give the same plan to another animal later (re-validated on use, never trusted). */
const qurbaniPlanMetaSchema = z
  .object({
    packageKey: z.enum(['HIGH', 'MEDIUM', 'LOW']),
    request: z.record(z.string(), z.unknown()),
  })
  .strict();
const emergencySchema = z
  .object({ reason: z.enum(EMERGENCY_REASON_CODES), noteBn: z.string().trim().max(200).optional() })
  .strict();
const planSchema = rationSchema
  .extend({
    tier: z.enum(['ECONOMY', 'BALANCED', 'HIGH']),
    qurbani: qurbaniPlanMetaSchema.optional(),
    emergency: emergencySchema.optional(),
  })
  .strict();

/** POST /api/mobile/feed/plan — recompute on the server (client numbers are never trusted) and save the chosen tier. */
export async function handleSavePlan(request: Request): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const p = planSchema.safeParse(await readJson(request));
  if (!p.success) return bad(p.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`));
  const libErr = await gateFarmLibrary(auth.ctx.customerProfileId, p.data);
  if (libErr) return libErr;
  const gate = await gateWeight(
    createPrismaWeightStore(),
    auth.ctx.customerProfileId,
    p.data.livestockId,
    rationPurpose(p.data.animal.purpose),
    new Date()
  );
  if (!gate.ok) return weightFailure(gate);
  const input = toInput(
    p.data,
    projectedWeight(p.data.animal.bodyWeightKg, gate.weight.kg),
    await farmStockSupply(auth.ctx.customerProfileId, p.data.livestockId)
  );
  const options = await generateRationOptions(createPrismaFeedStore(), input);
  if (!options.ok) return optionsFailure(options);
  const sel = selectRation(options, input, p.data.tier);
  if (!sel.ok)
    return jsonError(
      sel.reason,
      sel.reason === 'RATION_UNSAFE'
        ? `এই রেশন চালু করা যাবে না: ${sel.detail ?? ''}`
        : 'এই রেশনটি নির্বাচন করা যায় না — অন্য একটি বেছে নিন।',
      422
    );
  const q = p.data.qurbani;
  return respond(
    await saveActivePlan(
      auth.ctx.customerProfileId,
      p.data.livestockId,
      sel.plan,
      q
        ? {
            kind: 'QURBANI',
            packageKey: q.packageKey,
            source: 'FARMER',
            createdByUserId: auth.ctx.userId,
            meta: q.request,
          }
        : undefined,
      p.data.emergency ? { emergency: p.data.emergency } : undefined
    )
  );
}

/** POST /api/mobile/feed/draft — keep a worked-out ration as a draft beside the active one. It can be made active later (the lock rules apply then). */
export async function handleSaveDraft(request: Request): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const p = planSchema.safeParse(await readJson(request));
  if (!p.success) return bad(p.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`));
  const libErr = await gateFarmLibrary(auth.ctx.customerProfileId, p.data);
  if (libErr) return libErr;
  const gate = await gateWeight(
    createPrismaWeightStore(),
    auth.ctx.customerProfileId,
    p.data.livestockId,
    rationPurpose(p.data.animal.purpose),
    new Date()
  );
  if (!gate.ok) return weightFailure(gate);
  const input = toInput(
    p.data,
    projectedWeight(p.data.animal.bodyWeightKg, gate.weight.kg),
    await farmStockSupply(auth.ctx.customerProfileId, p.data.livestockId)
  );
  const options = await generateRationOptions(createPrismaFeedStore(), input);
  if (!options.ok) return optionsFailure(options);
  const sel = selectRation(options, input, p.data.tier);
  if (!sel.ok) return jsonError(sel.reason, 'এই রেশনটি রাখা যায় না — অন্য একটি বেছে নিন।', 422);
  const { emergency: _e, ...body } = p.data;
  const lines = (
    (sel.plan.ration as { lines?: { code: string; nameBn: string; asFedKg: number }[] }).lines ?? []
  ).map((l) => ({ code: l.code, nameBn: l.nameBn, asFedKg: l.asFedKg }));
  return respond(
    await saveRationDraft(auth.ctx.customerProfileId, p.data.livestockId, {
      tier: p.data.tier,
      body,
      lines,
      costBdtPerDay: sel.plan.costBdtPerDay,
    })
  );
}

/** DELETE /api/mobile/feed/plan/:id/draft (id = animal id) */
export async function handleDeleteDraft(request: Request, ctx: Ctx): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  return respond(await clearRationDraft(auth.ctx.customerProfileId, (await ctx.params).id));
}

/** GET /api/mobile/feed/plan/:id (id = livestock id) */
export async function handleGetPlan(request: Request, ctx: Ctx): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const animalId = (await ctx.params).id;
  const activePlan = await getActivePlan(auth.ctx.customerProfileId, animalId);
  // Rations saved under older rules keep their old numbers; the app is told when one should be worked out again (never done automatically).
  const animal = activePlan ? await getPrisma().animal.findFirst({
    where: { id: animalId, ownerId: auth.ctx.customerProfileId, deletedAt: null },
    select: { status: true, stageSince: true },
  }) : null;
  const stageChanged = !!(activePlan && animal?.stageSince &&
    animal.stageSince.toISOString().slice(0, 10) > activePlan.validFrom.slice(0, 10));
  const inputsChanged = !!activePlan && (await changedAnimalInputs(auth.ctx.customerProfileId, [animalId], new Date(activePlan.validFrom))).size > 0;
  const savedReview = activePlan ? reviewSavedRation(activePlan.ration, activePlan.requirement) : null;
  const inactive = !!activePlan && (!animal || animal.status !== 'ACTIVE');
  const base = savedReview && inactive ? {
    ...savedReview, stale: true, severity: 'HARD' as const,
    reasonsBn: ['প্রাণী সক্রিয় নেই।', ...savedReview.reasonsBn],
  } : savedReview && (stageChanged || inputsChanged) ? {
    ...savedReview, stale: true, severity: 'HARD' as const,
    reasonsBn: ['প্রাণীর শ্রেণি, ওজন, দুধ বা প্রজনন তথ্য বদলেছে। রেশন পুনরায় যাচাই করুন।', ...savedReview.reasonsBn],
  } : savedReview;
  // A feed that is no longer in the farm's library may still be in this saved ration: the ration is suspended until it is worked out again.
  const library = activePlan ? await loadFarmLibrary(auth.ctx.customerProfileId) : null;
  const lines = library
    ? linesOutsideLibrary(
        (activePlan?.ration as { lines?: { code?: string; nameBn?: string }[] } | null)?.lines ??
          [],
        library
      )
    : [];
  const review = base
    ? lines.length > 0
      ? {
          ...base,
          stale: true,
          severity: 'HARD' as const,
          suspended: true,
          reasonsBn: [
            `রেশন স্থগিত — ভাণ্ডার থেকে বাদ দেওয়া খাবার এই রেশনে আছে: ${lines.map((l) => l.nameBn ?? l.code).join(', ')}। নতুন করে হিসাব করুন`,
            ...base.reasonsBn,
          ],
          removedCodes: lines.map((l) => l.code as string),
        }
      : { ...base, suspended: inactive, removedCodes: [] as string[] }
    : null;
  return jsonOk({
    plan: activePlan,
    changeover: activePlan ? rationNeedsChangeover(activePlan.ration) : false,
    review,
    lock: await getRationLock(auth.ctx.customerProfileId, animalId),
    lockReasons: EMERGENCY_REASONS,
  });
}

/** GET /api/mobile/feed/plan/:id/nutrition (id = animal id) — the animal's ACTIVE ration against the nutrient standard ("খাদ্য ও পুষ্টি"). */
export async function handleGetPlanNutrition(request: Request, ctx: Ctx): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const plan = await getActivePlan(auth.ctx.customerProfileId, (await ctx.params).id);
  if (!plan) return jsonOk({ plan: null, nutrition: null, reason: 'NO_PLAN' });
  const ration = (plan.ration ?? {}) as { nutrients?: NutrientReport[] };
  const animal =
    (
      (plan.input ?? {}) as {
        animal?: {
          purpose?: string;
          bodyWeightKg?: number;
          milkKgPerDay?: number;
          milkFatPercent?: number;
          gestationDay?: number;
          ageMonths?: number;
          breedGroup?: string;
        };
      }
    ).animal ?? {};
  const summary = {
    tier: plan.selectedTier,
    kind: plan.kind,
    packageKey: plan.packageKey,
    versionNo: plan.versionNo,
    purpose: animal.purpose ?? null,
    bodyWeightKg: animal.bodyWeightKg ?? null,
    milkKgPerDay: animal.milkKgPerDay ?? null,
    milkFatPercent: animal.milkFatPercent ?? null,
    gestationDay: animal.gestationDay ?? null,
    ageMonths: animal.ageMonths ?? null,
    breedGroup: animal.breedGroup ?? null,
    validFrom: plan.validFrom,
  };
  if (!Array.isArray(ration.nutrients) || ration.nutrients.length === 0 || !animal.purpose) {
    return jsonOk({ plan: summary, nutrition: null, reason: 'NO_NUTRIENT_DATA' });
  }
  const standards = await getNutrientStandards();
  if (standards.status !== 'CONFIRMED')
    return jsonOk({ plan: summary, nutrition: null, reason: 'STANDARDS_NOT_CONFIRMED' });
  const nutrition = compareWithStandards(
    ration.nutrients,
    animal.purpose as Parameters<typeof compareWithStandards>[1],
    standards
  );
  return jsonOk({ plan: summary, nutrition, reason: nutrition ? null : 'NO_STANDARD_FOR_PURPOSE' });
}

const proposeSchema = z
  .object({
    ingredientCode: z.string().min(1).max(96),
    regionKey: z.string().max(64).optional(),
    price: z.number(),
    note: z.string().max(300).optional(),
  })
  .strict();

/** POST /api/mobile/feed/price-proposals */
export async function handlePropose(request: Request): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const p = proposeSchema.safeParse(await readJson(request));
  if (!p.success) return bad();
  return respond(
    await proposePrice(
      auth.ctx.userId,
      'FARMER',
      p.data.ingredientCode,
      p.data.regionKey ?? '',
      p.data.price,
      p.data.note
    )
  );
}

/** GET /api/mobile/feed/price-proposals (mine) */
export async function handleMyProposals(request: Request): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  return jsonOk({ items: await listMyPriceRequests(auth.ctx.userId) });
}

// ---------- admin ----------

/** GET /api/admin/feed-engine/requirement-sets (also returns the draft template for "new set") */
export async function handleListSets(request: Request): Promise<Response> {
  const a = await requireAdminApiActor(request);
  if (!a.ok) return a.response;
  return jsonOk({ items: await listRequirementSets(), template: DRAFT_COEFFICIENTS });
}

const coefSchema = z.record(z.string(), z.unknown());
const createSetSchema = z
  .object({ coefficients: coefSchema, sourceNote: z.string().max(500).optional() })
  .strict();

/** POST /api/admin/feed-engine/requirement-sets */
export async function handleCreateSet(request: Request): Promise<Response> {
  const a = await requireAdminApiActor(request);
  if (!a.ok) return a.response;
  const p = createSetSchema.safeParse(await readJson(request));
  if (!p.success) return bad();
  return respond(
    await createRequirementSet(
      a.actor.id,
      p.data.coefficients as unknown as RequirementCoefficients,
      p.data.sourceNote
    )
  );
}

/** GET /api/admin/feed-engine/requirement-sets/:id */
export async function handleGetSet(request: Request, ctx: Ctx): Promise<Response> {
  const a = await requireAdminApiActor(request);
  if (!a.ok) return a.response;
  return respond(await getRequirementSet((await ctx.params).id));
}

const patchSetSchema = z.union([
  z
    .object({
      action: z.literal('move'),
      to: z.enum(['DRAFT', 'IN_REVIEW', 'ACTIVE', 'SUPERSEDED', 'WITHDRAWN']),
    })
    .strict(),
  z
    .object({
      action: z.literal('update'),
      coefficients: coefSchema,
      sourceNote: z.string().max(500).optional(),
    })
    .strict(),
]);

/** PATCH /api/admin/feed-engine/requirement-sets/:id */
export async function handlePatchSet(request: Request, ctx: Ctx): Promise<Response> {
  const a = await requireAdminApiActor(request);
  if (!a.ok) return a.response;
  const p = patchSetSchema.safeParse(await readJson(request));
  if (!p.success) return bad();
  const id = (await ctx.params).id;
  if (p.data.action === 'move') return respond(await moveRequirementSet(id, p.data.to, a.actor.id));
  return respond(
    await updateDraftSet(
      id,
      p.data.coefficients as unknown as RequirementCoefficients,
      p.data.sourceNote
    )
  );
}

/** GET /api/admin/feed-engine/prices?regionKey= */
export async function handleListPrices(request: Request): Promise<Response> {
  const a = await requireAdminApiActor(request);
  if (!a.ok) return a.response;
  const rk = new URL(request.url).searchParams.get('regionKey');
  const items = await listMainPriceRows(rk ?? undefined);
  // The three "প্রাণী ডাক্তার" products are not catalogue ingredients; list them with their current admin price (or the default).
  const pdCfg = await getPdProductConfig();
  const pdProducts = PD_PRODUCT_CODES.map((code) => {
    const p = resolvePdProduct(code, pdCfg);
    const row = items.find((i) => i.ingredientCode === code && i.regionKey === (rk ?? ''));
    return {
      code,
      nameBn: p.nameBn,
      nameEn: p.nameEn,
      kind: p.kind,
      status: p.status,
      defaultPriceTkPerKg: p.defaultPriceTkPerKg,
      priceBdtPerKg: row?.priceBdtPerKg ?? null,
      confirmedAt: row?.confirmedAt ?? null,
    };
  });
  return jsonOk({ items, pdProducts });
}

const setPriceSchema = z
  .object({
    ingredientCode: z.string().min(1).max(96),
    regionKey: z.string().max(64).optional(),
    price: z.number(),
  })
  .strict();

/** PUT /api/admin/feed-engine/prices */
export async function handleSetPrice(request: Request): Promise<Response> {
  const a = await requireAdminApiActor(request);
  if (!a.ok) return a.response;
  const p = setPriceSchema.safeParse(await readJson(request));
  if (!p.success) return bad();
  return respond(
    await setMainPrice(a.actor.id, p.data.ingredientCode, p.data.regionKey ?? '', p.data.price)
  );
}

/** GET /api/admin/feed-engine/price-requests?status= */
export async function handleListRequests(request: Request): Promise<Response> {
  const a = await requireAdminApiActor(request);
  if (!a.ok) return a.response;
  const s = new URL(request.url).searchParams.get('status');
  const status = s === 'APPROVED' || s === 'REJECTED' ? s : 'PENDING';
  return jsonOk({ items: await listPriceRequests(status) });
}

const decideSchema = z
  .object({ approve: z.boolean(), note: z.string().max(300).optional() })
  .strict();

/** PATCH /api/admin/feed-engine/price-requests/:id */
export async function handleDecideRequest(request: Request, ctx: Ctx): Promise<Response> {
  const a = await requireAdminApiActor(request);
  if (!a.ok) return a.response;
  const p = decideSchema.safeParse(await readJson(request));
  if (!p.success) return bad();
  return respond(
    await decidePriceRequest(a.actor.id, (await ctx.params).id, p.data.approve, p.data.note)
  );
}

/** GET /api/admin/feed-engine/price-audit?ingredientCode= */
export async function handlePriceAudit(request: Request): Promise<Response> {
  const a = await requireAdminApiActor(request);
  if (!a.ok) return a.response;
  const code = new URL(request.url).searchParams.get('ingredientCode');
  return jsonOk({ items: await listPriceAudit(code ?? undefined) });
}

// ---------- Qurbani project ----------

const rangeSchema = z.object({ min: z.number(), max: z.number() }).strict();
const growthBreedEnum = z.string().regex(/^[A-Z0-9_]{1,40}$/);
const growthBandSchema = z
  .object({
    fromKg: z.number(),
    toKg: z.number(),
    adg: z.object({ HIGH: rangeSchema, MEDIUM: rangeSchema, LOW: rangeSchema }).strict(),
  })
  .strict();
const growthBreedConfigSchema = z
  .object({
    nameBn: z.string().min(1).max(80),
    matureWeightKg: z.number(),
    peakAdgKgPerDay: z.number(),
    evidence: z.enum(['ESTIMATE', 'LITERATURE', 'FIELD_VERIFIED']),
    note: z.string().max(400).optional(),
    bands: z.array(growthBandSchema).min(2).max(24),
  })
  .strict();
const growthConfigSchema = z
  .object({
    adaptationDays: z.number().int(),
    adaptationFactor: z.number(),
    breeds: z.record(growthBreedEnum, growthBreedConfigSchema),
  })
  .strict();
const packageConfigSchema = z
  .object({
    nameBn: z.string().min(1).max(60),
    descriptionBn: z.string().max(300),
    adgKgPerDay: rangeSchema,
    medicineMonthlyTk: rangeSchema,
    tier: z.enum(['ECONOMY', 'BALANCED', 'HIGH']),
    mandatory: z
      .array(
        z
          .object({
            code: z.string().min(1).max(96),
            minPercentDm: z.number(),
            klass: z.enum(['COMPOUND_FEED']).optional(),
            labelBn: z.string().max(120).optional(),
          })
          .strict()
      )
      .max(12),
    requireDryRoughage: z.boolean().optional(),
  })
  .strict();
const qurbaniConfigPatchSchema = z
  .object({
    enabled: z.boolean().optional(),
    nameBn: z.string().min(1).max(60).optional(),
    eidDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .nullable()
      .optional(),
    closeBeforeDays: z.number().int().min(0).max(60).optional(),
    meatYieldPercent: rangeSchema.optional(),
    meatPriceTkPerKg: rangeSchema.optional(),
    weightErrorPercent: z.number().min(0).max(30).optional(),
    tapeDivisor: z.number().min(5000).max(20000).optional(),
    packages: z
      .object({
        HIGH: packageConfigSchema.optional(),
        MEDIUM: packageConfigSchema.optional(),
        LOW: packageConfigSchema.optional(),
      })
      .strict()
      .optional(),
    growth: growthConfigSchema.optional(),
  })
  .strict();

/** GET /api/mobile/feed/qurbani/config — project name, dates and package labels. */
export async function handleQurbaniConfig(request: Request): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  return jsonOk(describeCampaign(await getQurbaniConfig(), new Date()));
}

const qurbaniPackagesSchema = z
  .object({
    animalId: z.string().min(1, 'প্রাণী বাছাই করুন'),
    breedGroup: z.enum(['CROSSBRED', 'EXOTIC']).default('CROSSBRED'),
    growthBreed: growthBreedEnum.optional(),
    /** Animal-catalogue breed code the farmer picked; the server maps it to a growth group (admin-managed). */
    breedCode: z.string().trim().min(1).max(40).optional(),
    ageMonths: z.number().min(0).max(300).optional(),
    supply: z.record(z.string().min(1).max(96), supplySchema).optional(),
    preferredCodes: z.array(z.string().min(1).max(96)).max(40).optional(),
    limitedCodes: z.array(z.string().min(1).max(96)).max(40).optional(),
    excludedCodes: z.array(z.string().min(1).max(96)).max(40).optional(),
    ingredientCodes: z.array(z.string().min(1).max(96)).max(40).default([]),
    packageKey: z.enum(['HIGH', 'MEDIUM', 'LOW']).optional(),
    choices: z
      .record(
        z.string().min(1).max(96),
        z
          .object({
            own: z.boolean().optional(),
            buy: z.boolean().optional(),
            prefer: z.boolean().optional(),
            limit: z.boolean().optional(),
          })
          .strict()
      )
      .optional(),
    customIngredients: z.array(customIngredientSchema).max(10).optional(),
    farmerPrices: z.record(z.string(), z.number().positive()).optional(),
    regionKey: z.string().max(64).optional(),
  })
  .strict();

/** POST /api/mobile/feed/qurbani/overview — the three packages before any feed is chosen. */
export async function handleQurbaniOverview(request: Request): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const p = z
    .object({
      animalId: z.string().min(1, 'প্রাণী বাছাই করুন'),
      growthBreed: growthBreedEnum.optional(),
      breedCode: z.string().trim().min(1).max(40).optional(),
    })
    .strict()
    .safeParse(await readJson(request));
  if (!p.success) return bad(p.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`));
  const gate = await gateWeight(
    createPrismaWeightStore(),
    auth.ctx.customerProfileId,
    p.data.animalId,
    'FATTENING',
    new Date()
  );
  if (!gate.ok) return weightFailure(gate);
  const gb =
    p.data.growthBreed ?? resolveGrowthBreed((await getQurbaniConfig()).growth, p.data.breedCode);
  const r = await describeQurbaniPackages(
    createPrismaFeedStore(),
    { getConfig: getQurbaniConfig },
    { weightKg: gate.weight.kg, ...(gb ? { growthBreed: gb } : {}) }
  );
  if (r.ok) return jsonOk({ ...r, weight: gate.weight });
  if (r.reason === 'CAMPAIGN_CLOSED')
    return jsonError('CAMPAIGN_CLOSED', `${r.nameBn} প্রকল্প এখন চালু নেই।`, 409, {
      window: r.window,
    });
  return jsonError('INVALID_INPUT', 'তথ্য সঠিক নয়', 422);
}

/** POST /api/mobile/feed/qurbani/packages — the three packages (high / medium / low) for one animal. */
export async function handleQurbaniPackages(request: Request): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const p = qurbaniPackagesSchema.safeParse(await readJson(request));
  if (!p.success) return bad(p.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`));
  const libErr = await gateFarmLibrary(auth.ctx.customerProfileId, p.data);
  if (libErr) return libErr;
  const d = p.data;
  const gate = await gateWeight(
    createPrismaWeightStore(),
    auth.ctx.customerProfileId,
    d.animalId,
    'FATTENING',
    new Date()
  );
  if (!gate.ok) return weightFailure(gate);
  const growthBreedFinal =
    d.growthBreed ?? resolveGrowthBreed((await getQurbaniConfig()).growth, d.breedCode);
  const stockSupply = await farmStockSupply(auth.ctx.customerProfileId, d.animalId);
  const supplyMerged = { ...stockSupply, ...(d.supply ?? {}) };
  const r = await generateQurbaniPackages(
    createPrismaFeedStore(),
    { getConfig: getQurbaniConfig },
    {
      weightKg: gate.weight.kg,
      breedGroup: d.breedGroup,
      ...(growthBreedFinal ? { growthBreed: growthBreedFinal } : {}),
      ingredientCodes: d.ingredientCodes,
      ...(d.packageKey ? { packageKey: d.packageKey } : {}),
      ...(d.choices ? { choices: d.choices } : {}),
      ...(d.ageMonths !== undefined ? { ageMonths: d.ageMonths } : {}),
      ...(d.customIngredients ? { customIngredients: d.customIngredients } : {}),
      ...(Object.keys(supplyMerged).length > 0 ? { supply: supplyMerged } : {}),
      ...(d.farmerPrices ? { farmerPrices: d.farmerPrices } : {}),
      ...(d.preferredCodes ? { preferredCodes: d.preferredCodes } : {}),
      ...(d.limitedCodes ? { limitedCodes: d.limitedCodes } : {}),
      ...(d.excludedCodes ? { excludedCodes: d.excludedCodes } : {}),
      ...(d.regionKey !== undefined ? { regionKey: d.regionKey } : {}),
    }
  );
  if (r.ok) return jsonOk({ ...r, weight: gate.weight });
  switch (r.reason) {
    case 'CAMPAIGN_CLOSED':
      return jsonError('CAMPAIGN_CLOSED', `${r.nameBn} প্রকল্প এখন চালু নেই।`, 409, {
        window: r.window,
      });
    case 'NO_INGREDIENTS_SELECTED':
      return jsonError('NO_INGREDIENTS_SELECTED', 'অন্তত একটি খাদ্য উপাদান বাছাই করুন।', 422);
    case 'STRAW_REQUIRED':
      return jsonError(
        'STRAW_REQUIRED',
        'নিম্ন প্যাকেজের জন্য অন্তত একটি খড় (শুকনো আঁশ) বাছাই করতে হবে।',
        422
      );
    case 'NO_ACTIVE_REQUIREMENT_SET':
      return jsonError(
        'NO_ACTIVE_REQUIREMENT_SET',
        'রেশন হিসাব এখনও চালু হয়নি। অনুগ্রহ করে পরে চেষ্টা করুন।',
        503
      );
    case 'INVALID_ACTIVE_REQUIREMENT_SET':
      return jsonError('REQUIREMENT_SET_INVALID', 'রেশন হিসাব সাময়িকভাবে অনুপলব্ধ।', 503);
    default:
      return jsonError('INVALID_INPUT', 'তথ্য সঠিক নয়', 422, { problems: r.problems });
  }
}

/** Engine breed group for a growth-table breed (the engine only knows two groups). */
const engineGroupOfGrowthBreed = (code: string): 'CROSSBRED' | 'EXOTIC' =>
  code === 'HOLSTEIN_CROSS' || code === 'JERSEY_CROSS' ? 'EXOTIC' : 'CROSSBRED';

/**
 * GET /api/mobile/feed/qurbani/animals — the farmer's cattle with the state of each one's Qurbani plan
 * (weight still valid, plan chosen) so one screen can show all of them, however many there are.
 */
export async function handleQurbaniAnimals(request: Request): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const cid = auth.ctx.customerProfileId;
  const animals = await listQurbaniAnimals(cid);
  const plans = await listActiveQurbaniPlans(
    cid,
    animals.map((a) => a.id)
  );
  const store = createPrismaWeightStore();
  const now = new Date();
  const rows = [];
  for (const a of animals) {
    const g = await gateWeight(store, cid, a.id, 'FATTENING', now);
    const weight = g.ok
      ? {
          status: 'OK',
          kg: g.weight.kg,
          ageDays: g.weight.ageDays,
          daysLeft: g.weight.daysLeft,
          validDays: g.weight.validDays,
        }
      : g.code === 'WEIGHT_STALE'
        ? {
            status: 'STALE',
            kg: (g.extra as { lastKg?: number | null } | undefined)?.lastKg ?? null,
            ageDays: (g.extra as { ageDays?: number | null } | undefined)?.ageDays ?? null,
            daysLeft: 0,
            validDays: (g.extra as { validDays?: number } | undefined)?.validDays ?? null,
          }
        : {
            status: 'MISSING',
            kg: null,
            ageDays: null,
            daysLeft: 0,
            validDays: (g.extra as { validDays?: number } | undefined)?.validDays ?? null,
          };
    const plan = plans.get(a.id) ?? null;
    rows.push({
      id: a.id,
      name: a.name,
      breedBn: a.breedBn,
      breedCode: a.breedCode,
      ageMonths: a.ageMonths,
      photoUrl: a.photoUrl,
      tagNumber: a.tagNumber,
      weight,
      plan: plan
        ? {
            id: plan.id,
            packageKey: plan.packageKey,
            versionNo: plan.versionNo,
            source: plan.source,
            costBdtPerDay: plan.costBdtPerDay,
            validFrom: plan.validFrom,
            tier: plan.selectedTier,
          }
        : null,
    });
  }
  return jsonOk({ animals: rows });
}

const applyPlanSchema = z
  .object({
    fromAnimalId: z.string().min(1),
    toAnimalIds: z.array(z.string().min(1)).min(1).max(60),
  })
  .strict();

/**
 * POST /api/mobile/feed/qurbani/plans/apply — gives the plan of one animal (same package and feed choices) to other animals.
 * Percentages are the same idea but quantities are rebuilt from each animal's own weight and breed; an animal whose weight
 * is missing or too old is skipped with a reason instead of getting a wrong plan.
 */
export async function handleQurbaniApplyPlan(request: Request): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const p = applyPlanSchema.safeParse(await readJson(request));
  if (!p.success) return bad(p.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`));
  const cid = auth.ctx.customerProfileId;
  const src = await getActiveQurbaniPlanMeta(cid, p.data.fromAnimalId);
  if (
    !src ||
    !src.meta ||
    (src.packageKey !== 'HIGH' && src.packageKey !== 'MEDIUM' && src.packageKey !== 'LOW')
  ) {
    return jsonError('NO_SOURCE_PLAN', 'এই গরুর কোনো কোরবানি প্ল্যান সংরক্ষিত নেই।', 404);
  }
  // The stored request also carries the source animal and package; they are replaced per target below.
  const {
    animalId: _srcAnimal,
    packageKey: _srcPackage,
    appliedFromAnimalId: _from,
    ...replay
  } = src.meta as Record<string, unknown>;
  const base = qurbaniPackagesSchema
    .omit({ animalId: true, packageKey: true })
    .partial()
    .safeParse(replay);
  if (!base.success)
    return jsonError(
      'SOURCE_PLAN_UNUSABLE',
      'এই প্ল্যান অন্য গরুতে দেওয়া যাচ্ছে না, নতুন করে প্ল্যান বানান।',
      422
    );
  const d = base.data;
  const applyLibErr = await gateFarmLibrary(cid, d);
  if (applyLibErr) return applyLibErr;
  const packageKey = src.packageKey;
  const cfg = await getQurbaniConfig();
  const animals = new Map((await listQurbaniAnimals(cid)).map((a) => [a.id, a]));
  const feed = createPrismaFeedStore();
  const weights = createPrismaWeightStore();
  const results: { animalId: string; ok: boolean; code?: string; messageBn?: string }[] = [];

  for (const toId of [...new Set(p.data.toAnimalIds)].filter((id) => id !== p.data.fromAnimalId)) {
    const target = animals.get(toId);
    if (!target) {
      results.push({
        animalId: toId,
        ok: false,
        code: 'NOT_FOUND',
        messageBn: 'প্রাণী পাওয়া যায়নি।',
      });
      continue;
    }
    const gate = await gateWeight(weights, cid, toId, 'FATTENING', new Date());
    if (!gate.ok) {
      results.push({ animalId: toId, ok: false, code: gate.code, messageBn: gate.messageBn });
      continue;
    }
    const growthBreed = resolveGrowthBreed(cfg.growth, target.breedCode ?? d.breedCode);
    const breedGroup = growthBreed
      ? engineGroupOfGrowthBreed(growthBreed)
      : (d.breedGroup ?? 'CROSSBRED');
    const ageMonths = target.ageMonths ?? d.ageMonths;
    const gen = await generateQurbaniPackages(
      feed,
      { getConfig: getQurbaniConfig },
      {
        weightKg: gate.weight.kg,
        breedGroup,
        ...(growthBreed ? { growthBreed } : {}),
        ingredientCodes: d.ingredientCodes ?? [],
        packageKey,
        ...(d.choices ? { choices: d.choices } : {}),
        ...(ageMonths !== undefined && ageMonths !== null ? { ageMonths } : {}),
        ...(d.customIngredients ? { customIngredients: d.customIngredients } : {}),
        ...(d.supply ? { supply: d.supply } : {}),
        ...(d.farmerPrices ? { farmerPrices: d.farmerPrices } : {}),
        ...(d.preferredCodes ? { preferredCodes: d.preferredCodes } : {}),
        ...(d.excludedCodes ? { excludedCodes: d.excludedCodes } : {}),
        ...(d.regionKey !== undefined ? { regionKey: d.regionKey } : {}),
      }
    );
    const pk = gen.ok ? gen.packages.find((x) => x.key === packageKey) : undefined;
    if (!gen.ok || !pk || !pk.ration) {
      results.push({
        animalId: toId,
        ok: false,
        code: gen.ok ? 'RATION_NOT_VALID' : gen.reason,
        messageBn: 'এই গরুর জন্য রেশন তৈরি করা যায়নি।',
      });
      continue;
    }
    // Same construction as the farmer's own save: the ration is rebuilt on the server from the package numbers.
    const {
      supply: mappedSupply,
      preferred: mappedPreferred,
      limited: mappedLimited,
    } = choicesToSupply(d.choices);
    const supplyAll = { ...mappedSupply, ...(d.supply ?? {}) };
    const preferredAll = [...new Set([...mappedPreferred, ...(d.preferredCodes ?? [])])];
    const codes = [...new Set([...(d.ingredientCodes ?? []), ...pk.mandatory.map((m) => m.code)])];
    const input: RationRequestInput = {
      animal: {
        purpose: 'FATTENING',
        breedGroup,
        bodyWeightKg: projectedWeight(pk.projection.averageWeightKg, gate.weight.kg),
        ...(ageMonths !== undefined && ageMonths !== null ? { ageMonths } : {}),
        targetAdgKg: pk.projection.midAdgKgPerDay,
      },
      ingredientCodes: codes,
      libraryOnly: true,
      ...(d.customIngredients ? { customIngredients: d.customIngredients } : {}),
      ...(d.farmerPrices ? { farmerPrices: d.farmerPrices } : {}),
      ...(Object.keys(supplyAll).length > 0 ? { supply: supplyAll } : {}),
      ...(preferredAll.length > 0 ? { preferredCodes: preferredAll } : {}),
      ...(mappedLimited.filter((c) => !preferredAll.includes(c)).length > 0
        ? { limitedCodes: mappedLimited.filter((c) => !preferredAll.includes(c)) }
        : {}),
      ...(pk.mandatory.length > 0
        ? {
            requiredMinPercentDm: Object.fromEntries(
              pk.mandatory.map((m) => [m.code, m.minPercentDm])
            ),
          }
        : {}),
      ...(d.regionKey !== undefined ? { regionKey: d.regionKey } : {}),
    };
    const options = await generateRationOptions(feed, input);
    const sel = options.ok
      ? selectRation(options, input, src.tier as 'ECONOMY' | 'BALANCED' | 'HIGH')
      : null;
    if (!sel || !sel.ok) {
      results.push({
        animalId: toId,
        ok: false,
        code: 'RATION_NOT_VALID',
        messageBn: 'এই গরুর জন্য রেশন তৈরি করা যায়নি।',
      });
      continue;
    }
    const saved = await saveActivePlan(cid, toId, sel.plan, {
      kind: 'QURBANI',
      packageKey,
      source: 'FARMER',
      createdByUserId: auth.ctx.userId,
      meta: {
        ...(src.meta as Record<string, unknown>),
        animalId: toId,
        breedCode: target.breedCode ?? d.breedCode,
        ageMonths: ageMonths ?? undefined,
        appliedFromAnimalId: p.data.fromAnimalId,
      },
    });
    results.push(
      saved.ok
        ? { animalId: toId, ok: true }
        : {
            animalId: toId,
            ok: false,
            code: 'SAVE_FAILED',
            messageBn: 'প্ল্যান সংরক্ষণ করা যায়নি।',
          }
    );
  }
  return jsonOk({ results, applied: results.filter((r) => r.ok).length });
}

/** GET /api/admin/feed-engine/ration-lock — rations still inside the concentrate-lock window. */
export async function handleAdminRationLockList(request: Request): Promise<Response> {
  const a = await requireAdminApiActor(request);
  if (!a.ok) return a.response;
  return jsonOk({ items: await listLockedRations() });
}

const releaseLockSchema = z
  .object({ animalId: z.string().min(1).max(64), noteBn: z.string().trim().min(5).max(300) })
  .strict();

/** POST /api/admin/feed-engine/ration-lock/release — a vet / nutritionist opens the concentrate lock of one animal's ration. */
export async function handleAdminReleaseRationLock(request: Request): Promise<Response> {
  const a = await requireAdminApiActor(request);
  if (!a.ok) return a.response;
  const p = releaseLockSchema.safeParse(await readJson(request));
  if (!p.success) return bad(p.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`));
  return respond(await releaseRationLock(p.data.animalId, a.actor.id, p.data.noteBn));
}

/** GET /api/admin/feed-engine/qurbani — the full project configuration. */
export async function handleAdminQurbaniGet(request: Request): Promise<Response> {
  const a = await requireAdminApiActor(request);
  if (!a.ok) return a.response;
  return jsonOk({ config: await getQurbaniConfig() });
}

/** PUT /api/admin/feed-engine/qurbani — change any part (name, Eid date, ranges, packages, mandatory feeds). */
export async function handleAdminQurbaniPut(request: Request): Promise<Response> {
  const a = await requireAdminApiActor(request);
  if (!a.ok) return a.response;
  const p = qurbaniConfigPatchSchema.safeParse(await readJson(request));
  if (!p.success) return bad(p.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`));
  const patch = p.data as Parameters<typeof saveQurbaniConfig>[0];
  const r = await saveQurbaniConfig(patch);
  return r.ok ? jsonOk({ config: r.data }) : jsonError(r.code, r.message, r.httpStatus);
}

const standardRowSchema = z
  .object({
    nutrient: z.enum(['cp', 'tdn', 'me', 'ndf', 'ca', 'p']),
    min: z.number().nullable(),
    ideal: z.number().nullable(),
    max: z.number().nullable(),
    sourceIds: z.array(z.string().min(1).max(60)).max(12),
    confidence: z.enum(['SOURCED', 'ESTIMATE']),
    noteBn: z.string().max(400),
  })
  .strict();

const nutrientStandardsSchema = z
  .object({
    standards: z
      .object({
        version: z.string().max(60),
        status: z.enum(['DRAFT', 'CONFIRMED']),
        confirmedAt: z.string().nullable(),
        confirmedBy: z.string().nullable(),
        confirmNoteBn: z.string().max(500).nullable(),
        sources: z
          .array(
            z
              .object({
                id: z.string().min(1).max(60),
                title: z.string().min(1).max(400),
                url: z.string().max(500).nullable(),
                noteBn: z.string().max(600),
              })
              .strict()
          )
          .max(40),
        purposes: z
          .array(
            z
              .object({
                purpose: z.enum([
                  'FATTENING',
                  'DAIRY',
                  'HEIFER',
                  'GROWING',
                  'CALF',
                  'DRY_PREGNANT',
                  'DRY_OPEN',
                ]),
                labelBn: z.string().max(80),
                basisBn: z.string().max(300),
                rows: z.array(standardRowSchema).max(6),
              })
              .strict()
          )
          .max(10),
      })
      .strict(),
    confirm: z.boolean().default(false),
    confirmNoteBn: z.string().max(500).optional(),
  })
  .strict();

/** GET /api/admin/feed-engine/nutrient-standards — the standards (min / ideal / max per purpose) with their sources. */
export async function handleAdminNutrientStandardsGet(request: Request): Promise<Response> {
  const a = await requireAdminApiActor(request);
  if (!a.ok) return a.response;
  return jsonOk({ standards: await getNutrientStandards() });
}

/** PUT /api/admin/feed-engine/nutrient-standards — save edits (back to DRAFT) or, with confirm=true, save and confirm. */
export async function handleAdminNutrientStandardsPut(request: Request): Promise<Response> {
  const a = await requireAdminApiActor(request);
  if (!a.ok) return a.response;
  const p = nutrientStandardsSchema.safeParse(await readJson(request));
  if (!p.success) return bad(p.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`));
  const next = p.data.standards as NutrientStandardsConfig;
  const problems = validateStandards(next);
  if (problems.length > 0) return bad(problems);
  const r = await saveNutrientStandards(next, {
    confirm: p.data.confirm,
    confirmedBy: a.actor.id,
    confirmNoteBn: p.data.confirmNoteBn,
  });
  return r.ok ? jsonOk({ standards: r.data }) : jsonError(r.code, r.message, r.httpStatus);
}

/** POST /api/admin/feed-engine/nutrient-standards — "reset to the built-in researched set" (saved as DRAFT until confirmed). */
export async function handleAdminNutrientStandardsReset(request: Request): Promise<Response> {
  const a = await requireAdminApiActor(request);
  if (!a.ok) return a.response;
  const r = await saveNutrientStandards(defaultStandards(), {
    confirm: false,
    confirmedBy: a.actor.id,
  });
  return r.ok ? jsonOk({ standards: r.data }) : jsonError(r.code, r.message, r.httpStatus);
}

const growthPreviewSchema = z
  .object({
    weightKg: z.number().min(40).max(900),
    growthBreed: growthBreedEnum,
    /** Feeding days; absent = days left in the live campaign window (or 120 when closed). */
    days: z.number().int().min(1).max(400).optional(),
    /** Unsaved edits: the growth table to try. Absent = the saved table. */
    growth: growthConfigSchema.optional(),
  })
  .strict();

/** POST /api/admin/feed-engine/qurbani/preview — what the three packages would give for one weight (saved or unsaved table). */
export async function handleAdminQurbaniPreview(request: Request): Promise<Response> {
  const a = await requireAdminApiActor(request);
  if (!a.ok) return a.response;
  const p = growthPreviewSchema.safeParse(await readJson(request));
  if (!p.success) return bad(p.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`));
  const saved = await getQurbaniConfig();
  const config = p.data.growth
    ? mergeQurbaniConfig({ ...saved, growth: p.data.growth as unknown as typeof saved.growth })
    : saved;
  const problems = validateQurbaniConfig(config);
  if (problems.length > 0) return jsonError('INVALID_CONFIG', problems.join('; '), 422);
  const window = campaignWindow(config, new Date());
  const days = p.data.days ?? (window.open && window.daysToEnd !== null ? window.daysToEnd : 120);
  const packages = QURBANI_PACKAGE_KEYS.map((key) => {
    const pr = projectPackage(config, key, p.data.weightKg, days, p.data.growthBreed);
    return {
      key,
      nameBn: config.packages[key].nameBn,
      adgNowKgPerDay: pr.growth?.adgNowKgPerDay ?? pr.adgKgPerDay,
      adgKgPerDay: pr.adgKgPerDay,
      gainKg: pr.gainKg,
      liveWeightKg: pr.liveWeightKg,
      meatKg: pr.meatKg,
      monthly: pr.growth?.monthly ?? [],
      nearMatureWeight: pr.growth?.nearMatureWeight ?? false,
    };
  });
  return jsonOk({
    weightKg: p.data.weightKg,
    growthBreed: p.data.growthBreed,
    days,
    matureWeightKg:
      config.growth.breeds[growthBreedOrFallback(config.growth, p.data.growthBreed)]!
        .matureWeightKg,
    packages,
  });
}

// ---------- ingredient management (limits, manual nutrition, new items) ----------

const num0 = z.number().finite();
const limitSetSchema = z
  .object({
    maxPercentDm: num0.optional(),
    minPercentDm: num0.optional(),
    maxKgPerDay: num0.optional(),
    minKgPerDay: num0.optional(),
    maxKgPer100kgBw: num0.optional(),
  })
  .strict();
const purposeKeys = [
  'DAIRY',
  'FATTENING',
  'GROWING',
  'CALF',
  'DRY_PREGNANT',
  'DRY_OPEN',
  'HEIFER',
] as const;
const limitsSchema = limitSetSchema
  .extend({ byPurpose: z.record(z.enum(purposeKeys), limitSetSchema).optional() })
  .strict();
const compositionInSchema = z
  .object({
    dmPercent: num0.optional(),
    cpPercent: num0.optional(),
    tdnPercent: num0.optional(),
    ndfPercent: num0.optional(),
    adfPercent: num0.optional(),
    meValueMjPerKg: num0.optional(),
    caPercent: num0.optional(),
    pPercent: num0.optional(),
  })
  .strict();
const ingredientBodySchema = z
  .object({
    code: z.string().min(1).max(64).optional(),
    reason: z.string().min(3).max(300),
    status: z.enum(['ACTIVE', 'DISABLED']).optional(),
    nameBn: z.string().max(120).optional(),
    nameEn: z.string().max(120).optional(),
    klass: z
      .enum([
        'DRY_ROUGHAGE',
        'GREEN_FODDER',
        'SILAGE',
        'ENERGY_CONCENTRATE',
        'PROTEIN_CONCENTRATE',
        'BYPRODUCT',
        'COMPOUND_FEED',
        'MINERAL',
        'ADDITIVE',
      ])
      .optional(),
    composition: compositionInSchema.optional(),
    evidence: z.enum(['VERIFIED', 'PROXY', 'ESTIMATE']).optional(),
    sourceNote: z.string().max(500).optional(),
    limits: limitsSchema.optional(),
    noteBn: z.string().max(300).optional(),
    shortName: z.string().max(80).optional(),
    chemicalFormula: z.string().max(40).optional(),
    categoryLabel: z.string().max(80).optional(),
    primaryFunction: z.string().max(300).optional(),
    primaryFunctionBn: z.string().max(300).optional(),
    aliases: z.array(z.string().min(1).max(80)).max(12).optional(),
    /** MANUAL = the engine never adds it by itself (e.g. calcium carbonate next to DCP). */
    selection: z.enum(['AUTO', 'MANUAL']).optional(),
    /** Create only: first main price (BDT per kg as-fed) for the national table. */
    priceTkPerKg: num0.optional(),
  })
  .strict();

type IngredientBody = z.infer<typeof ingredientBodySchema>;
const toProfile = (
  code: string,
  b: IngredientBody
): Parameters<typeof saveIngredientProfile>[1] => {
  const { reason: _r, priceTkPerKg: _p, code: _c, ...rest } = b;
  return { code, ...rest } as Parameters<typeof saveIngredientProfile>[1];
};

/** GET /api/admin/feed-engine/ingredients?regionKey= — every ingredient with defaults, effective values, limits, price. */
export async function handleAdminIngredientsList(request: Request): Promise<Response> {
  const a = await requireAdminApiActor(request);
  if (!a.ok) return a.response;
  const rk = new URL(request.url).searchParams.get('regionKey') ?? '';
  return jsonOk({ items: await listIngredientAdminRows(rk) });
}

/** POST /api/admin/feed-engine/ingredients — add a new ingredient (nutrition, class, limits, optional first price). */
export async function handleAdminIngredientCreate(request: Request): Promise<Response> {
  const a = await requireAdminApiActor(request);
  if (!a.ok) return a.response;
  const p = ingredientBodySchema.safeParse(await readJson(request));
  if (!p.success || !p.data.code)
    return bad(
      p.success
        ? ['code is required']
        : p.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`)
    );
  const saved = await saveIngredientProfile(
    a.actor.id,
    toProfile(p.data.code, p.data),
    p.data.reason,
    'create'
  );
  if (!saved.ok) return respond(saved);
  if (p.data.priceTkPerKg !== undefined) {
    const priced = await setMainPrice(a.actor.id, saved.data.code, '', p.data.priceTkPerKg);
    if (!priced.ok)
      return jsonOk({ profile: saved.data, priceError: priced.message }, { status: 201 });
  }
  return jsonOk({ profile: saved.data }, { status: 201 });
}

/** PUT /api/admin/feed-engine/ingredients/:id — change limits / nutrition / class / on-off of one ingredient. */
export async function handleAdminIngredientUpdate(request: Request, ctx: Ctx): Promise<Response> {
  const a = await requireAdminApiActor(request);
  if (!a.ok) return a.response;
  const p = ingredientBodySchema.safeParse(await readJson(request));
  if (!p.success) return bad(p.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`));
  const code = (await ctx.params).id;
  return respond(
    await saveIngredientProfile(a.actor.id, toProfile(code, p.data), p.data.reason, 'update')
  );
}

/** DELETE /api/admin/feed-engine/ingredients/:id?reason= — back to catalogue defaults (or delete an admin-created item). */
export async function handleAdminIngredientRevert(request: Request, ctx: Ctx): Promise<Response> {
  const a = await requireAdminApiActor(request);
  if (!a.ok) return a.response;
  const reason = new URL(request.url).searchParams.get('reason') ?? '';
  return respond(await revertIngredientProfile(a.actor.id, (await ctx.params).id, reason));
}

/** GET /api/admin/feed-engine/ingredient-audit?code= */
export async function handleAdminIngredientAudit(request: Request): Promise<Response> {
  const a = await requireAdminApiActor(request);
  if (!a.ok) return a.response;
  const code = new URL(request.url).searchParams.get('code') ?? undefined;
  return jsonOk({ items: await listIngredientAudit(code) });
}

// ---------- "প্রাণী ডাক্তার" own products (names, nutrition, doses, recipe, how it is made, farmer guide, vet sign-off) ----------

const pdRecipeLineSchema = z
  .object({
    id: z.string().min(1).max(40),
    nameBn: z.string().min(1).max(120),
    gramsPerKg: num0,
    priceTkPerKg: num0,
    purposeBn: z.string().max(300),
    carrier: z.boolean().optional(),
  })
  .strict();
const pdFarmerSchema = z
  .object({
    canMakeAtHome: z.boolean(),
    homeMakingNoteBn: z.string().max(1500),
    homeMixStepsBn: z.array(z.string().min(1).max(600)).max(30),
    howToFeedBn: z.array(z.string().min(1).max(600)).max(30),
    storageBn: z.string().max(600),
    cautionsBn: z.array(z.string().min(1).max(600)).max(30),
  })
  .strict();
const pdBodySchema = z
  .object({
    reason: z.string().min(3).max(300),
    /** A vet signs the product off as it is after this change. */
    approve: z.boolean().optional(),
    vetNoteBn: z.string().max(500).optional(),
    status: z.enum(['ACTIVE', 'DISABLED']).optional(),
    category: z.string().min(1).max(32).optional(),
    nameBn: z.string().min(1).max(120).optional(),
    nameEn: z.string().min(1).max(120).optional(),
    taglineBn: z.string().max(200).optional(),
    aimBn: z.string().max(600).optional(),
    dmPercent: num0.optional(),
    caPercentAsFed: num0.optional(),
    pPercentAsFed: num0.optional(),
    evidence: z.enum(['VERIFIED', 'PROXY', 'ESTIMATE']).optional(),
    sourceNote: z.string().max(500).optional(),
    defaultPriceTkPerKg: num0.optional(),
    packSizesKg: z.array(num0).max(12).optional(),
    packPricesTk: z.record(z.string(), num0).optional(),
    overheadTkPerKg: num0.optional(),
    fatteningBands: z
      .array(z.object({ minKg: num0, gramsPerDay: num0 }).strict())
      .max(12)
      .optional(),
    dairyBands: z
      .array(z.object({ maxLitres: num0.nullable(), gramsPerDay: num0 }).strict())
      .max(12)
      .optional(),
    nonLactatingGrams: num0.optional(),
    recipe: z.array(pdRecipeLineSchema).max(40).optional(),
    makingStepsBn: z.array(z.string().min(1).max(800)).max(30).optional(),
    farmer: pdFarmerSchema.optional(),
  })
  .strict();

/** One product for the admin screens: effective values + 1 kg recipe arithmetic + price + margin. */
function pdProductView(
  r: PdResolvedProduct,
  archived: boolean,
  priceRows: {
    ingredientCode: string;
    regionKey: string;
    priceBdtPerKg: unknown;
    confirmedAt: unknown;
  }[]
) {
  const row = r.engineLinked
    ? priceRows.find((i) => i.ingredientCode === r.code && i.regionKey === '')
    : undefined;
  const adminPrice = row ? Number(row.priceBdtPerKg) : null;
  const sell = adminPrice ?? r.defaultPriceTkPerKg;
  const packPricesTk = Object.fromEntries(
    r.packSizesKg.map((kg) => [String(kg), r.packPricesTk[String(kg)] ?? Math.round(sell * kg)])
  );
  const recipeComputed = computeRecipe(r.recipe, r.overheadTkPerKg);
  const margin = Math.round((sell - recipeComputed.landedCostTkPerKg) * 100) / 100;
  return {
    ...r,
    packPricesTk,
    archived,
    recipeComputed,
    price: {
      adminPriceTkPerKg: adminPrice,
      confirmedAt: row?.confirmedAt ?? null,
      sellTkPerKg: sell,
      estimated: adminPrice === null,
    },
    economics: {
      landedCostTkPerKg: recipeComputed.landedCostTkPerKg,
      sellTkPerKg: sell,
      marginTkPerKg: margin,
      marginPercent: sell > 0 ? Math.round((margin / sell) * 1000) / 10 : 0,
    },
  };
}

const sp = (u: URL, k: string): string | undefined => {
  const v = u.searchParams.get(k);
  return v === null || v === '' ? undefined : v;
};
const oneOf = <T extends string>(v: string | undefined, allowed: readonly T[]): T | undefined =>
  v !== undefined && (allowed as readonly string[]).includes(v) ? (v as T) : undefined;

/** GET /api/admin/pd-products?q=&category=&kind=&status=&vet=&archived=&sort=&dir=&page=&pageSize= — one page of the catalogue + counts. */
export async function handleAdminPdProductsList(request: Request): Promise<Response> {
  const a = await requireAdminApiActor(request);
  if (!a.ok) return a.response;
  const u = new URL(request.url);
  const page = Number(sp(u, 'page'));
  const pageSize = Number(sp(u, 'pageSize'));
  const result = await listPdProducts({
    q: sp(u, 'q')?.slice(0, 80),
    category: sp(u, 'category'),
    kind: oneOf(sp(u, 'kind'), ['ENGINE', 'CATALOG'] as const),
    status: oneOf(sp(u, 'status'), ['ACTIVE', 'DISABLED'] as const),
    vet: oneOf(sp(u, 'vet'), ['DRAFT', 'VET_APPROVED'] as const),
    archived: oneOf(sp(u, 'archived'), ['no', 'only', 'all'] as const),
    sort: oneOf(sp(u, 'sort'), [
      'updatedAt',
      'nameEn',
      'nameBn',
      'code',
      'priceTkPerKg',
      'costTkPerKg',
    ] as const),
    dir: oneOf(sp(u, 'dir'), ['asc', 'desc'] as const),
    page: Number.isFinite(page) && page > 0 ? page : undefined,
    pageSize: Number.isFinite(pageSize) && pageSize > 0 ? pageSize : undefined,
  });
  const media = await pdMediaSummary(result.items.map((i) => i.code));
  const items = result.items.map((i) => ({
    ...i,
    mediaCount: media.get(i.code)?.count ?? 0,
    coverUrl: media.get(i.code)?.coverUrl ?? null,
  }));
  return jsonOk({ ...result, items, categoryList: PD_CATEGORIES });
}

const pdCreateSchema = z
  .object({
    reason: z.string().min(3).max(300),
    code: z.string().min(3).max(64),
    nameBn: z.string().min(1).max(120),
    nameEn: z.string().min(1).max(120),
    category: z.string().min(1).max(32),
    defaultPriceTkPerKg: num0.optional(),
    taglineBn: z.string().max(200).optional(),
    packSizesKg: z.array(num0).max(12).optional(),
    packPricesTk: z.record(z.string(), num0).optional(),
    /** Copy this product (recipe, steps, farmer guide) instead of starting empty. */
    duplicateOf: z.string().min(3).max(64).optional(),
  })
  .strict();

/** POST /api/admin/pd-products — a new catalogue product (blank, or a copy of another one). */
export async function handleAdminPdProductCreate(request: Request): Promise<Response> {
  const a = await requireAdminApiActor(request);
  if (!a.ok) return a.response;
  const p = pdCreateSchema.safeParse(await readJson(request));
  if (!p.success) return bad(p.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`));
  const d = p.data;
  const code = d.code.trim().toUpperCase();
  const made = d.duplicateOf
    ? await duplicatePdProduct(a.actor.id, d.duplicateOf, code, d.reason)
    : await createPdProduct(
        a.actor.id,
        {
          code,
          nameBn: d.nameBn,
          nameEn: d.nameEn,
          category: d.category,
          defaultPriceTkPerKg: d.defaultPriceTkPerKg ?? 0,
          taglineBn: d.taglineBn,
          packSizesKg: d.packSizesKg,
          packPricesTk: d.packPricesTk,
        },
        d.reason
      );
  if (!made.ok) return respond(made);
  let out = made.data;
  if (d.duplicateOf) {
    // the copy keeps the source's category; apply the names typed in the form
    const renamed = await savePdProduct(
      a.actor.id,
      code,
      { nameBn: d.nameBn, nameEn: d.nameEn, category: d.category },
      d.reason
    );
    if (renamed.ok) out = renamed.data;
  }
  return jsonOk({ item: pdProductView(out, false, []) });
}

const pdBulkSchema = z
  .object({
    reason: z.string().min(3).max(300),
    codes: z.array(z.string().min(3).max(64)).min(1).max(PD_BULK_MAX),
    action: z.enum(['ENABLE', 'DISABLE', 'ARCHIVE', 'RESTORE']),
  })
  .strict();

/** POST /api/admin/pd-products/bulk — enable / disable / archive / restore many products at once. */
export async function handleAdminPdProductsBulk(request: Request): Promise<Response> {
  const a = await requireAdminApiActor(request);
  if (!a.ok) return a.response;
  const p = pdBulkSchema.safeParse(await readJson(request));
  if (!p.success) return bad(p.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`));
  return respond(await bulkPdAction(a.actor.id, p.data.codes, p.data.action, p.data.reason));
}

/** GET /api/admin/pd-products/:id */
export async function handleAdminPdProductGet(request: Request, ctx: Ctx): Promise<Response> {
  const a = await requireAdminApiActor(request);
  if (!a.ok) return a.response;
  const code = (await ctx.params).id;
  const [item, prices] = await Promise.all([getPdProduct(code), listMainPriceRows(undefined)]);
  if (!item) return jsonError('NOT_FOUND', 'পণ্য পাওয়া যায়নি', 404);
  return jsonOk({ item: pdProductView(item, item.archived, prices) });
}

/** PUT /api/admin/pd-products/:id — change any part of the product sheet (reason required, logged). */
export async function handleAdminPdProductUpdate(request: Request, ctx: Ctx): Promise<Response> {
  const a = await requireAdminApiActor(request);
  if (!a.ok) return a.response;
  const code = (await ctx.params).id;
  const p = pdBodySchema.safeParse(await readJson(request));
  if (!p.success) return bad(p.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`));
  const { reason, approve, vetNoteBn, ...fields } = p.data;
  const patch = Object.fromEntries(
    Object.entries(fields).filter(([, v]) => v !== undefined)
  ) as PdProfilePatch;
  const saved = await savePdProduct(a.actor.id, code, patch, reason, { approve, vetNoteBn });
  if (!saved.ok) return respond(saved);
  const prices = await listMainPriceRows(undefined);
  return jsonOk({ item: pdProductView(saved.data, false, prices) });
}

/** DELETE /api/admin/pd-products/:id?reason= — built-in product: back to the built-in values; catalogue product: archive (kept, restorable). */
export async function handleAdminPdProductRevert(request: Request, ctx: Ctx): Promise<Response> {
  const a = await requireAdminApiActor(request);
  if (!a.ok) return a.response;
  const code = (await ctx.params).id;
  const reason = new URL(request.url).searchParams.get('reason') ?? '';
  const done = isPdProductCode(code)
    ? await revertPdProduct(a.actor.id, code, reason)
    : await setPdArchived(a.actor.id, code, true, reason);
  if (!done.ok) return respond(done);
  const prices = await listMainPriceRows(undefined);
  return jsonOk({ item: pdProductView(done.data, !isPdProductCode(code), prices) });
}

/** GET /api/admin/pd-product-audit?code= */
export async function handleAdminPdProductAudit(request: Request): Promise<Response> {
  const a = await requireAdminApiActor(request);
  if (!a.ok) return a.response;
  const code = new URL(request.url).searchParams.get('code');
  return jsonOk({ items: await listPdAudit(code ?? undefined) });
}

/** GET /api/mobile/feed/pd-products/:code — farmer-facing sheet of one "প্রাণী ডাক্তার" product (no prices, costs or margins). */
export async function handleMobilePdProduct(request: Request, ctx: Ctx): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const code = (await ctx.params).id;
  const r = await getPdProduct(code);
  if (!r || r.archived || r.status !== 'ACTIVE')
    return jsonError('NOT_FOUND', 'পণ্যটি পাওয়া যায়নি', 404);
  const computed = computeRecipe(r.recipe, r.overheadTkPerKg);
  const [media, sell, me] = await Promise.all([
    listPdMediaForFarmer(code),
    pdSellPricePerKg(code),
    Promise.all([
      getPrisma().customerProfile.findUnique({
        where: { id: auth.ctx.customerProfileId },
        select: { displayName: true },
      }),
      getPrisma().user.findUnique({ where: { id: auth.ctx.userId }, select: { phone: true } }),
    ]),
  ]);
  const sellTk = sell?.sellTkPerKg ?? 0;
  return jsonOk({
    item: {
      sellTkPerKg: sellTk,
      packs: r.packSizesKg.map((kg) => ({
        kg,
        priceTk: r.packPricesTk[String(kg)] ?? packPriceTk(sellTk, kg),
      })),
      prefill: { name: me[0]?.displayName ?? '', phone: me[1]?.phone ?? '' },
      media: media.map((m) => ({
        id: m.id,
        kind: m.kind,
        url: m.url,
        titleBn: m.titleBn,
        captionBn: m.captionBn,
      })),
      code: r.code,
      nameBn: r.nameBn,
      nameEn: r.nameEn,
      taglineBn: r.taglineBn,
      aimBn: r.aimBn,
      engineLinked: r.engineLinked,
      kind: r.kind,
      dmPercent: r.dmPercent,
      caPercentAsFed: r.caPercentAsFed,
      pPercentAsFed: r.pPercentAsFed,
      packSizesKg: r.packSizesKg,
      fatteningBands: r.fatteningBands,
      dairyBands: r.dairyBands,
      nonLactatingGrams: r.nonLactatingGrams,
      recipe: computed.lines.map((l) => ({
        nameBn: l.nameBn,
        gramsPerKg: Math.round(l.grams * 10) / 10,
        purposeBn: l.purposeBn,
      })),
      makingStepsBn: r.makingStepsBn,
      farmer: r.farmer,
      vetApproved: r.vetStatus === 'VET_APPROVED',
    },
  });
}

/** GET /api/mobile/feed/pd-products — all active admin-managed Prani Doctor products for farmer ordering. */
export async function handleMobilePdProducts(request: Request): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const result = await listPdProducts({
    status: 'ACTIVE',
    archived: 'no',
    sort: 'nameBn',
    dir: 'asc',
    pageSize: 100,
  });
  const items = await Promise.all(
    result.items.map(async (p) => {
      const detail = await getPdProduct(p.code);
      const sell = await pdSellPricePerKg(p.code);
      const sellTkPerKg = sell?.sellTkPerKg ?? p.priceTkPerKg;
      return {
        code: p.code,
        nameBn: p.nameBn,
        nameEn: p.nameEn,
        taglineBn: p.taglineBn,
        category: p.category,
        kind: p.kind,
        vetStatus: p.vetStatus,
        sellTkPerKg,
        packSizesKg: detail?.packSizesKg ?? [],
        packs: (detail?.packSizesKg ?? []).map((kg) => ({
          kg,
          priceTk: detail?.packPricesTk?.[String(kg)] ?? packPriceTk(sellTkPerKg, kg),
        })),
      };
    })
  );
  return jsonOk({ items });
}
