import { z } from 'zod';

import { requireAdminApiActor } from '../../../legacy/web/lib/admin-auth/api-guard.js';
import { jsonError, jsonOk } from '../../../legacy/web/lib/api-response.js';
import { requireMobileCustomer } from '../../../legacy/web/lib/mobile-auth/guard.js';
import { createPrismaWeightStore, gateWeight, projectedWeight, type ServiceFailure, type WeightPurpose } from '../../animal-weight/index.js';
import { classifyIngredient } from '../../feed-formulation/core/adapter.js';
import { DRAFT_COEFFICIENTS, type RequirementCoefficients } from '../../feed-formulation/core/index.js';
import { describeCampaign, generateQurbaniPackages } from '../../feed-formulation/service/qurbani.service.js';
import { generatePreWeaningPlan, generateRationOptions, selectRation, type PreWeaningRequestInput, type RationRequestInput } from '../../feed-formulation/service/feed-formulation.service.js';
import {
  createPrismaFeedStore,
  createRequirementSet,
  decidePriceRequest,
  getActivePlan,
  getQurbaniConfig,
  saveQurbaniConfig,
  getRequirementSet,
  listMainPriceRows,
  listMyPriceRequests,
  listPriceAudit,
  listPriceRequests,
  listRequirementSets,
  moveRequirementSet,
  proposePrice,
  saveActivePlan,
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
const bad = (detail?: unknown) => jsonError('VALIDATION_ERROR', 'তথ্য সঠিক নয়', 422, detail === undefined ? undefined : { detail });
function respond<T>(r: RepoResult<T>): Response {
  return r.ok ? jsonOk(r.data) : jsonError(r.code, r.message, r.httpStatus);
}

// ---------- shared schemas ----------

const animalSchema = z
  .object({
    purpose: z.enum(['DAIRY', 'FATTENING', 'GROWING', 'CALF', 'DRY_PREGNANT', 'DRY_OPEN', 'HEIFER']),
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
    excludedCodes: z.array(z.string().min(1).max(96)).max(40).optional(),
    ingredientCodes: z.array(z.string().min(1).max(96)).max(40).default([]),
    customIngredients: z.array(customIngredientSchema).max(10).optional(),
    availableKgPerDay: z.record(z.string(), z.number().min(0)).optional(),
    requiredMinPercentDm: z.record(z.string().min(1).max(96), z.number().gt(0).max(40)).optional(),
    farmerPrices: z.record(z.string(), z.number().positive()).optional(),
    regionKey: z.string().max(64).optional(),
  })
  .strict();

function toInput(p: z.infer<typeof rationSchema>, bodyWeightKg: number): RationRequestInput {
  return {
    animal: { ...p.animal, bodyWeightKg },
    ingredientCodes: p.ingredientCodes,
    ...(p.customIngredients ? { customIngredients: p.customIngredients } : {}),
    ...(p.budgetTkPerDay !== undefined ? { budgetTkPerDay: p.budgetTkPerDay } : {}),
    ...(p.budgetTkPerMonth !== undefined ? { budgetTkPerMonth: p.budgetTkPerMonth } : {}),
    ...(p.planningDays !== undefined ? { planningDays: p.planningDays } : {}),
    ...(p.supply ? { supply: p.supply } : {}),
    ...(p.preferredCodes ? { preferredCodes: p.preferredCodes } : {}),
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
      return jsonError('NO_ACTIVE_REQUIREMENT_SET', 'রেশন হিসাব এখনও চালু হয়নি। অনুগ্রহ করে পরে চেষ্টা করুন।', 503);
    case 'INVALID_ACTIVE_REQUIREMENT_SET':
      return jsonError('REQUIREMENT_SET_INVALID', 'রেশন হিসাব সাময়িকভাবে অনুপলব্ধ।', 503);
    case 'NO_INGREDIENTS_SELECTED':
      return jsonError('NO_INGREDIENTS_SELECTED', 'অন্তত একটি খাদ্য উপাদান বাছাই করুন।', 422);
    default:
      return jsonError('INVALID_INPUT', 'তথ্য সঠিক নয়', 422, { problems: f.problems });
  }
}

const weightFailure = (f: ServiceFailure): Response => jsonError(f.code, f.messageBn, f.httpStatus, f.extra);
const rationPurpose = (purpose: string): WeightPurpose => (purpose === 'FATTENING' ? 'FATTENING' : 'FEED');

// ---------- farmer ----------

/** GET /api/mobile/feed/ingredients?regionKey= — selectable ingredients with the approved main price (if any). */
export async function handleIngredients(request: Request): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const regionKey = new URL(request.url).searchParams.get('regionKey') ?? '';
  const store = createPrismaFeedStore();
  const [records, prices] = await Promise.all([store.listIngredientRecords(), store.listMainPrices(regionKey)]);
  const byCode = new Map(prices.map((p) => [p.code, p]));
  return jsonOk({
    items: records.map((r) => ({
      code: r.ingredientCode,
      nameBn: r.nameBn ?? r.ingredientCode,
      nameEn: r.nameEn ?? null,
      localNamesBn: r.localNamesBn ?? [],
      group: r.klass ?? classifyIngredient(r.ingredientCode, r.dmPercent, r.cpPercent, r.ndfPercent),
      dmPercent: r.dmPercent,
      cpPercent: r.cpPercent ?? null,
      tdnPercent: r.tdnPercent ?? null,
      mainPriceBdtPerKg: byCode.get(r.ingredientCode)?.priceTkPerKg ?? null,
      priceConfirmedAt: byCode.get(r.ingredientCode)?.confirmedAt ?? null,
    })),
  });
}

