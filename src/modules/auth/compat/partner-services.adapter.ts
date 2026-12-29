import { z } from 'zod';

import { requireAdminPanelApiAccess, requireAdminApiActor } from '../../../legacy/web/lib/admin-auth/api-guard.js';
import { jsonError, jsonOk } from '../../../legacy/web/lib/api-response.js';
import { OfferingApproval, ProviderKind, ProviderServiceMode } from '../../../generated/prisma/index.js';
import { requirePartnerUser } from '../../partner-auth/partner-guard.js';
import { guardRequestBody } from '../../contact-guard/http.js';
import {
  addCatalogOffering,
  addCustomOffering,
  deleteOffering,
  getServiceSetup,
  saveClinic,
  splitGroupOffering,
  updateFees,
  type ServiceResult,
} from '../../partner-auth/partner-services.service.js';
import {
  adminCreateCatalogItem,
  adminDecideOffering,
  adminListCatalog,
  adminListOfferings,
  adminUpdateCatalogItem,
} from '../../partner-auth/service-catalog.admin.service.js';
import { BOOKING_SPECIES } from '../../service-flow/policy.rules.js';
import { descriptionPlainForGuard } from '../../partner-auth/rich-description.rules.js';

async function readJson(request: Request): Promise<{ ok: true; json: unknown } | { ok: false; res: Response }> {
  try {
    return { ok: true, json: await request.json() };
  } catch {
    return { ok: false, res: jsonError('INVALID_JSON', 'Invalid JSON', 400) };
  }
}

function fromResult<T>(r: ServiceResult<T>): Response {
  return r.ok ? jsonOk(r.data ?? { done: true }) : jsonError(r.code, r.message, r.httpStatus);
}

const SPECIES = z.enum(['cattle_goat', 'poultry_duck', 'pet']);
/** Exact species of a doctor's gig, plus the group codes other roles still use. */
const OFFERING_SPECIES = z.enum(['cattle_goat', 'poultry_duck', 'pet', ...BOOKING_SPECIES]);
const BOOKING_MODES = z.array(z.enum(['SCHEDULED', 'INSTANT'])).min(1).max(2);
const mode = z.nativeEnum(ProviderServiceMode);

const addSchema = z.union([
  z
    .object({
      catalogId: z.string().trim().min(1).max(64),
      priceBdt: z.number().finite().min(0).max(1_000_000),
      instantPriceBdt: z.number().finite().positive().max(1_000_000).optional(),
      species: OFFERING_SPECIES.optional(),
      bookingModes: BOOKING_MODES.optional(),
      durationMinutes: z.number().int().min(5).max(1440).optional(),
      description: z.string().trim().max(24000).nullable().optional(),
      includes: z.array(z.string().trim().min(1).max(80)).max(10).optional(),
      isActive: z.boolean().default(true),
    })
    .strict(),
  z
    .object({
      title: z.string().trim().min(3).max(120),
      description: z.string().trim().max(24000).optional(),
      mode,
      priceBdt: z.number().finite().min(0).max(1_000_000),
      durationMinutes: z.number().int().min(5).max(1440).optional(),
      species: z.array(OFFERING_SPECIES).min(1).max(3),
    })
    .strict(),
]);

