import { notifyDoctorSubmission, notifyProviderServiceSubmission, recordProviderServiceDecision } from './doctor-review-notifications.js';
import {
  MobileUploadPurpose,
  OfferingApproval,
  Prisma,
  ReviewStatus,
  UploadedFileStatus,
  type ProviderKind,
} from '../../generated/prisma/index.js';
import { uploadFile } from '../../legacy/web/lib/storage/storage-module.js';
import { getPrisma } from '../../shared/database/prisma.js';
import {
  MAX_SERVICE_IMAGES,
  imageUrl,
  REVIEW_TAGS,
  averageRating,
  buildPendingEdit,
  checkCanRate,
  nextSortOrder,
  normalizeIncludes,
  validateReviewInput,
  type EditableText,
  type ImageView,
  type TextPatch,
} from './service-gallery.rules.js';
import { loadCatalogDefaults } from './catalog-admin.service.js';
import { effectiveContent } from './service-catalog.rules.js';
import { contextFor, guardWrite, type ServiceResult } from './partner-services.service.js';
import { normalizeDescription } from './rich-description.rules.js';
import { approvedDoctorScopes, offeringScopeApproved } from '../service-flow/doctor-offering-permission.js';

const fail = (httpStatus: number, code: string, message: string): ServiceResult<never> => ({
  ok: false,
  httpStatus,
  code,
  message,
});

type ImageRow = {
  id: string;
  uploadedFileId: string;
  isCover: boolean;
  approval: OfferingApproval;
  approvalNote: string | null;
};

/** Declared type is image/*, or unknown (empty / octet-stream) — the byte sniffer decides. */
export const looksLikeImageMime = (mime: string | null): boolean => {
  const m = (mime ?? '').trim().toLowerCase();
  return m === '' || m === 'application/octet-stream' || m.startsWith('image/');
};

export const toImageView = (r: ImageRow): ImageView => ({
  id: r.id,
  url: imageUrl(r.uploadedFileId),
  isCover: r.isCover,
  approval: r.approval,
  approvalNote: r.approvalNote,
});

/** Public gallery: approved images only, cover first. */
export function publicImages(rows: ImageRow[]): ImageView[] {
  return rows
    .filter((r) => r.approval === OfferingApproval.APPROVED)
    .sort((a, b) => Number(b.isCover) - Number(a.isCover))
    .map(toImageView);
}

export async function ownedOffering(userId: string, offeringId: string) {
  const g = await guardWrite(userId);
  if (!g.ok) return { err: g } as const;
  const row = await getPrisma().providerServiceOffering.findFirst({
    where: { id: offeringId, kind: g.data.role as ProviderKind, providerId: g.data.profileId },
  });
  if (!row) return { err: fail(404, 'NOT_FOUND', 'সেবা পাওয়া যায়নি।') } as const;
  return { row, ctx: g.data } as const;
}

// ───────────────────────── provider: wording edits (admin-reviewed) ─────────────────────────

export type TextEditResult = { pendingReview: boolean };

/**
 * Title / description / "includes" changes. A live (approved) service keeps showing its current text
 * until an admin approves the new one; a service that was never approved is simply edited in place.
 */
