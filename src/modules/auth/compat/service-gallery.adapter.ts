import { z } from 'zod';

import { requireAdminPanelApiAccess, requireAdminApiActor } from '../../../legacy/web/lib/admin-auth/api-guard.js';
import { jsonError, jsonOk } from '../../../legacy/web/lib/api-response.js';
import { requireMobileCustomer } from '../../../legacy/web/lib/mobile-auth/guard.js';
import { publicMobileAssetBaseUrl } from '../../../legacy/web/lib/mobile-api/public-base-url.js';
import { OfferingApproval, ProviderKind, ProviderServiceMode, ReviewStatus } from '../../../generated/prisma/index.js';
import {
  adminDeleteImage,
  adminDeleteOffering,
  adminGetOffering,
  adminListAllOfferings,
  adminUpdateOffering,
} from '../../partner-auth/service-admin.service.js';
import { requirePartnerUser } from '../../partner-auth/partner-guard.js';
import { getServiceSetup, updateOffering, type ServiceResult } from '../../partner-auth/partner-services.service.js';
import {
  addOfferingImage,
  replaceOfferingImage,
  linkOfferingImage,
  adminDecideEdit,
  adminDecideImage,
  adminListPendingEdits,
  adminListPendingImages,
  adminListReviews,
  adminSetReviewStatus,
  createReview,
  deleteOfferingImage,
  editOfferingText,
  getPublicOffering,
  listMyOfferingReviews,
  listPublicReviews,
  replyToReview,
  reviewStateForCustomer,
  setCoverImage,
} from '../../partner-auth/service-gallery.service.js';
import { guardRequestBody } from '../../contact-guard/http.js';
import { descriptionPlainForGuard } from '../../partner-auth/rich-description.rules.js';

type IdCtx = { params: Promise<{ id: string }> };
type IdImageCtx = { params: Promise<{ id: string; imageId: string }> };

function fromResult<T>(r: ServiceResult<T>): Response {
  return r.ok ? jsonOk(r.data ?? { done: true }) : jsonError(r.code, r.message, r.httpStatus);
}

async function readJson(request: Request): Promise<{ ok: true; json: unknown } | { ok: false; res: Response }> {
  try {
    return { ok: true, json: await request.json() };
  } catch {
    return { ok: false, res: jsonError('INVALID_JSON', 'Invalid JSON', 400) };
  }
}

const paging = z.object({
  limit: z.coerce.number().int().min(1).max(50).catch(10),
  offset: z.coerce.number().int().min(0).catch(0),
});
const pageOf = (request: Request) => {
  const u = new URL(request.url);
  return paging.parse({ limit: u.searchParams.get('limit') ?? undefined, offset: u.searchParams.get('offset') ?? undefined });
};

// ─────────── provider: edit service (price/active/duration + reviewed wording) ───────────

