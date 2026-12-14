/** HTTP adapter for deworming products — admin only (label dose, withdrawal, registration, verification). */
import { z } from 'zod';

import { requireAdminApiActor } from '../../../legacy/web/lib/admin-auth/api-guard.js';
import { jsonError, jsonOk } from '../../../legacy/web/lib/api-response.js';
import { computeDose, validateDoseSpec, type DoseSpec } from '../../deworming/deworm.dose.rules.js';
import * as products from '../../deworming/product.service.js';
import type { FlowResult } from '../../service-flow/result.js';

type Ctx = { params: Promise<Record<string, string>> };

function respond<T>(r: FlowResult<T>, status = 200): Response {
  return r.ok ? jsonOk(r.data, { status }) : jsonError(r.code, r.message, r.httpStatus);
}
async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return undefined;
  }
}
const bad = (): Response => jsonError('VALIDATION_ERROR', 'তথ্য সঠিক নয়', 422);
const dateKey = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

async function admin(request: Request): Promise<{ id: string } | Response> {
  const a = await requireAdminApiActor(request);
  return a.ok ? { id: a.actor.id } : a.response;
}

const doseSpecSchema = z
  .object({
    basis: z.enum(['PER_KG', 'FIXED', 'WEIGHT_BANDS']),
    unitKind: z.enum(['WHOLE_HALF', 'WHOLE', 'VOLUME']),
    unitLabelBn: z.string().min(1).max(24),
    ingredients: z.array(z.object({ name: z.string().min(1).max(80), mgPerKg: z.number().positive().max(100000), mgPerUnit: z.number().positive().max(10000000) }).strict()).max(6).optional(),
    unitsPerKg: z.number().positive().max(1000).optional(),
    fixedUnits: z.number().positive().max(1000).optional(),
    bands: z.array(z.object({ fromKg: z.number().min(0).max(5000), toKg: z.number().positive().max(5000).nullable(), units: z.number().positive().max(1000) }).strict()).max(12).optional(),
    extendUnitsPerKg: z.number().positive().max(10).optional(),
    maxUnits: z.number().positive().max(1000).optional(),
    minWeightKg: z.number().positive().max(5000).optional(),
    maxWeightKg: z.number().positive().max(5000).optional(),
    tolerance: z.number().positive().max(0.2).optional(),
    toleranceOver: z.number().positive().max(0.35).optional(),
  })
  .strict();

const productSchema = z
  .object({
    code: z.string().min(3).max(64),
    brandNameBn: z.string().min(1).max(200),
    brandNameEn: z.string().min(1).max(200),
    genericNameBn: z.string().min(1).max(200),
    genericNameEn: z.string().min(1).max(200),
    companyId: z.string().max(64).nullable().optional(),
    targetCodes: z.array(z.string().min(1).max(48)).min(1).max(40),
    groupCodes: z.array(z.string().min(1).max(48)).min(1).max(60),
    drugClass: z.string().max(64).nullable().optional(),
    routeBn: z.string().max(200).nullable().optional(),
    labelDoseText: z.string().max(1000).nullable().optional(),
    ageRestrictionText: z.string().max(500).nullable().optional(),
    meatDays: z.number().int().min(0).max(3650).nullable().optional(),
    meatProhibited: z.boolean().optional(),
    milkHours: z.number().int().min(0).max(3650).nullable().optional(),
    milkProhibited: z.boolean().optional(),
    eggDays: z.number().int().min(0).max(3650).nullable().optional(),
    eggProhibited: z.boolean().optional(),
    registrationNumber: z.string().max(64).nullable().optional(),
    registrationExpiryKey: dateKey.nullable().optional(),
    labelVersion: z.string().max(64).nullable().optional(),
    labelUrl: z.string().max(500).nullable().optional(),
    pregnancyPolicy: z.enum(['ALLOWED', 'DEFER', 'CONTRAINDICATED', 'UNKNOWN']).optional(),
    pregnancyEarlyPolicy: z.enum(['ALLOWED', 'DEFER', 'CONTRAINDICATED', 'UNKNOWN']).optional(),
    pregnancyMidPolicy: z.enum(['ALLOWED', 'DEFER', 'CONTRAINDICATED', 'UNKNOWN']).optional(),
    pregnancyLatePolicy: z.enum(['ALLOWED', 'DEFER', 'CONTRAINDICATED', 'UNKNOWN']).optional(),
    lactationPolicy: z.enum(['ALLOWED', 'DEFER', 'CONTRAINDICATED', 'UNKNOWN']).optional(),
    reproNoteBn: z.string().max(500).nullable().optional(),
    useCategories: z.array(z.string().max(24)).max(10).optional(),
    parasiteClasses: z.array(z.string().max(24)).max(10).optional(),
    dosageForm: z.string().max(24).nullable().optional(),
    strengthText: z.string().max(200).nullable().optional(),
    sourceNote: z.string().max(1000).nullable().optional(),
    labelImageFileIds: z.array(z.string().min(1).max(64)).max(8).optional(),
    doseSpec: z
      .array(
        z
          .object({
            speciesFamilies: z.array(z.enum(['CATTLE', 'SMALL_RUMINANT', 'POULTRY', 'PET', 'HORSE'])).min(1).max(5),
            targetCodes: z.array(z.string().min(1).max(48)).max(20).optional(),
            spec: doseSpecSchema,
          })
          .strict(),
      )
      .max(12)
      .nullable()
      .optional(),
  })
  .strict();