/** POST /api/mobile/feed/rations — compute the three rations (nothing is saved). */
export async function handleRations(request: Request): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const p = rationSchema.safeParse(await readJson(request));
  if (!p.success) return bad(p.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`));
  const gate = await gateWeight(createPrismaWeightStore(), auth.ctx.customerProfileId, p.data.livestockId, rationPurpose(p.data.animal.purpose), new Date());
  if (!gate.ok) return weightFailure(gate);
  const r = await generateRationOptions(createPrismaFeedStore(), toInput(p.data, projectedWeight(p.data.animal.bodyWeightKg, gate.weight.kg)));
  return r.ok ? jsonOk({ ...r, weight: gate.weight }) : optionsFailure(r);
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
  const gate = await gateWeight(createPrismaWeightStore(), auth.ctx.customerProfileId, d.animalId, 'FEED', new Date());
  if (!gate.ok) return weightFailure(gate);
  const input: PreWeaningRequestInput = {
    ageDays: d.ageDays,
    bodyWeightKg: gate.weight.kg,
    ...(d.ingredientCodes ? { ingredientCodes: d.ingredientCodes } : {}),
    ...(d.customIngredients ? { customIngredients: d.customIngredients } : {}),
    ...(d.supply ? { supply: d.supply } : {}),
    ...(d.farmerPrices ? { farmerPrices: d.farmerPrices } : {}),
    ...(d.preferredCodes ? { preferredCodes: d.preferredCodes } : {}),
    ...(d.excludedCodes ? { excludedCodes: d.excludedCodes } : {}),
    ...(d.milkPriceTkPerLiter !== undefined ? { milkPriceTkPerLiter: d.milkPriceTkPerLiter } : {}),
    ...(d.regionKey !== undefined ? { regionKey: d.regionKey } : {}),
  };
  const r = await generatePreWeaningPlan(createPrismaFeedStore(), input);
  if (r.ok) return jsonOk(r);
  switch (r.reason) {
    case 'NO_ACTIVE_REQUIREMENT_SET':
      return jsonError('NO_ACTIVE_REQUIREMENT_SET', 'রেশন হিসাব এখনও চালু হয়নি। অনুগ্রহ করে পরে চেষ্টা করুন।', 503);
    case 'INVALID_ACTIVE_REQUIREMENT_SET':
      return jsonError('REQUIREMENT_SET_INVALID', 'রেশন হিসাব সাময়িকভাবে অনুপলব্ধ।', 503);
    default:
      return jsonError('INVALID_INPUT', 'তথ্য সঠিক নয়', 422, { problems: r.problems });
  }
}

const planSchema = rationSchema.extend({ tier: z.enum(['ECONOMY', 'BALANCED', 'HIGH']) }).strict();

/** POST /api/mobile/feed/plan — recompute on the server (client numbers are never trusted) and save the chosen tier. */
export async function handleSavePlan(request: Request): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const p = planSchema.safeParse(await readJson(request));
  if (!p.success) return bad(p.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`));
  const gate = await gateWeight(createPrismaWeightStore(), auth.ctx.customerProfileId, p.data.livestockId, rationPurpose(p.data.animal.purpose), new Date());
  if (!gate.ok) return weightFailure(gate);
  const input = toInput(p.data, projectedWeight(p.data.animal.bodyWeightKg, gate.weight.kg));
  const options = await generateRationOptions(createPrismaFeedStore(), input);
  if (!options.ok) return optionsFailure(options);
  const sel = selectRation(options, input, p.data.tier);
  if (!sel.ok) return jsonError(sel.reason, 'এই রেশনটি নির্বাচন করা যায় না — অন্য একটি বেছে নিন।', 422);
  return respond(await saveActivePlan(auth.ctx.customerProfileId, p.data.livestockId, sel.plan));
}