const patchSchema = z
  .object({
    priceBdt: z.number().finite().min(0).max(1_000_000).optional(),
    instantPriceBdt: z.number().finite().positive().max(1_000_000).optional(),
    durationMinutes: z.number().int().min(5).max(1440).optional(),
    isActive: z.boolean().optional(),
    bookingModes: z.array(z.enum(['SCHEDULED', 'INSTANT'])).min(1).max(2).optional(),
    title: z.string().trim().min(3).max(120).optional(),
    description: z.string().trim().max(24000).nullable().optional(),
    includes: z.array(z.string().trim().min(1).max(80)).max(10).optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0);

/** PATCH /api/mobile/partner/services/:id — numbers apply now, wording goes to the admin first. */
export async function handlePatchServiceV2(request: Request, ctx: IdCtx): Promise<Response> {
  const auth = await requirePartnerUser(request);
  if (!auth.ok) return auth.response;
  const body = await readJson(request);
  if (!body.ok) return body.res;
  const parsed = patchSchema.safeParse(body.json);
  if (!parsed.success) return jsonError('VALIDATION_ERROR', 'তথ্য সঠিক নয়', 422);
  const { id } = await ctx.params;
  const { priceBdt, instantPriceBdt, durationMinutes, isActive, bookingModes, title, description, includes } = parsed.data;
  if (title !== undefined || description !== undefined || includes !== undefined) {
    const blocked = await guardRequestBody(auth.userId, 'PARTNER_SERVICE', {
      title,
      description: descriptionPlainForGuard(description),
      includes,
    }, { entityType: 'ProviderServiceOffering', entityId: id });
    if (blocked) return blocked;
  }

  if (priceBdt !== undefined || instantPriceBdt !== undefined || durationMinutes !== undefined || isActive !== undefined || bookingModes !== undefined) {
    const r = await updateOffering(auth.userId, id, { priceBdt, instantPriceBdt, durationMinutes, isActive, bookingModes });
    if (!r.ok) return fromResult(r);
  }
  let pendingReview = false;
  if (title !== undefined || description !== undefined || includes !== undefined) {
    const r = await editOfferingText(auth.userId, id, { title, description, includes });
    if (!r.ok) return fromResult(r);
    pendingReview = r.data.pendingReview;
  }
  const setup = await getServiceSetup(auth.userId);
  if (!setup.ok) return fromResult(setup);
  return jsonOk({ ...setup.data, pendingReview });
}

// ─────────── provider: gallery ───────────

/** POST /api/mobile/partner/services/:id/images (multipart: file) */
export async function handleAddImage(request: Request, ctx: IdCtx): Promise<Response> {
  const auth = await requirePartnerUser(request);
  if (!auth.ok) return auth.response;

  // Central Media System path: the file is already stored (init -> upload -> complete); link it.
  if ((request.headers.get('content-type') ?? '').toLowerCase().startsWith('application/json')) {
    const body = await readJson(request);
    if (!body.ok) return body.res;
    const parsed = z.object({ uploadedFileId: z.string().trim().min(1).max(64) }).strict().safeParse(body.json);
    if (!parsed.success) return jsonError('VALIDATION_ERROR', 'uploadedFileId প্রয়োজন', 422);
    const { id } = await ctx.params;
    const linked = await linkOfferingImage({ userId: auth.userId, offeringId: id, uploadedFileId: parsed.data.uploadedFileId });
    if (!linked.ok) return fromResult(linked);
    return jsonOk({ images: linked.data }, { status: 201 });
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return jsonError('INVALID_BODY', 'multipart/form-data প্রয়োজন', 400);
  }
  const file = form.get('file');
  if (!(file instanceof File)) return jsonError('VALIDATION_ERROR', 'ছবি (file) প্রয়োজন', 422);
  const { id } = await ctx.params;
  const r = await addOfferingImage({
    userId: auth.userId,
    offeringId: id,
    file: { buffer: Buffer.from(await file.arrayBuffer()), name: file.name || 'photo.jpg', mime: file.type || null },
    appBaseUrl: publicMobileAssetBaseUrl(request),
  });
  if (!r.ok) return fromResult(r);
  return jsonOk({ images: r.data }, { status: 201 });
}

/** PATCH /api/mobile/partner/services/:id/images/:imageId (multipart file) */
export async function handleReplaceImage(request: Request, ctx: IdImageCtx): Promise<Response> {
  const auth = await requirePartnerUser(request);
  if (!auth.ok) return auth.response;
  let form: FormData;
  try { form = await request.formData(); }
  catch { return jsonError('INVALID_BODY', 'multipart/form-data প্রয়োজন', 400); }
  const file = form.get('file');
  if (!(file instanceof File)) return jsonError('VALIDATION_ERROR', 'ছবি (file) প্রয়োজন', 422);
  if (file.size > 8 * 1024 * 1024) return jsonError('FILE_TOO_LARGE', 'ছবি অনেক বড়।', 413);
  const { id, imageId } = await ctx.params;
  const r = await replaceOfferingImage({
    userId: auth.userId, offeringId: id, imageId,
    file: { buffer: Buffer.from(await file.arrayBuffer()), name: file.name, mime: file.type || null },
    appBaseUrl: publicMobileAssetBaseUrl(request),
  });
  return r.ok ? jsonOk({ images: r.data }) : fromResult(r);
}

export async function handleDeleteImage(request: Request, ctx: IdImageCtx): Promise<Response> {
  const auth = await requirePartnerUser(request);
  if (!auth.ok) return auth.response;
  const { id, imageId } = await ctx.params;
  const r = await deleteOfferingImage(auth.userId, id, imageId);
  return r.ok ? jsonOk({ images: r.data }) : fromResult(r);
}

export async function handleSetCover(request: Request, ctx: IdImageCtx): Promise<Response> {
  const auth = await requirePartnerUser(request);
  if (!auth.ok) return auth.response;
  const { id, imageId } = await ctx.params;
  const r = await setCoverImage(auth.userId, id, imageId);
  return r.ok ? jsonOk({ images: r.data }) : fromResult(r);
}

// ─────────── provider: reviews on my service ───────────

export async function handleMyServiceReviews(request: Request, ctx: IdCtx): Promise<Response> {
  const auth = await requirePartnerUser(request);
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;
  const { limit, offset } = pageOf(request);
  return fromResult(await listMyOfferingReviews(auth.userId, id, limit, offset));
}

export async function handleReplyReview(request: Request, ctx: IdCtx): Promise<Response> {
  const auth = await requirePartnerUser(request);
  if (!auth.ok) return auth.response;
  const body = await readJson(request);
  if (!body.ok) return body.res;
  const parsed = z.object({ reply: z.string().trim().min(2).max(500) }).strict().safeParse(body.json);
  if (!parsed.success) return jsonError('VALIDATION_ERROR', 'উত্তর ২ থেকে ৫০০ অক্ষরের হতে হবে', 422);
  const { id } = await ctx.params;
  return fromResult(await replyToReview(auth.userId, id, parsed.data.reply));
}

// ─────────── customer: public service detail + reviews + rate ───────────

/** GET /api/mobile/providers/offerings/:id (public) */
export async function handlePublicOffering(_request: Request, ctx: IdCtx): Promise<Response> {
  const { id } = await ctx.params;
  const offering = await getPublicOffering(id);
  return offering ? jsonOk({ offering }) : jsonError('NOT_FOUND', 'সেবা পাওয়া যায়নি।', 404);
}

/** GET /api/mobile/providers/offerings/:id/reviews (public) */
export async function handlePublicReviews(request: Request, ctx: IdCtx): Promise<Response> {
  const { id } = await ctx.params;
  const { limit, offset } = pageOf(request);
  return jsonOk(await listPublicReviews(id, limit, offset));
}

/** GET /api/mobile/service-requests/:id/review */
export async function handleReviewState(request: Request, ctx: IdCtx): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;
  return fromResult(await reviewStateForCustomer(auth.ctx.customerProfileId, id));
}