/** Drops undefined keys (exactOptionalPropertyTypes) so absent optional fields stay absent. */
const toInput = (d: z.infer<typeof productSchema>): products.DewormProductInput => {
  const base = {
    ...d,
    companyId: d.companyId ?? null,
    drugClass: d.drugClass ?? null,
    routeBn: d.routeBn ?? null,
    labelDoseText: d.labelDoseText ?? null,
    ageRestrictionText: d.ageRestrictionText ?? null,
    meatDays: d.meatDays ?? null,
    milkHours: d.milkHours ?? null,
    eggDays: d.eggDays ?? null,
    registrationNumber: d.registrationNumber ?? null,
    registrationExpiryKey: d.registrationExpiryKey ?? null,
    labelVersion: d.labelVersion ?? null,
    labelUrl: d.labelUrl ?? null,
    reproNoteBn: d.reproNoteBn ?? null,
    dosageForm: d.dosageForm ?? null,
    strengthText: d.strengthText ?? null,
    sourceNote: d.sourceNote ?? null,
  };
  return Object.fromEntries(Object.entries(base).filter(([, v]) => v !== undefined)) as unknown as products.DewormProductInput;
};

export async function handleAdminProductsGet(request: Request): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  return jsonOk({ products: await products.adminListProducts() });
}

export async function handleAdminProductCreate(request: Request): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  const p = productSchema.safeParse(await readJson(request));
  if (!p.success) return bad();
  return respond(await products.adminCreateProduct(toInput(p.data)), 201);
}

export async function handleAdminProductUpdate(request: Request, ctx: Ctx): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  const p = productSchema.safeParse(await readJson(request));
  const id = (await ctx.params).id;
  if (!p.success || !id) return bad();
  return respond(await products.adminUpdateProduct(id, toInput(p.data)));
}

export async function handleAdminProductVerify(request: Request, ctx: Ctx): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  const p = z.object({ to: z.enum(['VERIFIED', 'UNVERIFIED', 'WITHDRAWN']) }).strict().safeParse(await readJson(request));
  const id = (await ctx.params).id;
  if (!p.success || !id) return bad();
  return respond(await products.adminSetVerification(id, p.data.to, a.id));
}

export async function handleAdminProductActive(request: Request, ctx: Ctx): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  const p = z.object({ isActive: z.boolean() }).strict().safeParse(await readJson(request));
  const id = (await ctx.params).id;
  if (!p.success || !id) return bad();
  return respond(await products.adminSetActive(id, p.data.isActive));
}

export async function handleAdminProductDelete(request: Request, ctx: Ctx): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  const id = (await ctx.params).id;
  if (!id) return bad();
  return respond(await products.adminDeleteProduct(id));
}

const packSchema = z
  .object({
    packType: z.string().min(1).max(16),
    quantity: z.number().positive().max(1_000_000),
    unit: z.string().min(1).max(12),
    packLabel: z.string().max(120).nullable().optional(),
    sortOrder: z.number().int().min(0).max(1000).optional(),
    isActive: z.boolean().optional(),
  })
  .strict();

export async function handleAdminPackSave(request: Request, ctx: Ctx): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  const p = packSchema.safeParse(await readJson(request));
  const { id, packId } = await ctx.params;
  if (!p.success || !id) return bad();
  const d = p.data;
  return respond(await products.adminSavePack(id, { packType: d.packType, quantity: d.quantity, unit: d.unit, packLabel: d.packLabel ?? null, ...(d.sortOrder !== undefined ? { sortOrder: d.sortOrder } : {}), ...(d.isActive !== undefined ? { isActive: d.isActive } : {}) }, packId), packId ? 200 : 201);
}

export async function handleAdminPackDelete(request: Request, ctx: Ctx): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  const { packId } = await ctx.params;
  if (!packId) return bad();
  return respond(await products.adminDeletePack(packId));
}

export async function handleAdminPriceAdd(request: Request, ctx: Ctx): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  const p = z
    .object({ amountBdt: z.number().positive().max(10_000_000), effectiveFromKey: dateKey, priceKind: z.enum(['MRP', 'TRADE']).optional(), source: z.string().max(160).nullable().optional(), note: z.string().max(500).nullable().optional() })
    .strict()
    .safeParse(await readJson(request));
  const { packId } = await ctx.params;
  if (!p.success || !packId) return bad();
  return respond(await products.adminAddPrice(packId, { amountBdt: p.data.amountBdt, effectiveFromKey: p.data.effectiveFromKey as never, ...(p.data.priceKind ? { priceKind: p.data.priceKind } : {}), source: p.data.source ?? null, note: p.data.note ?? null }, a.id), 201);
}

export async function handleAdminBulkPrices(request: Request): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  const p = z.object({ csv: z.string().min(1).max(600_000), dryRun: z.boolean().default(true) }).strict().safeParse(await readJson(request));
  if (!p.success) return bad();
  return respond(await products.adminBulkPrices(p.data.csv, a.id, { dryRun: p.data.dryRun }));
}

/** Live preview for the dose editor: runs the REAL dose rules for a list of weights. Nothing is saved. */
export async function handleAdminDosePreview(request: Request): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  const p = z.object({ spec: doseSpecSchema, weights: z.array(z.number().positive().max(5000)).min(1).max(40) }).strict().safeParse(await readJson(request));
  if (!p.success) return bad();
  const spec = p.data.spec as unknown as DoseSpec;
  const issues = validateDoseSpec(spec);
  const rows = p.data.weights.map((w) => {
    const d = computeDose(spec, w);
    return d.ok ? { weightKg: w, ok: true as const, amountBn: d.amountBn, basisBn: d.basisBn } : { weightKg: w, ok: false as const, messageBn: d.messageBn };
  });
  return jsonOk({ issues, rows });
}