export async function editOfferingText(
  userId: string,
  offeringId: string,
  patch: { title?: string | undefined; description?: string | null | undefined; includes?: string[] | undefined },
): Promise<ServiceResult<TextEditResult>> {
  const o = await ownedOffering(userId, offeringId);
  if ('err' in o) return o.err;
  const { row } = o;

  if (patch.title !== undefined && row.catalogId) {
    return fail(422, 'CATALOG_TEXT_LOCKED', 'তালিকাভুক্ত সেবার নাম বদলানো যায় না।');
  }
  let includes: string[] | undefined;
  if (patch.includes !== undefined) {
    const inc = normalizeIncludes(patch.includes);
    if (!inc.ok) return fail(422, 'INCLUDES_INVALID', inc.message);
    includes = inc.value;
  }
  let description: string | null | undefined = undefined;
  if (patch.description !== undefined) {
    const d = normalizeDescription(patch.description);
    if (!d.ok) return fail(422, 'DESCRIPTION_INVALID', d.message);
    description = d.html;
  }
  const textPatch: TextPatch = { title: patch.title, description, includes };
  // Inheriting offerings show the admin default; unchanged fields must not become a pending edit.
  const defaults = row.catalogId ? (await loadCatalogDefaults([row.catalogId])).get(row.catalogId) ?? null : null;
  const effLive = effectiveContent({ description: row.description, includes: row.includes, images: [], video: null }, defaults);
  const live: EditableText = { title: row.title, description: effLive.description, includes: effLive.includes };
  const prior = row.pendingEdit as unknown as EditableText | null;
  const next = buildPendingEdit(live, row.approval === OfferingApproval.APPROVED && prior ? {
    title: textPatch.title ?? prior.title,
    description: textPatch.description === undefined ? prior.description : textPatch.description,
    includes: textPatch.includes ?? prior.includes,
  } : textPatch);
  const prisma = getPrisma();

  if (row.approval !== OfferingApproval.APPROVED) {
    // Not public yet: edit directly and (re)submit.
    if (!next) return { ok: true, data: { pendingReview: row.approval === OfferingApproval.PENDING } };
    await prisma.$transaction(async (tx) => {
      await tx.providerServiceOffering.update({ where: { id: row.id }, data: {
        title: next.title, description: next.description, includes: next.includes,
        approval: OfferingApproval.PENDING, approvalNote: null,
      } });
      if (o.ctx.role === 'DOCTOR') await notifyDoctorSubmission(tx, 'service', row.id);
      else await notifyProviderServiceSubmission(tx, o.ctx.role, row.id);
    });
    return { ok: true, data: { pendingReview: true } };
  }
  const terms = {
    ...(prior?.priceBdt !== undefined ? { priceBdt: prior.priceBdt } : {}),
    ...(prior?.instantPriceBdt !== undefined ? { instantPriceBdt: prior.instantPriceBdt } : {}),
    ...(prior?.durationMinutes !== undefined ? { durationMinutes: prior.durationMinutes } : {}),
    ...(prior?.isActive !== undefined ? { isActive: prior.isActive } : {}),
  };
  if (!next && Object.keys(terms).length === 0) {
    // Same as live: withdraw any earlier pending draft.
    if (row.pendingEdit) {
      await prisma.providerServiceOffering.update({
        where: { id: row.id },
        data: { pendingEdit: Prisma.DbNull, pendingEditAt: null, pendingEditNote: null },
      });
    }
    return { ok: true, data: { pendingReview: false } };
  }
  await prisma.$transaction(async (tx) => {
    await tx.providerServiceOffering.update({ where: { id: row.id }, data: {
      pendingEdit: { ...(next ?? live), ...terms } as unknown as Prisma.InputJsonValue, pendingEditAt: new Date(), pendingEditNote: null,
    } });
    await notifyProviderServiceSubmission(tx, o.ctx.role, row.id, 'media');
  });
  return { ok: true, data: { pendingReview: true } };
}

// ───────────────────────── provider: gallery ─────────────────────────

const UPLOAD_ERRORS: Record<string, { status: number; message: string }> = {
  STORAGE_DISABLED: { status: 503, message: 'এই পরিবেশে ফাইল আপলোড বন্ধ আছে।' },
  STORAGE_NOT_CONFIGURED: { status: 503, message: 'স্টোরেজ কনফিগার করা নেই। প্রশাসককে জানান।' },
  FILE_TOO_LARGE: { status: 413, message: 'ছবি অনেক বড়। ৫ এমবির কম ছবি দিন।' },
  INVALID_TYPE: { status: 415, message: 'শুধু ছবি (JPG/PNG/WebP) দেওয়া যাবে।' },
  DANGEROUS_FILE: { status: 415, message: 'এই ধরনের ফাইল দেওয়া যাবে না।' },
  STORAGE_AUTH_FAILED: { status: 503, message: 'স্টোরেজে প্রবেশাধিকার ব্যর্থ। প্রশাসককে জানান।' },
  STORAGE_UNREACHABLE: { status: 503, message: 'স্টোরেজ সার্ভারে পৌঁছানো যাচ্ছে না। কিছুক্ষণ পরে আবার চেষ্টা করুন।' },
  UPLOAD_FAILED: { status: 503, message: 'আপলোড হয়নি। আবার চেষ্টা করুন।' },
};

