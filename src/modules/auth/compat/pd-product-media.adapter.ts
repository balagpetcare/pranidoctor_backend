import { z } from 'zod';

import { MobileUploadPurpose, UploadedFileStatus } from '../../../generated/prisma/index.js';
import { requireAdminApiActor } from '../../../legacy/web/lib/admin-auth/api-guard.js';
import { jsonError, jsonOk } from '../../../legacy/web/lib/api-response.js';
import { getPrisma } from '../../../shared/database/prisma.js';

type Ctx = { params: Promise<{ id: string }> };

export const PD_MEDIA_KINDS = ['IMAGE', 'VIDEO', 'DOCUMENT'] as const;
type PdMediaKind = (typeof PD_MEDIA_KINDS)[number];
const PURPOSE: Record<PdMediaKind, MobileUploadPurpose> = { IMAGE: MobileUploadPurpose.ADMIN_PD_PRODUCT_IMAGE, VIDEO: MobileUploadPurpose.ADMIN_PD_PRODUCT_VIDEO, DOCUMENT: MobileUploadPurpose.ADMIN_PD_PRODUCT_DOCUMENT };
const MAX_PER_PRODUCT = 40;

/** Where a farmer's phone (and the admin preview) fetches a file: public by opaque id, see mobile/uploads/[id]. */
export const pdMediaPath = (fileId: string): string => `/api/mobile/uploads/${fileId}`;

export type PdMediaDto = { id: string; kind: PdMediaKind; fileId: string; url: string; titleBn: string | null; captionBn: string | null; sortOrder: number; isCover: boolean; mimeType: string | null; sizeBytes: number | null };

async function listFor(code: string): Promise<PdMediaDto[]> {
  const prisma = getPrisma();
  const rows = await prisma.pdCatalogProductMedia.findMany({ where: { productCode: code }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] });
  const files = await prisma.uploadedFile.findMany({ where: { id: { in: rows.map((r) => r.fileId) } }, select: { id: true, mimeType: true, sizeBytes: true } });
  const byId = new Map(files.map((f) => [f.id, f]));
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind as PdMediaKind,
    fileId: r.fileId,
    url: pdMediaPath(r.fileId),
    titleBn: r.titleBn,
    captionBn: r.captionBn,
    sortOrder: r.sortOrder,
    isCover: r.isCover,
    mimeType: byId.get(r.fileId)?.mimeType ?? null,
    sizeBytes: byId.get(r.fileId)?.sizeBytes ?? null,
  }));
}

/** Used by the farmer-app product page: files in display order, cover first. */
export async function listPdMediaForFarmer(code: string): Promise<PdMediaDto[]> {
  const all = await listFor(code);
  return [...all.filter((m) => m.isCover), ...all.filter((m) => !m.isCover)];
}

/** cover (or first photo) per product, for the table thumbnails and the count badge. */
export async function pdMediaSummary(codes: string[]): Promise<Map<string, { count: number; coverUrl: string | null }>> {
  const out = new Map<string, { count: number; coverUrl: string | null }>();
  if (codes.length === 0) return out;
  const rows = await getPrisma().pdCatalogProductMedia.findMany({ where: { productCode: { in: codes } }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] });
  for (const c of codes) {
    const mine = rows.filter((r) => r.productCode === c);
    const cover = mine.find((r) => r.isCover && r.kind === 'IMAGE') ?? mine.find((r) => r.kind === 'IMAGE');
    out.set(c, { count: mine.length, coverUrl: cover ? pdMediaPath(cover.fileId) : null });
  }
  return out;
}

async function productExists(code: string): Promise<boolean> {
  return (await getPrisma().pdCatalogProduct.findUnique({ where: { code }, select: { id: true } })) !== null;
}

async function body(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return undefined;
  }
}

/** GET /api/admin/pd-products/:id/media */
export async function handleAdminPdMediaList(request: Request, ctx: Ctx): Promise<Response> {
  const a = await requireAdminApiActor(request);
  if (!a.ok) return a.response;
  const code = (await ctx.params).id;
  return jsonOk({ items: await listFor(code) });
}

const addSchema = z.object({
  kind: z.enum(PD_MEDIA_KINDS),
  fileId: z.string().min(1).max(64),
  titleBn: z.string().trim().max(200).optional(),
  captionBn: z.string().trim().max(500).optional(),
});