const reviewSchema = z
  .object({
    rating: z.number().int().min(1).max(5),
    tags: z.array(z.string().max(40)).max(5).optional(),
    comment: z.string().trim().max(1000).optional(),
  })
  .strict();

/** POST /api/mobile/service-requests/:id/review */
export async function handleCreateReview(request: Request, ctx: IdCtx): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const body = await readJson(request);
  if (!body.ok) return body.res;
  const parsed = reviewSchema.safeParse(body.json);
  if (!parsed.success) return jsonError('VALIDATION_ERROR', 'রেটিং সঠিক নয়', 422);
  const { id } = await ctx.params;
  const r = await createReview(auth.ctx.customerProfileId, id, parsed.data);
  return r.ok ? jsonOk({ done: true }, { status: 201 }) : fromResult(r);
}

// ─────────── admin ───────────

const decisionSchema = z
  .object({ action: z.enum(['approve', 'reject']), note: z.string().trim().max(500).optional() })
  .strict()
  .refine((v) => v.action === 'approve' || Boolean(v.note), { message: 'note required' });

async function adminGuard(request: Request): Promise<Response | null> {
  return (await requireAdminPanelApiAccess(request)) ?? null;
}

async function reviewer(request: Request): Promise<string | Response> {
  const auth = await requireAdminApiActor(request);
  if (!auth.ok) return auth.response;
  if (auth.actor.role !== 'ADMIN' && auth.actor.role !== 'SUPER_ADMIN') return jsonError('FORBIDDEN', 'অনুমতি নেই।', 403);
  return auth.actor.id;
}