export async function addOfferingImage(input: {
  userId: string;
  offeringId: string;
  file: { buffer: Buffer; name: string; mime: string | null };
  appBaseUrl: string;
}): Promise<ServiceResult<ImageView[]>> {
  const o = await ownedOffering(input.userId, input.offeringId);
  if ('err' in o) return o.err;
  const prisma = getPrisma();
  const existing = await prisma.providerServiceImage.findMany({
    where: { offeringId: o.row.id },
    select: { sortOrder: true },
  });
  if (existing.length >= MAX_SERVICE_IMAGES) {
    return fail(409, 'IMAGE_LIMIT', `সর্বোচ্চ ${MAX_SERVICE_IMAGES}টি ছবি রাখা যাবে।`);
  }
  // Some clients omit the part's Content-Type; real image detection happens from the file bytes in uploadFile.
  if (!looksLikeImageMime(input.file.mime)) {
    return fail(415, 'INVALID_TYPE', 'শুধু ছবি (JPG/PNG/WebP) দেওয়া যাবে।');
  }
  const up = await uploadFile({
    ownerUserId: input.userId,
    purpose: MobileUploadPurpose.SERVICE_OFFERING_IMAGE,
    originalName: input.file.name,
    declaredMime: input.file.mime,
    fileBuffer: input.file.buffer,
    appBaseUrl: input.appBaseUrl,
  });
  if (up.ok !== true) {
    const e = UPLOAD_ERRORS[String(up.ok)] ?? UPLOAD_ERRORS.UPLOAD_FAILED!;
    return fail(e.status, String(up.ok), e.message);
  }
  await prisma.$transaction(async (tx) => {
    await tx.providerServiceImage.create({ data: {
      offeringId: o.row.id,
      uploadedFileId: up.data.fileId,
      sortOrder: nextSortOrder(existing),
      isCover: existing.length === 0,
    } });
    await notifyProviderServiceSubmission(tx, o.ctx.role, o.row.id, 'media');
  });
  return { ok: true, data: await listOwnImages(o.row.id) };
}

/**
 * Attach an image that was already stored through the central Media System (init -> upload ->
 * complete) to a service gallery. Only the caller's own, ACTIVE, SERVICE_OFFERING_IMAGE file can be
 * linked, and a file can belong to one gallery slot only.
 */
export async function linkOfferingImage(input: {
  userId: string;
  offeringId: string;
  uploadedFileId: string;
}): Promise<ServiceResult<ImageView[]>> {
  const o = await ownedOffering(input.userId, input.offeringId);
  if ('err' in o) return o.err;
  const prisma = getPrisma();
  const file = await prisma.uploadedFile.findFirst({
    where: { id: input.uploadedFileId, ownerUserId: input.userId, status: 'ACTIVE' },
    select: { id: true, mimeType: true, fileCategory: true },
  });
  // Same answer for "missing" and "someone else's" so ids cannot be probed.
  if (!file) return fail(404, 'NOT_FOUND', 'ফাইল পাওয়া যায়নি।');
  if (file.fileCategory !== MobileUploadPurpose.SERVICE_OFFERING_IMAGE || !file.mimeType.startsWith('image/')) {
    return fail(415, 'INVALID_TYPE', 'শুধু ছবি (JPG/PNG/WebP) দেওয়া যাবে।');
  }
  const already = await prisma.providerServiceImage.findUnique({ where: { uploadedFileId: file.id } });
  if (already) return fail(409, 'ALREADY_LINKED', 'এই ছবিটি আগেই যোগ করা হয়েছে।');
  const existing = await prisma.providerServiceImage.findMany({
    where: { offeringId: o.row.id },
    select: { sortOrder: true },
  });
  if (existing.length >= MAX_SERVICE_IMAGES) {
    return fail(409, 'IMAGE_LIMIT', `সর্বোচ্চ ${MAX_SERVICE_IMAGES}টি ছবি রাখা যাবে।`);
  }
  await prisma.$transaction(async (tx) => {
    await tx.providerServiceImage.create({ data: {
      offeringId: o.row.id,
      uploadedFileId: file.id,
      sortOrder: nextSortOrder(existing),
      isCover: existing.length === 0,
    } });
    await notifyProviderServiceSubmission(tx, o.ctx.role, o.row.id, 'media');
  });
  return { ok: true, data: await listOwnImages(o.row.id) };
}

