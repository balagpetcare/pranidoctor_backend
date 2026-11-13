/** HTTP adapter for deworming products — admin only (label dose, withdrawal, registration, verification). */
import { z } from 'zod';

import { requireAdminApiActor } from '../../../legacy/web/lib/admin-auth/api-guard.js';
import { jsonError, jsonOk } from '../../../legacy/web/lib/api-response.js';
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
  })
  .strict();

const toInput = (d: z.infer<typeof productSchema>): products.DewormProductInput => ({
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
});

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