const adminPaging = z.object({
  limit: z.coerce.number().int().min(1).max(100).catch(20),
  offset: z.coerce.number().int().min(0).catch(0),
});
const adminPage = (request: Request) => {
  const u = new URL(request.url);
  return adminPaging.parse({ limit: u.searchParams.get('limit') ?? undefined, offset: u.searchParams.get('offset') ?? undefined });
};

export async function handleAdminPendingEdits(request: Request): Promise<Response> {
  const denied = await adminGuard(request);
  if (denied) return denied;
  const { limit, offset } = adminPage(request);
  return jsonOk(await adminListPendingEdits(limit, offset));
}

export async function handleAdminDecideEdit(request: Request, ctx: IdCtx): Promise<Response> {
  const actor = await reviewer(request);
  if (actor instanceof globalThis.Response) return actor;
  const body = await readJson(request);
  if (!body.ok) return body.res;
  const parsed = decisionSchema.safeParse(body.json);
  if (!parsed.success) return jsonError('VALIDATION_ERROR', 'প্রত্যাখ্যানের কারণ লিখুন।', 422);
  const { id } = await ctx.params;
  const r = await adminDecideEdit(id, parsed.data.action, parsed.data.note, actor);
  return r.ok ? jsonOk({ done: true }) : jsonError(r.code, r.message, r.httpStatus);
}

export async function handleAdminPendingImages(request: Request): Promise<Response> {
  const denied = await adminGuard(request);
  if (denied) return denied;
  const { limit, offset } = adminPage(request);
  return jsonOk(await adminListPendingImages(limit, offset));
}

export async function handleAdminDecideImage(request: Request, ctx: IdCtx): Promise<Response> {
  const actor = await reviewer(request);
  if (actor instanceof globalThis.Response) return actor;
  const body = await readJson(request);
  if (!body.ok) return body.res;
  const parsed = decisionSchema.safeParse(body.json);
  if (!parsed.success) return jsonError('VALIDATION_ERROR', 'প্রত্যাখ্যানের কারণ লিখুন।', 422);
  const { id } = await ctx.params;
  const r = await adminDecideImage(id, parsed.data.action, parsed.data.note, actor);
  return r.ok ? jsonOk({ done: true }) : jsonError(r.code, r.message, r.httpStatus);
}

export async function handleAdminListReviews(request: Request): Promise<Response> {
  const denied = await adminGuard(request);
  if (denied) return denied;
  const u = new URL(request.url);
  const status = z.enum(['APPROVED', 'HIDDEN']).catch('APPROVED').parse(u.searchParams.get('status') ?? undefined);
  const { limit, offset } = adminPage(request);
  return jsonOk(await adminListReviews(ReviewStatus[status], limit, offset));
}

export async function handleAdminReviewStatus(request: Request, ctx: IdCtx): Promise<Response> {
  const denied = await adminGuard(request);
  if (denied) return denied;
  const body = await readJson(request);
  if (!body.ok) return body.res;
  const parsed = z.object({ status: z.enum(['APPROVED', 'HIDDEN']) }).strict().safeParse(body.json);
  if (!parsed.success) return jsonError('VALIDATION_ERROR', 'অবস্থা সঠিক নয়', 422);
  const { id } = await ctx.params;
  const r = await adminSetReviewStatus(id, parsed.data.status);
  return r.ok ? jsonOk({ done: true }) : jsonError(r.code, r.message, r.httpStatus);
}

// ─────────── admin: unified service monitor ───────────

const listQuery = z.object({
  kind: z.nativeEnum(ProviderKind).optional().catch(undefined),
  approval: z.nativeEnum(OfferingApproval).optional().catch(undefined),
  attention: z.enum(['1', '0']).optional().catch(undefined),
  active: z.enum(['1', '0']).optional().catch(undefined),
  mode: z.nativeEnum(ProviderServiceMode).optional().catch(undefined),
  providerId: z.string().trim().max(80).optional().catch(undefined),
  species: z.string().trim().max(40).optional().catch(undefined),
  q: z.string().trim().max(80).optional().catch(undefined),
});