async function listOwnImages(offeringId: string): Promise<ImageView[]> {
  const rows = await getPrisma().providerServiceImage.findMany({
    where: { offeringId },
    orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
  });
  return rows.map(toImageView);
}

/** Replace a gallery slot with a newly cropped image. A fresh review is required. */
export async function replaceOfferingImage(input: {
  userId: string; offeringId: string; imageId: string;
  file: { buffer: Buffer; name: string; mime: string | null }; appBaseUrl: string;
}): Promise<ServiceResult<ImageView[]>> {
  const o = await ownedOffering(input.userId, input.offeringId);
  if ('err' in o) return o.err;
  const prisma = getPrisma();
  const old = await prisma.providerServiceImage.findFirst({
    where: { id: input.imageId, offeringId: o.row.id },
  });
  if (!old) return fail(404, 'NOT_FOUND', 'ছবি পাওয়া যায়নি।');
  if (!looksLikeImageMime(input.file.mime)) return fail(415, 'INVALID_TYPE', 'শুধু ছবি দেওয়া যাবে।');
  const up = await uploadFile({
    ownerUserId: input.userId, purpose: MobileUploadPurpose.SERVICE_OFFERING_IMAGE,
    originalName: input.file.name, declaredMime: input.file.mime,
    fileBuffer: input.file.buffer, appBaseUrl: input.appBaseUrl,
  });
  if (up.ok !== true) {
    const e = UPLOAD_ERRORS[String(up.ok)] ?? UPLOAD_ERRORS.UPLOAD_FAILED!;
    return fail(e.status, String(up.ok), e.message);
  }
  const replaced = await prisma.$transaction(async (tx) => {
    const removed = await tx.providerServiceImage.deleteMany({ where: { id: old.id, offeringId: o.row.id } });
    if (!removed.count) {
      await tx.uploadedFile.update({ where: { id: up.data.fileId }, data: { status: UploadedFileStatus.DELETED } });
      return false;
    }
    await tx.providerServiceImage.create({ data: {
      offeringId: o.row.id, uploadedFileId: up.data.fileId, sortOrder: old.sortOrder,
      isCover: old.isCover, approval: OfferingApproval.PENDING,
    } });
    await tx.uploadedFile.update({ where: { id: old.uploadedFileId }, data: { status: UploadedFileStatus.DELETED } });
    await notifyProviderServiceSubmission(tx, o.ctx.role, o.row.id, 'media');
    return true;
  });
  if (!replaced) return fail(409, 'IMAGE_CHANGED', 'ছবিটি ইতিমধ্যে পরিবর্তন করা হয়েছে। তালিকা হালনাগাদ করুন।');
  return { ok: true, data: await listOwnImages(o.row.id) };
}

