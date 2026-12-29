import { z } from 'zod';

import { ProviderKind, ProviderServiceMode } from '../../../generated/prisma/index.js';
import { requireAdminApiActor } from '../../../legacy/web/lib/admin-auth/api-guard.js';
import { jsonError, jsonOk } from '../../../legacy/web/lib/api-response.js';
import { publicMobileAssetBaseUrl } from '../../../legacy/web/lib/mobile-api/public-base-url.js';
import { MediaError, mediaErrorStatus } from '../../media/core/media.errors.js';
import { getMediaService } from '../../media/media.module.js';
import {
  adminAddCatalogImage,
  adminAttachCatalogVideo,
  adminBulkCatalog,
  adminCreateCatalogItem,
  adminCreateCategory,
  adminDeleteCatalogItem,
  adminDeleteCatalogMedia,
  adminDeleteCategory,
  adminDuplicateCatalogItem,
  adminGetCatalogItem,
  adminListCatalogItems,
  adminListCategories,
  adminRestoreCatalogItem,
  adminSetCatalogCover,
  adminUpdateCatalogItem,
  adminUpdateCategory,
  type AdminResultLike,
} from '../../partner-auth/catalog-admin.service.js';
import { MAX_SERVICE_VIDEO_BYTES } from '../../partner-auth/service-catalog.rules.js';
import {
  adminDecideVideo,
  adminDeleteOfferingVideo,
  adminListPendingVideos,
  adminPreview,
} from '../../partner-auth/service-video.service.js';

type Ctx<P> = { params: Promise<P> };

async function admin(request: Request): Promise<{ id: string } | Response> {
  const a = await requireAdminApiActor(request);
  return a.ok ? { id: a.actor.id } : a.response;
}

async function readJson(request: Request): Promise<{ ok: true; json: unknown } | { ok: false; res: Response }> {
  try {
    return { ok: true, json: await request.json() };
  } catch {
    return { ok: false, res: jsonError('INVALID_JSON', 'Invalid JSON', 400) };
  }
}

function done(r: AdminResultLike, extra?: Record<string, unknown>): Response {
  return r.ok ? jsonOk({ done: true, ...extra }) : jsonError(r.code, r.message, r.httpStatus);
}

const page = (request: Request, max = 100) => {
  const u = new URL(request.url);
  return z
    .object({ limit: z.coerce.number().int().min(1).max(max).catch(20), offset: z.coerce.number().int().min(0).catch(0) })
    .parse({ limit: u.searchParams.get('limit') ?? undefined, offset: u.searchParams.get('offset') ?? undefined });
};

// ───────────── categories ─────────────

const categoryBase = {
  nameBn: z.string().trim().min(2).max(80),
  key: z.string().trim().max(64).optional(),
  description: z.string().trim().max(300).nullable().optional(),
  icon: z.string().trim().max(40).nullable().optional(),
  parentId: z.string().trim().min(1).max(64).nullable().optional(),
  speciesTrack: z.enum(['cattle_goat', 'poultry_duck', 'pet']).nullable().optional(),
  isActive: z.boolean().optional(),
  sortOrder: z.number().int().min(0).max(100000).optional(),
};

export async function handleCategoriesList(request: Request): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  return jsonOk({ categories: await adminListCategories() });
}

export async function handleCategoryCreate(request: Request): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  const body = await readJson(request);
  if (!body.ok) return body.res;
  const p = z.object(categoryBase).strict().safeParse(body.json);
  if (!p.success) return jsonError('VALIDATION_ERROR', 'ক্যাটাগরির তথ্য সঠিক নয়', 422);
  return done(await adminCreateCategory(p.data), undefined);
}

export async function handleCategoryUpdate(request: Request, ctx: Ctx<{ id: string }>): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  const body = await readJson(request);
  if (!body.ok) return body.res;
  const p = z.object({ ...categoryBase, nameBn: categoryBase.nameBn.optional() }).omit({ key: true }).strict().safeParse(body.json);
  if (!p.success) return jsonError('VALIDATION_ERROR', 'ক্যাটাগরির তথ্য সঠিক নয়', 422);
  const { id } = await ctx.params;
  return done(await adminUpdateCategory(id, p.data));
}

export async function handleCategoryDelete(request: Request, ctx: Ctx<{ id: string }>): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  const { id } = await ctx.params;
  return done(await adminDeleteCategory(id));
}

// ───────────── catalog items ─────────────

const kinds = z.array(z.nativeEnum(ProviderKind)).min(1).max(3);
const itemBase = {
  key: z.string().trim().max(64).optional(),
  titleBn: z.string().trim().min(3).max(120),
  description: z.string().trim().max(24000).nullable().optional(),
  includes: z.array(z.string().trim().min(1).max(80)).max(10).optional(),
  type: z.enum(['CONSULTATION', 'SURGERY', 'TREATMENT', 'VACCINATION', 'DEWORMING', 'FIELD', 'BREEDING']),
  providerKinds: kinds,
  mode: z.nativeEnum(ProviderServiceMode),
  minPriceBdt: z.number().finite().min(0).max(1_000_000).nullable().optional(),
  maxPriceBdt: z.number().finite().min(0).max(1_000_000).nullable().optional(),
  suggestedDurationMinutes: z.number().int().min(5).max(1440).nullable().optional(),
  isActive: z.boolean(),
  sortOrder: z.number().int().min(0).max(100000).optional(),
  categoryIds: z.array(z.string().min(1).max(64)).min(1).max(12),
};

