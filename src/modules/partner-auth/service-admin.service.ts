import {
  OfferingApproval,
  Prisma,
  ProviderKind,
  ProviderServiceMode,
  UploadedFileStatus,
} from '../../generated/prisma/index.js';
import { getPrisma } from '../../shared/database/prisma.js';

import { adminVideoFor } from './service-video.service.js';
import { adminFail, providerNames, refreshRating, type AdminResult } from './service-gallery.service.js';
import { MAX_INCLUDES, imageUrl, normalizeIncludes } from './service-gallery.rules.js';
import { normalizeDescription } from './rich-description.rules.js';
import { checkModeForType, type DeliveryMode } from './service-modes.rules.js';

export type AdminOfferingFilter = {
  kind?: ProviderKind | undefined;
  approval?: OfferingApproval | undefined;
  /** 'pending' = has an unreviewed text edit or photo. */
  attention?: boolean | undefined;
  active?: boolean | undefined;
  q?: string | undefined;
  limit: number;
  offset: number;
};

function buildWhere(f: AdminOfferingFilter): Prisma.ProviderServiceOfferingWhereInput {
  const and: Prisma.ProviderServiceOfferingWhereInput[] = [];
  if (f.kind) and.push({ kind: f.kind });
  if (f.approval) and.push({ approval: f.approval });
  if (f.active !== undefined) and.push(f.active ? { isActive: true, adminHidden: false } : { OR: [{ isActive: false }, { adminHidden: true }] });
  if (f.attention) {
    and.push({
      OR: [
        { pendingEdit: { not: Prisma.DbNull } },
        { approval: OfferingApproval.PENDING },
        { images: { some: { approval: OfferingApproval.PENDING } } },
      ],
    });
  }
  if (f.q) and.push({ title: { contains: f.q, mode: 'insensitive' } });
  return and.length ? { AND: and } : {};
}

/** Every provider service (doctor + AI technician + health worker) in one list. */
export async function adminListAllOfferings(f: AdminOfferingFilter) {
  const prisma = getPrisma();
  const where = buildWhere(f);
  const [rows, total, counts] = await Promise.all([
    prisma.providerServiceOffering.findMany({
      where,
      orderBy: [{ updatedAt: 'desc' }],
      take: f.limit,
      skip: f.offset,
      include: {
        images: { orderBy: [{ isCover: 'desc' }, { sortOrder: 'asc' }], select: { id: true, uploadedFileId: true, approval: true, isCover: true } },
        _count: { select: { serviceRequests: true } },
      },
    }),
    prisma.providerServiceOffering.count({ where }),
    Promise.all([
      prisma.providerServiceOffering.count(),
      prisma.providerServiceOffering.count({ where: { approval: OfferingApproval.PENDING } }),
      prisma.providerServiceOffering.count({ where: { pendingEdit: { not: Prisma.DbNull } } }),
      prisma.providerServiceImage.count({ where: { approval: OfferingApproval.PENDING } }),
    ]),
  ]);
  const names = await providerNames(rows);
  return {
    total,
    summary: { all: counts[0], pendingServices: counts[1], pendingEdits: counts[2], pendingImages: counts[3] },
    rows: rows.map((r) => {
      const cover = r.images.find((i) => i.approval === OfferingApproval.APPROVED && i.isCover) ?? r.images.find((i) => i.approval === OfferingApproval.APPROVED);
      return {
        id: r.id,
        kind: r.kind,
        providerId: r.providerId,
        providerName: names.get(r.providerId) ?? '—',
        title: r.title,
        mode: r.mode,
        priceBdt: Number(r.priceBdt.toString()),
        durationMinutes: r.durationMinutes,
        isCatalog: r.catalogId !== null,
        approval: r.approval,
        isActive: r.isActive,
        adminHidden: r.adminHidden,
        hasPendingEdit: r.pendingEdit !== null,
        pendingImages: r.images.filter((i) => i.approval === OfferingApproval.PENDING).length,
        imageCount: r.images.length,
        coverUrl: cover ? imageUrl(cover.uploadedFileId) : null,
        ratingAvg: Number(r.ratingAvg.toString()),
        ratingCount: r.ratingCount,
        bookingCount: r._count.serviceRequests,
        updatedAt: r.updatedAt.toISOString(),
      };
    }),
  };
}