export async function deleteOfferingImage(
  userId: string,
  offeringId: string,
  imageId: string,
): Promise<ServiceResult<ImageView[]>> {
  const o = await ownedOffering(userId, offeringId);
  if ('err' in o) return o.err;
  const prisma = getPrisma();
  const img = await prisma.providerServiceImage.findFirst({ where: { id: imageId, offeringId: o.row.id } });
  if (!img) return fail(404, 'NOT_FOUND', 'ছবি পাওয়া যায়নি।');
  await prisma.$transaction([
    prisma.providerServiceImage.delete({ where: { id: img.id } }),
    prisma.uploadedFile.update({ where: { id: img.uploadedFileId }, data: { status: UploadedFileStatus.DELETED } }),
  ]);
  if (img.isCover) {
    const first = await prisma.providerServiceImage.findFirst({
      where: { offeringId: o.row.id },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
    if (first) await prisma.providerServiceImage.update({ where: { id: first.id }, data: { isCover: true } });
  }
  return { ok: true, data: await listOwnImages(o.row.id) };
}

export async function setCoverImage(
  userId: string,
  offeringId: string,
  imageId: string,
): Promise<ServiceResult<ImageView[]>> {
  const o = await ownedOffering(userId, offeringId);
  if ('err' in o) return o.err;
  const prisma = getPrisma();
  const img = await prisma.providerServiceImage.findFirst({ where: { id: imageId, offeringId: o.row.id } });
  if (!img) return fail(404, 'NOT_FOUND', 'ছবি পাওয়া যায়নি।');
  await prisma.$transaction([
    prisma.providerServiceImage.updateMany({ where: { offeringId: o.row.id }, data: { isCover: false } }),
    prisma.providerServiceImage.update({ where: { id: img.id }, data: { isCover: true } }),
  ]);
  return { ok: true, data: await listOwnImages(o.row.id) };
}

export async function ownGalleryInfo(offeringIds: string[]): Promise<Map<string, ImageView[]>> {
  const rows = await getPrisma().providerServiceImage.findMany({
    where: { offeringId: { in: offeringIds } },
    orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
  });
  const map = new Map<string, ImageView[]>();
  for (const r of rows) {
    const list = map.get(r.offeringId) ?? [];
    list.push(toImageView(r));
    map.set(r.offeringId, list);
  }
  return map;
}

// ───────────────────────── reviews ─────────────────────────

export type ReviewView = {
  id: string;
  rating: number;
  tags: string[];
  comment: string | null;
  reply: string | null;
  createdAt: string;
  customerName: string;
};

type ReviewRow = {
  id: string;
  rating: number;
  tags: string[];
  comment: string | null;
  reply: string | null;
  createdAt: Date;
  customer: { displayName: string };
};

/** Only the first name leaves the server, never the full profile. */
function shortName(displayName: string): string {
  const first = displayName.trim().split(/\s+/)[0];
  return first || 'গ্রাহক';
}

const toReviewView = (r: ReviewRow): ReviewView => ({
  id: r.id,
  rating: r.rating,
  tags: r.tags,
  comment: r.comment,
  reply: r.reply,
  createdAt: r.createdAt.toISOString(),
  customerName: shortName(r.customer.displayName),
});

const reviewSelect = {
  id: true,
  rating: true,
  tags: true,
  comment: true,
  reply: true,
  createdAt: true,
  customer: { select: { displayName: true } },
} as const;

export async function listPublicReviews(offeringId: string, limit: number, offset: number) {
  const prisma = getPrisma();
  const where = { offeringId, status: ReviewStatus.APPROVED };
  const [rows, total, grouped] = await Promise.all([
    prisma.providerServiceReview.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: limit,
      skip: offset,
      select: reviewSelect,
    }),
    prisma.providerServiceReview.count({ where }),
    prisma.providerServiceReview.groupBy({ by: ['rating'], where, _count: { _all: true } }),
  ]);
  const distribution: Record<string, number> = { '1': 0, '2': 0, '3': 0, '4': 0, '5': 0 };
  for (const g of grouped) distribution[String(g.rating)] = g._count._all;
  return { total, distribution, reviews: rows.map(toReviewView) };
}

/** Recompute the service's cached average from approved reviews. */
export async function refreshRating(offeringId: string): Promise<void> {
  const prisma = getPrisma();
  const agg = await prisma.providerServiceReview.aggregate({
    where: { offeringId, status: ReviewStatus.APPROVED },
    _sum: { rating: true },
    _count: { _all: true },
  });
  const count = agg._count._all;
  await prisma.providerServiceOffering.update({
    where: { id: offeringId },
    data: { ratingCount: count, ratingAvg: averageRating(agg._sum.rating ?? 0, count) },
  });
}

export type ReviewState = {
  canReview: boolean;
  reason: string | null;
  code: string | null;
  serviceTitle: string | null;
  review: { rating: number; tags: string[]; comment: string | null } | null;
  tags: readonly string[];
};

export async function reviewStateForCustomer(customerId: string, serviceRequestId: string): Promise<ServiceResult<ReviewState>> {
  const req = await getPrisma().serviceRequest.findUnique({
    where: { id: serviceRequestId },
    select: {
      customerId: true,
      status: true,
      offeringId: true,
      offeringTitle: true,
      completedAt: true,
      offeringReview: { select: { rating: true, tags: true, comment: true } },
    },
  });
  if (!req || req.customerId !== customerId) return fail(404, 'NOT_FOUND', 'অনুরোধ পাওয়া যায়নি।');
  const check = checkCanRate(
    { ...req, hasReview: req.offeringReview !== null },
    customerId,
  );
  return {
    ok: true,
    data: {
      canReview: check.ok,
      reason: check.ok ? null : check.message,
      code: check.ok ? null : check.code,
      serviceTitle: req.offeringTitle,
      review: req.offeringReview,
      tags: REVIEW_TAGS,
    },
  };
}