/** GET /api/mobile/feed/plan/:id (id = livestock id) */
export async function handleGetPlan(request: Request, ctx: Ctx): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  return jsonOk({ plan: await getActivePlan(auth.ctx.customerProfileId, (await ctx.params).id) });
}

const proposeSchema = z
  .object({ ingredientCode: z.string().min(1).max(96), regionKey: z.string().max(64).optional(), price: z.number(), note: z.string().max(300).optional() })
  .strict();

/** POST /api/mobile/feed/price-proposals */
export async function handlePropose(request: Request): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const p = proposeSchema.safeParse(await readJson(request));
  if (!p.success) return bad();
  return respond(await proposePrice(auth.ctx.userId, 'FARMER', p.data.ingredientCode, p.data.regionKey ?? '', p.data.price, p.data.note));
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
const createSetSchema = z.object({ coefficients: coefSchema, sourceNote: z.string().max(500).optional() }).strict();

/** POST /api/admin/feed-engine/requirement-sets */
export async function handleCreateSet(request: Request): Promise<Response> {
  const a = await requireAdminApiActor(request);
  if (!a.ok) return a.response;
  const p = createSetSchema.safeParse(await readJson(request));
  if (!p.success) return bad();
  return respond(await createRequirementSet(a.actor.id, p.data.coefficients as unknown as RequirementCoefficients, p.data.sourceNote));
}

/** GET /api/admin/feed-engine/requirement-sets/:id */
export async function handleGetSet(request: Request, ctx: Ctx): Promise<Response> {
  const a = await requireAdminApiActor(request);
  if (!a.ok) return a.response;
  return respond(await getRequirementSet((await ctx.params).id));
}

const patchSetSchema = z.union([
  z.object({ action: z.literal('move'), to: z.enum(['DRAFT', 'IN_REVIEW', 'ACTIVE', 'SUPERSEDED', 'WITHDRAWN']) }).strict(),
  z.object({ action: z.literal('update'), coefficients: coefSchema, sourceNote: z.string().max(500).optional() }).strict(),
]);

/** PATCH /api/admin/feed-engine/requirement-sets/:id */
export async function handlePatchSet(request: Request, ctx: Ctx): Promise<Response> {
  const a = await requireAdminApiActor(request);
  if (!a.ok) return a.response;
  const p = patchSetSchema.safeParse(await readJson(request));
  if (!p.success) return bad();
  const id = (await ctx.params).id;
  if (p.data.action === 'move') return respond(await moveRequirementSet(id, p.data.to, a.actor.id));
  return respond(await updateDraftSet(id, p.data.coefficients as unknown as RequirementCoefficients, p.data.sourceNote));
}

/** GET /api/admin/feed-engine/prices?regionKey= */
export async function handleListPrices(request: Request): Promise<Response> {
  const a = await requireAdminApiActor(request);
  if (!a.ok) return a.response;
  const rk = new URL(request.url).searchParams.get('regionKey');
  return jsonOk({ items: await listMainPriceRows(rk ?? undefined) });
}

const setPriceSchema = z.object({ ingredientCode: z.string().min(1).max(96), regionKey: z.string().max(64).optional(), price: z.number() }).strict();

/** PUT /api/admin/feed-engine/prices */
export async function handleSetPrice(request: Request): Promise<Response> {
  const a = await requireAdminApiActor(request);
  if (!a.ok) return a.response;
  const p = setPriceSchema.safeParse(await readJson(request));
  if (!p.success) return bad();
  return respond(await setMainPrice(a.actor.id, p.data.ingredientCode, p.data.regionKey ?? '', p.data.price));
}

/** GET /api/admin/feed-engine/price-requests?status= */
export async function handleListRequests(request: Request): Promise<Response> {
  const a = await requireAdminApiActor(request);
  if (!a.ok) return a.response;
  const s = new URL(request.url).searchParams.get('status');
  const status = s === 'APPROVED' || s === 'REJECTED' ? s : 'PENDING';
  return jsonOk({ items: await listPriceRequests(status) });
}

const decideSchema = z.object({ approve: z.boolean(), note: z.string().max(300).optional() }).strict();