/** POST /api/admin/pd-products/:id/media — attach an already uploaded file. */
export async function handleAdminPdMediaAdd(request: Request, ctx: Ctx): Promise<Response> {
  const a = await requireAdminApiActor(request);
  if (!a.ok) return a.response;
  const code = (await ctx.params).id;
  const p = addSchema.safeParse(await body(request));
  if (!p.success) return jsonError('VALIDATION_ERROR', 'তথ্য সঠিক নয়', 422);
  if (!(await productExists(code))) return jsonError('NOT_FOUND', 'পণ্য পাওয়া যায়নি', 404);
  const prisma = getPrisma();
  const file = await prisma.uploadedFile.findFirst({ where: { id: p.data.fileId, status: UploadedFileStatus.ACTIVE, fileCategory: PURPOSE[p.data.kind] }, select: { id: true } });
  if (!file) return jsonError('VALIDATION_ERROR', 'ফাইলটি পাওয়া যায়নি', 422);
  const existing = await prisma.pdCatalogProductMedia.findMany({ where: { productCode: code }, select: { sortOrder: true, kind: true, isCover: true } });
  if (existing.length >= MAX_PER_PRODUCT) return jsonError('LIMIT', `একটি পণ্যে সর্বোচ্চ ${MAX_PER_PRODUCT}টি ফাইল রাখা যায়`, 422);
  const next = existing.reduce((m, r) => Math.max(m, r.sortOrder), -1) + 1;
  const firstImage = p.data.kind === 'IMAGE' && !existing.some((r) => r.kind === 'IMAGE');
  await prisma.pdCatalogProductMedia.create({
    data: { productCode: code, kind: p.data.kind, fileId: p.data.fileId, titleBn: p.data.titleBn ?? null, captionBn: p.data.captionBn ?? null, sortOrder: next, isCover: firstImage, createdBy: a.actor.id },
  });
  return jsonOk({ items: await listFor(code) });
}

const updateSchema = z.object({
  items: z
    .array(z.object({ id: z.string().min(1), titleBn: z.string().trim().max(200).nullable().optional(), captionBn: z.string().trim().max(500).nullable().optional() }))
    .max(MAX_PER_PRODUCT)
    .optional(),
  order: z.array(z.string().min(1)).max(MAX_PER_PRODUCT).optional(),
  coverId: z.string().min(1).optional(),
});

/** PUT /api/admin/pd-products/:id/media — captions, order, cover photo. */
export async function handleAdminPdMediaUpdate(request: Request, ctx: Ctx): Promise<Response> {
  const a = await requireAdminApiActor(request);
  if (!a.ok) return a.response;
  const code = (await ctx.params).id;
  const p = updateSchema.safeParse(await body(request));
  if (!p.success) return jsonError('VALIDATION_ERROR', 'তথ্য সঠিক নয়', 422);
  const prisma = getPrisma();
  const mine = await prisma.pdCatalogProductMedia.findMany({ where: { productCode: code } });
  const ids = new Set(mine.map((m) => m.id));
  await prisma.$transaction(async (tx) => {
    for (const it of p.data.items ?? []) {
      if (!ids.has(it.id)) continue;
      await tx.pdCatalogProductMedia.update({ where: { id: it.id }, data: { ...(it.titleBn !== undefined ? { titleBn: it.titleBn || null } : {}), ...(it.captionBn !== undefined ? { captionBn: it.captionBn || null } : {}) } });
    }
    let i = 0;
    for (const id of (p.data.order ?? []).filter((x) => ids.has(x))) {
      await tx.pdCatalogProductMedia.update({ where: { id }, data: { sortOrder: i++ } });
    }
    if (p.data.coverId && mine.find((m) => m.id === p.data.coverId && m.kind === 'IMAGE')) {
      await tx.pdCatalogProductMedia.updateMany({ where: { productCode: code }, data: { isCover: false } });
      await tx.pdCatalogProductMedia.update({ where: { id: p.data.coverId }, data: { isCover: true } });
    }
  });
  return jsonOk({ items: await listFor(code) });
}

/** DELETE /api/admin/pd-products/:id/media?mediaId=… — detach (the uploaded file itself stays in storage). */
export async function handleAdminPdMediaDelete(request: Request, ctx: Ctx): Promise<Response> {
  const a = await requireAdminApiActor(request);
  if (!a.ok) return a.response;
  const code = (await ctx.params).id;
  const mediaId = new URL(request.url).searchParams.get('mediaId') ?? '';
  const prisma = getPrisma();
  const row = await prisma.pdCatalogProductMedia.findFirst({ where: { id: mediaId, productCode: code } });
  if (!row) return jsonError('NOT_FOUND', 'ফাইল পাওয়া যায়নি', 404);
  await prisma.pdCatalogProductMedia.delete({ where: { id: row.id } });
  if (row.isCover) {
    const nextCover = await prisma.pdCatalogProductMedia.findFirst({ where: { productCode: code, kind: 'IMAGE' }, orderBy: [{ sortOrder: 'asc' }] });
    if (nextCover) await prisma.pdCatalogProductMedia.update({ where: { id: nextCover.id }, data: { isCover: true } });
  }
  return jsonOk({ items: await listFor(code) });
}