export async function createReview(
  customerId: string,
  serviceRequestId: string,
  input: { rating: number; tags?: string[] | undefined; comment?: string | undefined },
): Promise<ServiceResult<null>> {
  const v = validateReviewInput(input);
  if (!v.ok) return fail(422, 'REVIEW_INVALID', v.message);
  const prisma = getPrisma();
  const req = await prisma.serviceRequest.findUnique({
    where: { id: serviceRequestId },
    select: {
      customerId: true,
      status: true,
      offeringId: true,
      completedAt: true,
      offeringReview: { select: { id: true } },
    },
  });
  if (!req) return fail(404, 'NOT_FOUND', 'অনুরোধ পাওয়া যায়নি।');
  const check = checkCanRate({ ...req, hasReview: req.offeringReview !== null }, customerId);
  if (!check.ok) return fail(check.code === 'NOT_FOUND' ? 404 : 409, check.code, check.message);
  try {
    await prisma.providerServiceReview.create({
      data: {
        offeringId: req.offeringId!,
        serviceRequestId,
        customerId,
        rating: v.rating,
        tags: v.tags,
        comment: v.comment,
      },
    });
  } catch (e) {
    // Unique(serviceRequestId): a double tap / race lands here.
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
      return fail(409, 'ALREADY_REVIEWED', 'আপনি আগেই রেটিং দিয়েছেন।');
    }
    throw e;
  }
  await refreshRating(req.offeringId!);
  return { ok: true, data: null };
}

export async function listMyOfferingReviews(
  userId: string,
  offeringId: string,
  limit: number,
  offset: number,
): Promise<ServiceResult<Awaited<ReturnType<typeof listPublicReviews>>>> {
  const ctx = await contextFor(userId);
  if (!ctx) return fail(409, 'NO_PROFILE', 'আগে সেবাদাতা হিসেবে আবেদন করুন।');
  const row = await getPrisma().providerServiceOffering.findFirst({
    where: { id: offeringId, kind: ctx.role as ProviderKind, providerId: ctx.profileId },
    select: { id: true },
  });
  if (!row) return fail(404, 'NOT_FOUND', 'সেবা পাওয়া যায়নি।');
  return { ok: true, data: await listPublicReviews(offeringId, limit, offset) };
}

export async function replyToReview(userId: string, reviewId: string, reply: string): Promise<ServiceResult<null>> {
  const ctx = await contextFor(userId);
  if (!ctx) return fail(409, 'NO_PROFILE', 'আগে সেবাদাতা হিসেবে আবেদন করুন।');
  const text = reply.trim();
  if (text.length < 2 || text.length > 500) return fail(422, 'REPLY_INVALID', 'উত্তর ২ থেকে ৫০০ অক্ষরের হতে হবে।');
  const prisma = getPrisma();
  const review = await prisma.providerServiceReview.findFirst({
    where: {
      id: reviewId,
      offering: { kind: ctx.role as ProviderKind, providerId: ctx.profileId },
    },
    select: { id: true, reply: true },
  });
  if (!review) return fail(404, 'NOT_FOUND', 'রিভিউ পাওয়া যায়নি।');
  if (review.reply) return fail(409, 'ALREADY_REPLIED', 'আপনি আগেই উত্তর দিয়েছেন।');
  await prisma.providerServiceReview.update({ where: { id: review.id }, data: { reply: text, repliedAt: new Date() } });
  return { ok: true, data: null };
}

// ───────────────────────── admin ─────────────────────────

export type AdminResult = { ok: true } | { ok: false; httpStatus: number; code: string; message: string };
export const adminFail = (httpStatus: number, code: string, message: string): AdminResult => ({ ok: false, httpStatus, code, message });

export async function providerNames(rows: { kind: ProviderKind; providerId: string }[]): Promise<Map<string, string>> {
  const prisma = getPrisma();
  const ids = (k: ProviderKind) => [...new Set(rows.filter((r) => r.kind === k).map((r) => r.providerId))];
  const [docs, techs, workers] = await Promise.all([
    prisma.doctorProfile.findMany({ where: { id: { in: ids('DOCTOR') } }, select: { id: true, displayName: true, user: { select: { email: true } } } }),
    prisma.aiTechnicianProfile.findMany({ where: { id: { in: ids('AI_TECHNICIAN') } }, select: { id: true, displayName: true, user: { select: { email: true } } } }),
    prisma.healthWorkerProfile.findMany({ where: { id: { in: ids('HEALTH_WORKER') } }, select: { id: true, displayName: true, user: { select: { email: true } } } }),
  ]);
  const names = new Map<string, string>();
  for (const p of [...docs, ...techs, ...workers]) names.set(p.id, p.displayName || p.user.email || 'Provider');
  return names;
}