/** PATCH /api/admin/feed-engine/price-requests/:id */
export async function handleDecideRequest(request: Request, ctx: Ctx): Promise<Response> {
  const a = await requireAdminApiActor(request);
  if (!a.ok) return a.response;
  const p = decideSchema.safeParse(await readJson(request));
  if (!p.success) return bad();
  return respond(await decidePriceRequest(a.actor.id, (await ctx.params).id, p.data.approve, p.data.note));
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
const packageConfigSchema = z
  .object({
    nameBn: z.string().min(1).max(60),
    descriptionBn: z.string().max(300),
    adgKgPerDay: rangeSchema,
    medicineMonthlyTk: rangeSchema,
    tier: z.enum(['ECONOMY', 'BALANCED', 'HIGH']),
    mandatory: z.array(z.object({ code: z.string().min(1).max(96), minPercentDm: z.number() }).strict()).max(12),
  })
  .strict();
const qurbaniConfigPatchSchema = z
  .object({
    enabled: z.boolean().optional(),
    nameBn: z.string().min(1).max(60).optional(),
    eidDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
    closeBeforeDays: z.number().int().min(0).max(60).optional(),
    meatYieldPercent: rangeSchema.optional(),
    meatPriceTkPerKg: rangeSchema.optional(),
    weightErrorPercent: z.number().min(0).max(30).optional(),
    tapeDivisor: z.number().min(5000).max(20000).optional(),
    packages: z.object({ HIGH: packageConfigSchema.optional(), MEDIUM: packageConfigSchema.optional(), LOW: packageConfigSchema.optional() }).strict().optional(),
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
    ageMonths: z.number().min(0).max(300).optional(),
    supply: z.record(z.string().min(1).max(96), supplySchema).optional(),
    preferredCodes: z.array(z.string().min(1).max(96)).max(40).optional(),
    excludedCodes: z.array(z.string().min(1).max(96)).max(40).optional(),
    ingredientCodes: z.array(z.string().min(1).max(96)).max(40).default([]),
    customIngredients: z.array(customIngredientSchema).max(10).optional(),
    farmerPrices: z.record(z.string(), z.number().positive()).optional(),
    regionKey: z.string().max(64).optional(),
  })
  .strict();

/** POST /api/mobile/feed/qurbani/packages — the three packages (high / medium / low) for one animal. */
export async function handleQurbaniPackages(request: Request): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const p = qurbaniPackagesSchema.safeParse(await readJson(request));
  if (!p.success) return bad(p.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`));
  const d = p.data;
  const gate = await gateWeight(createPrismaWeightStore(), auth.ctx.customerProfileId, d.animalId, 'FATTENING', new Date());
  if (!gate.ok) return weightFailure(gate);
  const r = await generateQurbaniPackages(createPrismaFeedStore(), { getConfig: getQurbaniConfig }, {
    weightKg: gate.weight.kg,
    breedGroup: d.breedGroup,
    ingredientCodes: d.ingredientCodes,
    ...(d.ageMonths !== undefined ? { ageMonths: d.ageMonths } : {}),
    ...(d.customIngredients ? { customIngredients: d.customIngredients } : {}),
    ...(d.supply ? { supply: d.supply } : {}),
    ...(d.farmerPrices ? { farmerPrices: d.farmerPrices } : {}),
    ...(d.preferredCodes ? { preferredCodes: d.preferredCodes } : {}),
    ...(d.excludedCodes ? { excludedCodes: d.excludedCodes } : {}),
    ...(d.regionKey !== undefined ? { regionKey: d.regionKey } : {}),
  });
  if (r.ok) return jsonOk({ ...r, weight: gate.weight });
  switch (r.reason) {
    case 'CAMPAIGN_CLOSED':
      return jsonError('CAMPAIGN_CLOSED', `${r.nameBn} প্রকল্প এখন চালু নেই।`, 409, { window: r.window });
    case 'NO_INGREDIENTS_SELECTED':
      return jsonError('NO_INGREDIENTS_SELECTED', 'অন্তত একটি খাদ্য উপাদান বাছাই করুন।', 422);
    case 'NO_ACTIVE_REQUIREMENT_SET':
      return jsonError('NO_ACTIVE_REQUIREMENT_SET', 'রেশন হিসাব এখনও চালু হয়নি। অনুগ্রহ করে পরে চেষ্টা করুন।', 503);
    case 'INVALID_ACTIVE_REQUIREMENT_SET':
      return jsonError('REQUIREMENT_SET_INVALID', 'রেশন হিসাব সাময়িকভাবে অনুপলব্ধ।', 503);
    default:
      return jsonError('INVALID_INPUT', 'তথ্য সঠিক নয়', 422, { problems: r.problems });
  }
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