export async function handleItemsList(request: Request): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  const u = new URL(request.url);
  const q = z
    .object({
      q: z.string().trim().max(80).optional().catch(undefined),
      categoryId: z.string().trim().max(64).optional().catch(undefined),
      kind: z.nativeEnum(ProviderKind).optional().catch(undefined),
      status: z.enum(['all', 'active', 'inactive', 'archived']).catch('all'),
    })
    .parse({
      q: u.searchParams.get('q') ?? undefined,
      categoryId: u.searchParams.get('categoryId') ?? undefined,
      kind: u.searchParams.get('kind') ?? undefined,
      status: u.searchParams.get('status') ?? undefined,
    });
  const { limit, offset } = page(request);
  return jsonOk(await adminListCatalogItems({ ...q, q: q.q || undefined, categoryId: q.categoryId || undefined, limit, offset }));
}

export async function handleItemGet(request: Request, ctx: Ctx<{ id: string }>): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  const { id } = await ctx.params;
  const row = await adminGetCatalogItem(id);
  return row ? jsonOk(row) : jsonError('NOT_FOUND', 'সেবা পাওয়া যায়নি।', 404);
}

export async function handleItemCreate(request: Request): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  const body = await readJson(request);
  if (!body.ok) return body.res;
  const p = z.object(itemBase).strict().safeParse(body.json);
  if (!p.success) return jsonError('VALIDATION_ERROR', 'সেবার তথ্য সঠিক নয়', 422);
  const r = await adminCreateCatalogItem(p.data);
  return done(r, r.ok ? { id: r.id } : undefined);
}

export async function handleItemUpdate(request: Request, ctx: Ctx<{ id: string }>): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  const body = await readJson(request);
  if (!body.ok) return body.res;
  const p = z.object(itemBase).omit({ key: true }).partial().strict().safeParse(body.json);
  if (!p.success || Object.keys(p.data).length === 0) return jsonError('VALIDATION_ERROR', 'সেবার তথ্য সঠিক নয়', 422);
  const { id } = await ctx.params;
  return done(await adminUpdateCatalogItem(id, p.data));
}

export async function handleItemDuplicate(request: Request, ctx: Ctx<{ id: string }>): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  const { id } = await ctx.params;
  const r = await adminDuplicateCatalogItem(id);
  return done(r, r.ok ? { id: r.id } : undefined);
}

export async function handleItemDelete(request: Request, ctx: Ctx<{ id: string }>): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  const { id } = await ctx.params;
  const r = await adminDeleteCatalogItem(id);
  return done(r, r.ok ? { archived: r.archived === true } : undefined);
}

export async function handleItemRestore(request: Request, ctx: Ctx<{ id: string }>): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  const { id } = await ctx.params;
  return done(await adminRestoreCatalogItem(id));
}

export async function handleItemsBulk(request: Request): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  const body = await readJson(request);
  if (!body.ok) return body.res;
  const p = z
    .object({ ids: z.array(z.string().min(1).max(64)).min(1).max(200), action: z.enum(['activate', 'deactivate', 'archive']) })
    .strict()
    .safeParse(body.json);
  if (!p.success) return jsonError('VALIDATION_ERROR', 'তথ্য সঠিক নয়', 422);
  const r = await adminBulkCatalog(p.data.ids, p.data.action);
  return done(r, r.ok ? { count: r.count } : undefined);
}

// ───────────── default media ─────────────

export async function handleItemImageUpload(request: Request, ctx: Ctx<{ id: string }>): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return jsonError('INVALID_BODY', 'multipart/form-data প্রয়োজন', 400);
  }
  const file = form.get('file');
  if (!(file instanceof File)) return jsonError('VALIDATION_ERROR', 'ছবি (file) প্রয়োজন', 422);
  const { id } = await ctx.params;
  return done(
    await adminAddCatalogImage({
      itemId: id,
      adminUserId: a.id,
      file: { buffer: Buffer.from(await file.arrayBuffer()), name: file.name || 'photo.jpg', mime: file.type || null },
      appBaseUrl: publicMobileAssetBaseUrl(request),
    }),
  );
}

export async function handleItemVideoAttach(request: Request, ctx: Ctx<{ id: string }>): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  const body = await readJson(request);
  if (!body.ok) return body.res;
  const p = z.object({ mediaAssetId: z.string().trim().min(8).max(64) }).strict().safeParse(body.json);
  if (!p.success) return jsonError('VALIDATION_ERROR', 'mediaAssetId প্রয়োজন', 422);
  const { id } = await ctx.params;
  return done(await adminAttachCatalogVideo(id, p.data.mediaAssetId, a.id));
}