export async function adminListPendingEdits(limit: number, offset: number) {
  const prisma = getPrisma();
  const where = { pendingEdit: { not: Prisma.DbNull } };
  const [rows, total] = await Promise.all([
    prisma.providerServiceOffering.findMany({ where, orderBy: { pendingEditAt: 'asc' }, take: limit, skip: offset }),
    prisma.providerServiceOffering.count({ where }),
  ]);
  const names = await providerNames(rows);
  return {
    total,
    rows: rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      providerName: names.get(r.providerId) ?? '—',
      live: { title: r.title, description: r.description, includes: r.includes, priceBdt: Number(r.priceBdt), ...(r.instantPriceBdt !== null ? { instantPriceBdt: Number(r.instantPriceBdt) } : {}), durationMinutes: r.durationMinutes, isActive: r.isActive },
      proposed: r.pendingEdit as unknown as EditableText,
      submittedAt: r.pendingEditAt?.toISOString() ?? null,
    })),
  };
}

export async function adminDecideEdit(id: string, action: 'approve' | 'reject', note: string | undefined, reviewerId?: string): Promise<AdminResult> {
  const prisma = getPrisma();
  const row = await prisma.providerServiceOffering.findUnique({ where: { id } });
  if (!row || !row.pendingEdit) return adminFail(404, 'NOT_FOUND', 'অপেক্ষমাণ পরিবর্তন পাওয়া যায়নি।');
  const proposed = row.pendingEdit as unknown as EditableText;
  if (action === 'approve' && row.kind === 'DOCTOR') {
    const doctor = await prisma.doctorProfile.findUnique({ where: { id: row.providerId }, select: { providerStatus: true } });
    if (doctor?.providerStatus !== 'ACTIVE' || !offeringScopeApproved(row.species, await approvedDoctorScopes(row.providerId))) {
      return adminFail(409, 'SCOPE_NOT_APPROVED', 'ডাক্তারের মূল অনুমোদন ও প্রাণীর যোগ্যতা আগে যাচাই করুন।');
    }
  }
  await prisma.$transaction(async (tx) => {
    const e = proposed;
    await tx.providerServiceOffering.update({ where: { id }, data: {
      ...(action === 'approve' ? { title: e.title, description: e.description, includes: e.includes,
        ...(e.priceBdt !== undefined ? { priceBdt: e.priceBdt } : {}),
        ...(e.instantPriceBdt !== undefined ? { instantPriceBdt: e.instantPriceBdt } : {}),
        ...(e.durationMinutes !== undefined ? { durationMinutes: e.durationMinutes } : {}),
      } : {}),
      pendingEdit: Prisma.DbNull, pendingEditAt: null,
      pendingEditNote: action === 'approve' ? null : note?.trim() || 'অনুমোদিত হয়নি',
    } });
    await recordProviderServiceDecision(tx, id, id, action, reviewerId, note);
  });
  return { ok: true };
}

export async function adminListPendingImages(limit: number, offset: number) {
  const prisma = getPrisma();
  const where = { approval: OfferingApproval.PENDING };
  const [rows, total] = await Promise.all([
    prisma.providerServiceImage.findMany({
      where,
      orderBy: { createdAt: 'asc' },
      take: limit,
      skip: offset,
      include: { offering: { select: { title: true, kind: true, providerId: true } } },
    }),
    prisma.providerServiceImage.count({ where }),
  ]);
  const names = await providerNames(rows.map((r) => ({ kind: r.offering.kind, providerId: r.offering.providerId })));
  return {
    total,
    rows: rows.map((r) => ({
      id: r.id,
      url: imageUrl(r.uploadedFileId),
      serviceTitle: r.offering.title,
      providerName: names.get(r.offering.providerId) ?? '—',
      createdAt: r.createdAt.toISOString(),
    })),
  };
}