const feesSchema = z
  .object({
    onlineFeeBdt: z.number().finite().min(0).nullable().optional(),
    emergencyFeeBdt: z.number().finite().min(0).nullable().optional(),
    visitFeeBdt: z.number().finite().min(0).nullable().optional(),
    acceptsOnlineConsultation: z.boolean().optional(),
    acceptsEmergency: z.boolean().optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0);

/** GET /api/mobile/partner/services */
export async function handleGetServices(request: Request): Promise<Response> {
  const auth = await requirePartnerUser(request);
  if (!auth.ok) return auth.response;
  return fromResult(await getServiceSetup(auth.userId));
}

/** POST /api/mobile/partner/services — from catalog ({catalogId, priceBdt}) or custom (needs approval). */
export async function handleAddService(request: Request): Promise<Response> {
  const auth = await requirePartnerUser(request);
  if (!auth.ok) return auth.response;
  const body = await readJson(request);
  if (!body.ok) return body.res;
  const rawBody = (body.json ?? {}) as Record<string, unknown>;
  const blocked = await guardRequestBody(auth.userId, 'PARTNER_SERVICE', {
    service: { ...rawBody, description: descriptionPlainForGuard(rawBody['description']) },
  });
  if (blocked) return blocked;
  const parsed = addSchema.safeParse(body.json);
  if (!parsed.success) return jsonError('VALIDATION_ERROR', 'তথ্য সঠিক নয়', 422);
  const d = parsed.data;
  const r =
    'catalogId' in d
      ? await addCatalogOffering(auth.userId, d)
      : await addCustomOffering(auth.userId, d);
  if (!r.ok) return fromResult(r);
  return fromResult(await getServiceSetup(auth.userId));
}

/** DELETE /api/mobile/partner/services/:id */
export async function handleDeleteService(
  request: Request,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  const auth = await requirePartnerUser(request);
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;
  const r = await deleteOffering(auth.userId, id);
  if (!r.ok) return fromResult(r);
  return fromResult(await getServiceSetup(auth.userId));
}

const splitSchema = z
  .object({ species: z.array(z.string().trim().min(1)).min(1).max(40) })
  .strict();

/** POST /api/mobile/partner/services/:id/split-group — split a legacy group-code offering into fine-grained species. */
export async function handleSplitGroupOffering(
  request: Request,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  const auth = await requirePartnerUser(request);
  if (!auth.ok) return auth.response;
  const body = await readJson(request);
  if (!body.ok) return body.res;
  const parsed = splitSchema.safeParse(body.json);
  if (!parsed.success) return jsonError('VALIDATION_ERROR', 'তথ্য সঠিক নয়', 422);
  const { id } = await ctx.params;
  const r = await splitGroupOffering(auth.userId, id, parsed.data.species);
  if (!r.ok) return fromResult(r);
  return fromResult(await getServiceSetup(auth.userId));
}

/** PUT /api/mobile/partner/doctor/fees */
export async function handlePutFees(request: Request): Promise<Response> {
  const auth = await requirePartnerUser(request);
  if (!auth.ok) return auth.response;
  const body = await readJson(request);
  if (!body.ok) return body.res;
  const parsed = feesSchema.safeParse(body.json);
  if (!parsed.success) return jsonError('VALIDATION_ERROR', 'ফি সঠিক নয়', 422);
  const r = await updateFees(auth.userId, parsed.data);
  if (!r.ok) return fromResult(r);
  return fromResult(await getServiceSetup(auth.userId));
}

const clinicSchema = z.object({
  name: z.string().trim().max(120).nullable(),
  address: z.string().trim().min(5).max(300),
}).strict();

/** PUT /api/mobile/partner/clinic — the chamber where patients come for clinic services. */
export async function handlePutClinic(request: Request): Promise<Response> {
  const auth = await requirePartnerUser(request);
  if (!auth.ok) return auth.response;
  const body = await readJson(request);
  if (!body.ok) return body.res;
  const parsed = clinicSchema.safeParse(body.json);
  if (!parsed.success) return jsonError('VALIDATION_ERROR', 'চেম্বারের পূর্ণ ঠিকানা লিখুন।', 422);
  const blocked = await guardRequestBody(auth.userId, 'PARTNER_SERVICE', { clinic: parsed.data });
  if (blocked) return blocked;
  const r = await saveClinic(auth.userId, parsed.data);
  if (!r.ok) return fromResult(r);
  return fromResult(await getServiceSetup(auth.userId));
}

// ---------------- admin ----------------

const catalogSchema = z
  .object({
    key: z.string().trim().min(3).max(60).regex(/^[a-z0-9_]+$/),
    titleBn: z.string().trim().min(2).max(120),
    description: z.string().trim().max(500).nullable().optional(),
    category: z.enum(['CONSULTATION', 'SURGERY', 'TREATMENT', 'VACCINATION', 'DEWORMING', 'FIELD']),
    providerKinds: z.array(z.nativeEnum(ProviderKind)).min(1),
    species: z.array(SPECIES).min(1),
    mode,
    minPriceBdt: z.number().finite().min(0).nullable().optional(),
    maxPriceBdt: z.number().finite().min(0).nullable().optional(),
    suggestedDurationMinutes: z.number().int().min(5).max(1440).nullable().optional(),
    isActive: z.boolean().default(true),
    sortOrder: z.number().int().min(0).max(100000).default(0),
  })
  .strict();

/** GET/POST /api/admin/service-catalog */
export async function handleAdminCatalogList(request: Request): Promise<Response> {
  const authError = await requireAdminPanelApiAccess(request);
  if (authError) return authError;
  return jsonOk({ items: await adminListCatalog() });
}

export async function handleAdminCatalogCreate(request: Request): Promise<Response> {
  const authError = await requireAdminPanelApiAccess(request);
  if (authError) return authError;
  const body = await readJson(request);
  if (!body.ok) return body.res;
  const parsed = catalogSchema.safeParse(body.json);
  if (!parsed.success) return jsonError('VALIDATION_ERROR', 'তথ্য সঠিক নয়', 422);
  const r = await adminCreateCatalogItem(parsed.data);
  return r.ok ? jsonOk({ done: true }, { status: 201 }) : jsonError(r.code, r.message, r.httpStatus);
}

/** PATCH /api/admin/service-catalog/:id */
export async function handleAdminCatalogUpdate(
  request: Request,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  const authError = await requireAdminPanelApiAccess(request);
  if (authError) return authError;
  const body = await readJson(request);
  if (!body.ok) return body.res;
  const parsed = catalogSchema.partial().safeParse(body.json);
  if (!parsed.success) return jsonError('VALIDATION_ERROR', 'তথ্য সঠিক নয়', 422);
  const { id } = await ctx.params;
  const r = await adminUpdateCatalogItem(id, parsed.data);
  return r.ok ? jsonOk({ done: true }) : jsonError(r.code, r.message, r.httpStatus);
}

/** GET /api/admin/provider-offerings?approval=PENDING */
export async function handleAdminOfferingsList(request: Request): Promise<Response> {
  const authError = await requireAdminPanelApiAccess(request);
  if (authError) return authError;
  const url = new URL(request.url);
  const approval = z.nativeEnum(OfferingApproval).catch(OfferingApproval.PENDING).parse(url.searchParams.get('approval') ?? undefined);
  const limit = z.coerce.number().int().min(1).max(100).catch(20).parse(url.searchParams.get('limit') ?? undefined);
  const offset = z.coerce.number().int().min(0).catch(0).parse(url.searchParams.get('offset') ?? undefined);
  const rawKind = url.searchParams.get('kind');
  const kind = rawKind ? z.nativeEnum(ProviderKind).safeParse(rawKind) : null;
  if (kind && !kind.success) return jsonError('VALIDATION_ERROR', 'Invalid provider kind', 422);
  return jsonOk(await adminListOfferings(approval, limit, offset, kind?.success ? kind.data : undefined));
}

/** POST /api/admin/provider-offerings/:id/decision */
export async function handleAdminOfferingDecision(
  request: Request,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  const auth = await requireAdminApiActor(request);
  if (!auth.ok) return auth.response;
  if (auth.actor.role !== 'ADMIN' && auth.actor.role !== 'SUPER_ADMIN') return jsonError('FORBIDDEN', 'অনুমতি নেই।', 403);
  const body = await readJson(request);
  if (!body.ok) return body.res;
  const parsed = z
    .object({ action: z.enum(['approve', 'reject']), note: z.string().trim().max(500).optional() })
    .strict()
    .safeParse(body.json);
  if (!parsed.success) return jsonError('VALIDATION_ERROR', 'তথ্য সঠিক নয়', 422);
  if (parsed.data.action === 'reject' && !parsed.data.note) {
    return jsonError('NOTE_REQUIRED', 'প্রত্যাখ্যানের কারণ লিখুন।', 422);
  }
  const { id } = await ctx.params;
  const r = await adminDecideOffering(id, parsed.data.action, parsed.data.note, auth.actor.id);
  return r.ok ? jsonOk({ done: true }) : jsonError(r.code, r.message, r.httpStatus);
}