/** One service with everything an admin needs to review it. */
export async function adminGetOffering(id: string) {
  const prisma = getPrisma();
  const r = await prisma.providerServiceOffering.findUnique({
    where: { id },
    include: {
      images: { orderBy: [{ isCover: 'desc' }, { sortOrder: 'asc' }, { createdAt: 'asc' }] },
      _count: { select: { serviceRequests: true } },
    },
  });
  if (!r) return null;
  const names = await providerNames([r]);
  const video = await adminVideoFor(r.id);
  const catalogCategory = r.catalogId
    ? (await prisma.serviceCatalogItem.findUnique({ where: { id: r.catalogId }, select: { category: true } }))?.category ?? null
    : null;
  return {
    video,
    catalogCategory,
    id: r.id,
    kind: r.kind,
    providerId: r.providerId,
    providerName: names.get(r.providerId) ?? '—',
    title: r.title,
    description: r.description,
    includes: r.includes,
    mode: r.mode,
    priceBdt: Number(r.priceBdt.toString()),
    durationMinutes: r.durationMinutes,
    species: r.species,
    isCatalog: r.catalogId !== null,
    approval: r.approval,
    approvalNote: r.approvalNote,
    isActive: r.isActive,
    adminHidden: r.adminHidden,
    pendingEdit: r.pendingEdit as { title: string; description: string | null; includes: string[] } | null,
    pendingEditAt: r.pendingEditAt?.toISOString() ?? null,
    ratingAvg: Number(r.ratingAvg.toString()),
    ratingCount: r.ratingCount,
    bookingCount: r._count.serviceRequests,
    createdAt: r.createdAt.toISOString(),
    images: r.images.map((i) => ({
      id: i.id,
      url: imageUrl(i.uploadedFileId),
      isCover: i.isCover,
      approval: i.approval,
      approvalNote: i.approvalNote,
    })),
  };
}

export type AdminOfferingPatch = {
  title?: string | undefined;
  description?: string | null | undefined;
  includes?: string[] | undefined;
  priceBdt?: number | undefined;
  durationMinutes?: number | null | undefined;
  mode?: ProviderServiceMode | undefined;
  isActive?: boolean | undefined;
  adminHidden?: boolean | undefined;
};

/** Admin edits apply immediately (no second approval) and clear any waiting draft they replace. */
export async function adminUpdateOffering(id: string, p: AdminOfferingPatch): Promise<AdminResult> {
  const prisma = getPrisma();
  const row = await prisma.providerServiceOffering.findUnique({ where: { id } });
  if (!row) return adminFail(404, 'NOT_FOUND', 'সেবা পাওয়া যায়নি।');
  const data: Prisma.ProviderServiceOfferingUpdateInput = {};
  if (p.title !== undefined) {
    if (row.catalogId) return adminFail(422, 'CATALOG_TEXT_LOCKED', 'ক্যাটালগ সেবার নাম ক্যাটালগ থেকে বদলান।');
    data.title = p.title;
  }
  if (p.description !== undefined) {
    const desc = normalizeDescription(p.description);
    if (!desc.ok) return adminFail(422, 'DESCRIPTION_INVALID', desc.message);
    data.description = desc.html;
  }
  if (p.includes !== undefined) {
    const inc = normalizeIncludes(p.includes);
    if (!inc.ok) return adminFail(422, 'INCLUDES_INVALID', inc.message);
    data.includes = inc.value;
  }
  if (p.priceBdt !== undefined) data.priceBdt = new Prisma.Decimal(p.priceBdt);
  if (p.durationMinutes !== undefined) data.durationMinutes = p.durationMinutes;
  if (p.mode !== undefined) {
    // Catalog services retain their delivery rules. Custom doctor services are home visits.
    const type = row.catalogId
      ? (await prisma.serviceCatalogItem.findUnique({ where: { id: row.catalogId }, select: { category: true } }))?.category ?? 'CONSULTATION'
      : 'CONSULTATION';
    if (!row.catalogId && row.kind === 'DOCTOR' && p.mode !== row.mode && p.mode !== 'HOME_VISIT') {
      return adminFail(422, 'CATALOG_REQUIRED', 'নিজস্ব ডাক্তারি সেবা শুধু হোম ভিজিট হিসেবে সম্পাদনা করা যাবে।');
    }
    const mc = checkModeForType(type, p.mode as DeliveryMode);
    if (!mc.ok && (mc.code === 'MODE_RETIRED' || row.catalogId)) return adminFail(422, mc.code, mc.message);
    data.mode = p.mode;
  }
  if (p.isActive !== undefined) data.isActive = p.isActive;
  if (p.adminHidden !== undefined) data.adminHidden = p.adminHidden;
  if (p.title !== undefined || p.description !== undefined || p.includes !== undefined) {
    data.pendingEdit = Prisma.DbNull;
    data.pendingEditAt = null;
    data.pendingEditNote = null;
  }
  await prisma.providerServiceOffering.update({ where: { id }, data });
  return { ok: true };
}