export async function handleItemMediaDelete(request: Request, ctx: Ctx<{ id: string; mediaId: string }>): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  const { id, mediaId } = await ctx.params;
  return done(await adminDeleteCatalogMedia(id, mediaId));
}

export async function handleItemMediaCover(request: Request, ctx: Ctx<{ id: string; mediaId: string }>): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  const { id, mediaId } = await ctx.params;
  return done(await adminSetCatalogCover(id, mediaId));
}

// ───────────── video upload relay for the admin web (cookie session → media core) ─────────────

function mediaFail(e: unknown): Response {
  if (e instanceof MediaError) return jsonError(e.code, e.message, mediaErrorStatus(e.code));
  throw e;
}

const videoInit = z
  .object({ fileName: z.string().min(1).max(255), mimeType: z.string().min(3).max(127), sizeBytes: z.number().int().positive().max(MAX_SERVICE_VIDEO_BYTES) })
  .strict();

/** POST /api/admin/catalog/video-upload/init — same contract as /api/media/uploads, purpose fixed. */
export async function handleVideoUploadInit(request: Request): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  const body = await readJson(request);
  if (!body.ok) return body.res;
  const p = videoInit.safeParse(body.json);
  if (!p.success) return jsonError('VALIDATION_ERROR', 'ভিডিওর তথ্য সঠিক নয় (সর্বোচ্চ ২০০ MB)', 422);
  try {
    const out = await getMediaService().init({ ownerUserId: a.id, ...p.data, purpose: 'SERVICE_OFFERING_VIDEO', allowedKinds: ['VIDEO'] });
    return jsonOk(out, { status: 201 });
  } catch (e) {
    return mediaFail(e);
  }
}

export async function handleVideoUploadParts(request: Request, ctx: Ctx<{ uploadId: string }>): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  const body = await readJson(request);
  if (!body.ok) return body.res;
  const p = z.object({ partNumbers: z.array(z.number().int().positive().max(10_000)).min(1).max(100) }).strict().safeParse(body.json);
  if (!p.success) return jsonError('VALIDATION_ERROR', 'তথ্য সঠিক নয়', 422);
  const { uploadId } = await ctx.params;
  try {
    return jsonOk({ parts: await getMediaService().uploads.signParts(uploadId, a.id, p.data.partNumbers) });
  } catch (e) {
    return mediaFail(e);
  }
}

export async function handleVideoUploadComplete(request: Request, ctx: Ctx<{ uploadId: string }>): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  const body = await readJson(request).catch(() => ({ ok: true as const, json: {} }));
  const json = body.ok ? body.json : {};
  const p = z
    .object({ parts: z.array(z.object({ partNumber: z.number().int().positive(), etag: z.string().min(1).max(128), sizeBytes: z.number().int().nonnegative().optional() })).max(10_000).optional() })
    .safeParse(json ?? {});
  if (!p.success) return jsonError('VALIDATION_ERROR', 'তথ্য সঠিক নয়', 422);
  const { uploadId } = await ctx.params;
  try {
    return jsonOk(await getMediaService().complete(uploadId, { userId: a.id, isAdmin: true }, p.data.parts));
  } catch (e) {
    return mediaFail(e);
  }
}

/** GET /api/admin/catalog/video-preview/:assetId — short-lived link to the original so admins can watch before approving. */
export async function handleVideoPreview(request: Request, ctx: Ctx<{ assetId: string }>): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  const { assetId } = await ctx.params;
  try {
    const r = await adminPreview(assetId);
    return r ? jsonOk(r) : jsonError('NOT_FOUND', 'ভিডিও পাওয়া যায়নি।', 404);
  } catch (e) {
    return mediaFail(e);
  }
}

// ───────────── provider video approvals ─────────────

export async function handlePendingVideos(request: Request): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  const { limit, offset } = page(request);
  return jsonOk(await adminListPendingVideos(limit, offset));
}

export async function handleVideoDecision(request: Request, ctx: Ctx<{ id: string }>): Promise<Response> {
  const a = await requireAdminApiActor(request);
  if (!a.ok) return a.response;
  if (a.actor.role !== 'ADMIN' && a.actor.role !== 'SUPER_ADMIN') return jsonError('FORBIDDEN', 'অনুমতি নেই।', 403);
  const body = await readJson(request);
  if (!body.ok) return body.res;
  const p = z
    .object({ action: z.enum(['approve', 'reject']), note: z.string().trim().max(500).optional() })
    .strict()
    .refine((v) => v.action === 'approve' || Boolean(v.note))
    .safeParse(body.json);
  if (!p.success) return jsonError('VALIDATION_ERROR', 'প্রত্যাখ্যানের কারণ লিখুন।', 422);
  const { id } = await ctx.params;
  return done(await adminDecideVideo(id, p.data.action, p.data.note, a.actor.id));
}

export async function handleOfferingVideoDelete(request: Request, ctx: Ctx<{ id: string }>): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  const { id } = await ctx.params;
  return done(await adminDeleteOfferingVideo(id));
}