/** GET /api/admin/services?kind=&approval=&attention=1&active=1&q= */
export async function handleAdminServicesList(request: Request): Promise<Response> {
  const denied = await adminGuard(request);
  if (denied) return denied;
  const u = new URL(request.url);
  const q = listQuery.parse({
    kind: u.searchParams.get('kind') ?? undefined,
    approval: u.searchParams.get('approval') ?? undefined,
    attention: u.searchParams.get('attention') ?? undefined,
    active: u.searchParams.get('active') ?? undefined,
    mode: u.searchParams.get('mode') ?? undefined,
    providerId: u.searchParams.get('providerId') ?? undefined,
    species: u.searchParams.get('species') ?? undefined,
    q: u.searchParams.get('q') ?? undefined,
  });
  const { limit, offset } = adminPage(request);
  return jsonOk(
    await adminListAllOfferings({
      kind: q.kind,
      approval: q.approval,
      attention: q.attention === '1' ? true : undefined,
      active: q.active === undefined ? undefined : q.active === '1',
      mode: q.mode,
      providerId: q.providerId || undefined,
      species: q.species || undefined,
      q: q.q || undefined,
      limit,
      offset,
    }),
  );
}

/** GET /api/admin/services/:id */
export async function handleAdminServiceGet(request: Request, ctx: IdCtx): Promise<Response> {
  const denied = await adminGuard(request);
  if (denied) return denied;
  const { id } = await ctx.params;
  const row = await adminGetOffering(id);
  return row ? jsonOk(row) : jsonError('NOT_FOUND', 'সেবা পাওয়া যায়নি।', 404);
}

const adminPatchSchema = z
  .object({
    title: z.string().trim().min(3).max(120).optional(),
    description: z.string().trim().max(24000).nullable().optional(),
    includes: z.array(z.string().trim().min(1).max(80)).max(10).optional(),
    priceBdt: z.number().finite().min(0).max(1_000_000).optional(),
    instantPriceBdt: z.number().finite().min(1).max(1_000_000).nullable().optional(),
    durationMinutes: z.number().int().min(5).max(1440).nullable().optional(),
    mode: z.nativeEnum(ProviderServiceMode).optional(),
    isActive: z.boolean().optional(),
    adminHidden: z.boolean().optional(),
    moderationNote: z.string().trim().min(1).max(500).optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).some(key => key !== 'moderationNote'), { message: 'empty' });

/** PATCH /api/admin/services/:id — applies immediately. */
export async function handleAdminServicePatch(request: Request, ctx: IdCtx): Promise<Response> {
  const actor = await reviewer(request);
  if (actor instanceof globalThis.Response) return actor;
  const body = await readJson(request);
  if (!body.ok) return body.res;
  const parsed = adminPatchSchema.safeParse(body.json);
  if (!parsed.success) return jsonError('VALIDATION_ERROR', 'তথ্য সঠিক নয়', 422);
  const { id } = await ctx.params;
  const { moderationNote, ...patch } = parsed.data;
  const r = await adminUpdateOffering(id, patch, actor, moderationNote);
  return r.ok ? jsonOk({ done: true }) : jsonError(r.code, r.message, r.httpStatus);
}

/** DELETE /api/admin/services/:id — archives when bookings exist, otherwise removes. */
export async function handleAdminServiceDelete(request: Request, ctx: IdCtx): Promise<Response> {
  const denied = await adminGuard(request);
  if (denied) return denied;
  const { id } = await ctx.params;
  const r = await adminDeleteOffering(id);
  return r.ok ? jsonOk({ done: true, archived: r.archived === true }) : jsonError(r.code, r.message, r.httpStatus);
}

/** DELETE /api/admin/service-media/images/:id */
export async function handleAdminImageDelete(request: Request, ctx: IdCtx): Promise<Response> {
  const denied = await adminGuard(request);
  if (denied) return denied;
  const { id } = await ctx.params;
  const r = await adminDeleteImage(id);
  return r.ok ? jsonOk({ done: true }) : jsonError(r.code, r.message, r.httpStatus);
}