/**
 * Delete a service. A service that already has bookings is archived (hidden + inactive) so
 * booking history keeps its title and price; one with no bookings is removed with its photos and reviews.
 */
export async function adminDeleteOffering(id: string): Promise<AdminResult & { archived?: boolean }> {
  const prisma = getPrisma();
  const row = await prisma.providerServiceOffering.findUnique({
    where: { id },
    include: { images: { select: { uploadedFileId: true } }, _count: { select: { serviceRequests: true } } },
  });
  if (!row) return adminFail(404, 'NOT_FOUND', 'সেবা পাওয়া যায়নি।');
  if (row._count.serviceRequests > 0) {
    await prisma.providerServiceOffering.update({ where: { id }, data: { adminHidden: true, isActive: false } });
    return { ok: true, archived: true };
  }
  await prisma.$transaction([
    prisma.uploadedFile.updateMany({
      where: { id: { in: row.images.map((i) => i.uploadedFileId) } },
      data: { status: UploadedFileStatus.DELETED },
    }),
    prisma.providerServiceOffering.delete({ where: { id } }),
  ]);
  return { ok: true, archived: false };
}

/** Admin removes a single photo from any service. */
export async function adminDeleteImage(imageId: string): Promise<AdminResult> {
  const prisma = getPrisma();
  const img = await prisma.providerServiceImage.findUnique({ where: { id: imageId } });
  if (!img) return adminFail(404, 'NOT_FOUND', 'ছবি পাওয়া যায়নি।');
  await prisma.$transaction([
    prisma.providerServiceImage.delete({ where: { id: img.id } }),
    prisma.uploadedFile.update({ where: { id: img.uploadedFileId }, data: { status: UploadedFileStatus.DELETED } }),
  ]);
  if (img.isCover) {
    const next = await prisma.providerServiceImage.findFirst({
      where: { offeringId: img.offeringId, approval: OfferingApproval.APPROVED },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
    if (next) await prisma.providerServiceImage.update({ where: { id: next.id }, data: { isCover: true } });
  }
  return { ok: true };
}

/** Re-open an approved/rejected photo or whole service for another decision is not needed; this resets cached rating after bulk changes. */
export async function adminRecalculateRating(id: string): Promise<AdminResult> {
  const prisma = getPrisma();
  const exists = await prisma.providerServiceOffering.count({ where: { id } });
  if (!exists) return adminFail(404, 'NOT_FOUND', 'সেবা পাওয়া যায়নি।');
  await refreshRating(id);
  return { ok: true };
}

export const ADMIN_MAX_INCLUDES = MAX_INCLUDES;