export async function adminDecideImage(id: string, action: 'approve' | 'reject', note: string | undefined, reviewerId?: string): Promise<AdminResult> {
  const res = await getPrisma().$transaction(async (tx) => {
    const image = await tx.providerServiceImage.findUnique({ where: { id }, select: { offeringId: true } });
    if (!image) return { count: 0 };
    const updated = await tx.providerServiceImage.updateMany({ where: { id, approval: 'PENDING' }, data: {
      approval: action === 'approve' ? OfferingApproval.APPROVED : OfferingApproval.REJECTED,
      approvalNote: action === 'approve' ? null : note?.trim() || null,
    } });
    if (updated.count) await recordProviderServiceDecision(tx, image.offeringId, id, action, reviewerId, note);
    return updated;
  });
  return res.count === 0 ? adminFail(404, 'NOT_FOUND', 'ছবি পাওয়া যায়নি।') : { ok: true };
}

export async function adminListReviews(status: ReviewStatus, limit: number, offset: number) {
  const prisma = getPrisma();
  const where = { status };
  const [rows, total] = await Promise.all([
    prisma.providerServiceReview.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: limit,
      skip: offset,
      include: {
        customer: { select: { displayName: true } },
        offering: { select: { title: true, kind: true, providerId: true } },
      },
    }),
    prisma.providerServiceReview.count({ where }),
  ]);
  const names = await providerNames(rows.map((r) => ({ kind: r.offering.kind, providerId: r.offering.providerId })));
  return {
    total,
    rows: rows.map((r) => ({
      id: r.id,
      rating: r.rating,
      tags: r.tags,
      comment: r.comment,
      reply: r.reply,
      status: r.status,
      createdAt: r.createdAt.toISOString(),
      customerName: r.customer.displayName,
      serviceTitle: r.offering.title,
      providerName: names.get(r.offering.providerId) ?? '—',
    })),
  };
}

export async function adminSetReviewStatus(id: string, status: 'APPROVED' | 'HIDDEN'): Promise<AdminResult> {
  const prisma = getPrisma();
  const row = await prisma.providerServiceReview.findUnique({ where: { id }, select: { offeringId: true } });
  if (!row) return adminFail(404, 'NOT_FOUND', 'রিভিউ পাওয়া যায়নি।');
  await prisma.providerServiceReview.update({ where: { id }, data: { status: ReviewStatus[status] } });
  await refreshRating(row.offeringId);
  return { ok: true };
}

// ───────────────────────── public detail ─────────────────────────

export async function getPublicOffering(id: string) {
  const prisma = getPrisma();
  const o = await prisma.providerServiceOffering.findFirst({
    where: { id, isActive: true, adminHidden: false, approval: OfferingApproval.APPROVED },
    include: {
      images: true,
      video: { where: { approval: OfferingApproval.APPROVED, mediaAsset: { status: 'READY', deletedAt: null } }, include: { mediaAsset: { select: { durationMs: true } } } },
    },
  });
  if (!o) return null;
  const defaults = o.catalogId ? (await loadCatalogDefaults([o.catalogId])).get(o.catalogId) ?? null : null;
  const eff = effectiveContent(
    {
      description: o.description,
      includes: o.includes,
      images: publicImages(o.images).map((i) => i.url),
      video: o.video ? { assetId: o.video.mediaAssetId, durationSec: o.video.mediaAsset.durationMs ? Math.round(o.video.mediaAsset.durationMs / 1000) : null, ready: true } : null,
    },
    defaults,
  );
  const names = await providerNames([{ kind: o.kind, providerId: o.providerId }]);
  const reviews = await listPublicReviews(o.id, 5, 0);
  return {
    id: o.id,
    title: o.title,
    description: eff.description,
    includes: eff.includes,
    mode: o.mode,
    priceBdt: Number(o.priceBdt.toString()),
    durationMinutes: o.durationMinutes,
    species: o.species,
    ratingAvg: Number(o.ratingAvg.toString()),
    ratingCount: o.ratingCount,
    images: eff.images,
    video: eff.video?.ready ? { assetId: eff.video.assetId, durationSec: eff.video.durationSec } : null,
    provider: { kind: o.kind, id: o.providerId, name: names.get(o.providerId) ?? '' },
    reviews: reviews.reviews,
    distribution: reviews.distribution,
    reviewTotal: reviews.total,
  };
}
