import { randomBytes } from 'node:crypto';

import {
  MediaKind,
  MobileUploadPurpose,
  Prisma,
  UploadedFileStatus,
  type ProviderKind,
  type ProviderServiceMode,
} from '../../generated/prisma/index.js';
import { uploadFile } from '../../legacy/web/lib/storage/storage-module.js';
import { getPrisma } from '../../shared/database/prisma.js';

import { adminFail, type AdminResult } from './service-gallery.service.js';
import {
  MAX_CATALOG_IMAGES,
  MAX_CATALOG_INCLUDES,
  checkCategoryMove,
  newCatalogKey,
  normalizeKey,
  speciesFromCategories,
  type DefaultsSource,
} from './service-catalog.rules.js';
import { checkModeForType, petSpeciesFromCategories, type DeliveryMode } from './service-modes.rules.js';
import { normalizeDescription } from './rich-description.rules.js';
import { imageUrl, normalizeIncludes } from './service-gallery.rules.js';

export type AdminResultLike = AdminResult | (AdminResult & { id?: string; archived?: boolean; count?: number });

const num = (v: { toString(): string } | null) => (v === null ? null : Number(v.toString()));
const rand = () => randomBytes(4).toString('hex');

// ───────────────────────── categories ─────────────────────────

export async function adminListCategories() {
  const prisma = getPrisma();
  const [rows, counts] = await Promise.all([
    prisma.catalogCategory.findMany({ orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] }),
    prisma.serviceCatalogCategory.groupBy({ by: ['categoryId'], _count: { _all: true } }),
  ]);
  const c = new Map(counts.map((x) => [x.categoryId, x._count._all]));
  return rows.map((r) => ({
    id: r.id,
    parentId: r.parentId,
    key: r.key,
    nameBn: r.nameBn,
    description: r.description,
    icon: r.icon,
    speciesTrack: r.speciesTrack,
    isActive: r.isActive,
    sortOrder: r.sortOrder,
    itemCount: c.get(r.id) ?? 0,
  }));
}

export type CategoryInput = {
  parentId?: string | null | undefined;
  nameBn?: string | undefined;
  key?: string | undefined;
  description?: string | null | undefined;
  icon?: string | null | undefined;
  speciesTrack?: string | null | undefined;
  isActive?: boolean | undefined;
  sortOrder?: number | undefined;
};

/** Species of every catalog item follows its categories; call after the tree or its tracks change. */
export async function resyncCatalogSpecies(): Promise<void> {
  const prisma = getPrisma();
  const [nodes, links] = await Promise.all([
    prisma.catalogCategory.findMany({ select: { id: true, parentId: true, speciesTrack: true, key: true } }),
    prisma.serviceCatalogCategory.findMany(),
  ]);
  const byItem = new Map<string, string[]>();
  for (const l of links) byItem.set(l.catalogId, [...(byItem.get(l.catalogId) ?? []), l.categoryId]);
  for (const [catalogId, ids] of byItem) {
    await prisma.serviceCatalogItem.update({ where: { id: catalogId }, data: {
      species: [...speciesFromCategories(ids, nodes), ...petSpeciesFromCategories(ids, nodes)],
    } });
  }
}

export async function adminCreateCategory(input: CategoryInput & { nameBn: string }): Promise<AdminResult> {
  const prisma = getPrisma();
  const nodes = await prisma.catalogCategory.findMany({ select: { id: true, parentId: true } });
  const parentId = input.parentId ?? null;
  const mv = checkCategoryMove(null, parentId, nodes);
  if (!mv.ok) return adminFail(422, mv.code, mv.message);
  const key = input.key ? normalizeKey(input.key) : `cat_${rand()}`;
  if (!key) return adminFail(422, 'KEY_INVALID', 'কী (key) ইংরেজি ছোট হাতের অক্ষর, সংখ্যা ও _ দিয়ে হবে।');
  if (await prisma.catalogCategory.findUnique({ where: { key }, select: { id: true } })) {
    return adminFail(409, 'KEY_EXISTS', 'এই কী আগেই আছে।');
  }
  const siblings = await prisma.catalogCategory.count({ where: { parentId } });
  await prisma.catalogCategory.create({
    data: {
      key,
      nameBn: input.nameBn,
      parentId,
      description: input.description ?? null,
      icon: input.icon ?? null,
      speciesTrack: parentId === null ? input.speciesTrack ?? null : null,
      isActive: input.isActive ?? true,
      sortOrder: input.sortOrder ?? (siblings + 1) * 10,
    },
  });
  return { ok: true };
}

export async function adminUpdateCategory(id: string, p: CategoryInput): Promise<AdminResult> {
  const prisma = getPrisma();
  const row = await prisma.catalogCategory.findUnique({ where: { id } });
  if (!row) return adminFail(404, 'NOT_FOUND', 'ক্যাটাগরি পাওয়া যায়নি।');
  const data: Prisma.CatalogCategoryUncheckedUpdateInput = {};
  let reshape = false;
  if (p.parentId !== undefined && p.parentId !== row.parentId) {
    const nodes = await prisma.catalogCategory.findMany({ select: { id: true, parentId: true } });
    const mv = checkCategoryMove(id, p.parentId, nodes);
    if (!mv.ok) return adminFail(422, mv.code, mv.message);
    data.parentId = p.parentId;
    if (p.parentId !== null) data.speciesTrack = null;
    reshape = true;
  }
  if (p.nameBn !== undefined) data.nameBn = p.nameBn;
  if (p.description !== undefined) {
    const desc = normalizeDescription(p.description);
    if (!desc.ok) return adminFail(422, 'DESCRIPTION_INVALID', desc.message);
    data.description = desc.html;
  }
  if (p.icon !== undefined) data.icon = p.icon;
  if (p.isActive !== undefined) data.isActive = p.isActive;
  if (p.sortOrder !== undefined) data.sortOrder = p.sortOrder;
  if (p.speciesTrack !== undefined && (data.parentId ?? row.parentId) === null) {
    data.speciesTrack = p.speciesTrack;
    reshape = true;
  }
  await prisma.catalogCategory.update({ where: { id }, data });
  if (reshape) await resyncCatalogSpecies();
  return { ok: true };
}

export async function adminDeleteCategory(id: string): Promise<AdminResult> {
  const prisma = getPrisma();
  const [kids, items] = await Promise.all([
    prisma.catalogCategory.count({ where: { parentId: id } }),
    prisma.serviceCatalogCategory.count({ where: { categoryId: id } }),
  ]);
  if (kids > 0) return adminFail(409, 'HAS_CHILDREN', 'আগে এর সাব-ক্যাটাগরিগুলো সরান বা সরিয়ে নিন।');
  if (items > 0) return adminFail(409, 'IN_USE', `${items}টি সেবা এই ক্যাটাগরিতে আছে। আগে সেগুলো অন্য ক্যাটাগরিতে নিন, অথবা ক্যাটাগরিটি বন্ধ করুন।`);
  const r = await prisma.catalogCategory.deleteMany({ where: { id } });
  return r.count ? { ok: true } : adminFail(404, 'NOT_FOUND', 'ক্যাটাগরি পাওয়া যায়নি।');
}

// ───────────────────────── catalog items ─────────────────────────

export type ItemFilter = {
  q?: string | undefined;
  categoryId?: string | undefined;
  kind?: ProviderKind | undefined;
  status: 'all' | 'active' | 'inactive' | 'archived';
  limit: number;
  offset: number;
};

async function descendantIds(categoryId: string): Promise<string[]> {
  const nodes = await getPrisma().catalogCategory.findMany({ select: { id: true, parentId: true } });
  const out = [categoryId];
  for (let i = 0; i < out.length; i += 1) for (const n of nodes) if (n.parentId === out[i]) out.push(n.id);
  return out;
}

export async function adminListCatalogItems(f: ItemFilter) {
  const prisma = getPrisma();
  const and: Prisma.ServiceCatalogItemWhereInput[] = [];
  if (f.status === 'archived') and.push({ archivedAt: { not: null } });
  else {
    and.push({ archivedAt: null });
    if (f.status === 'active') and.push({ isActive: true });
    if (f.status === 'inactive') and.push({ isActive: false });
  }
  if (f.kind) and.push({ providerKinds: { has: f.kind } });
  if (f.q) and.push({ OR: [{ titleBn: { contains: f.q, mode: 'insensitive' } }, { key: { contains: f.q, mode: 'insensitive' } }] });
  if (f.categoryId) and.push({ categories: { some: { categoryId: { in: await descendantIds(f.categoryId) } } } });
  const where: Prisma.ServiceCatalogItemWhereInput = { AND: and };

  const [rows, total, stats] = await Promise.all([
    prisma.serviceCatalogItem.findMany({
      where,
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      take: f.limit,
      skip: f.offset,
      include: {
        categories: { include: { category: { select: { id: true, nameBn: true } } } },
        media: { orderBy: [{ isCover: 'desc' }, { sortOrder: 'asc' }], select: { kind: true, uploadedFileId: true } },
      },
    }),
    prisma.serviceCatalogItem.count({ where }),
    Promise.all([
      prisma.serviceCatalogItem.count({ where: { archivedAt: null } }),
      prisma.serviceCatalogItem.count({ where: { archivedAt: null, isActive: true } }),
      prisma.serviceCatalogItem.count({ where: { archivedAt: null, isActive: false } }),
      prisma.serviceCatalogItem.count({ where: { archivedAt: { not: null } } }),
      prisma.catalogCategory.count({ where: { isActive: true } }),
      prisma.providerServiceOffering.count({ where: { catalogId: { not: null } } }),
    ]),
  ]);
  const used = await prisma.providerServiceOffering.groupBy({
    by: ['catalogId'],
    where: { catalogId: { in: rows.map((r) => r.id) } },
    _count: { _all: true },
  });
  const usedBy = new Map(used.map((u) => [u.catalogId ?? '', u._count._all]));
  return {
    total,
    summary: { all: stats[0], active: stats[1], inactive: stats[2], archived: stats[3], categories: stats[4], offerings: stats[5] },
    rows: rows.map((r) => {
      const cover = r.media.find((m) => m.kind === MediaKind.IMAGE && m.uploadedFileId);
      return {
        id: r.id,
        key: r.key,
        titleBn: r.titleBn,
        description: r.description,
        type: r.category,
        providerKinds: r.providerKinds,
        mode: r.mode,
        minPriceBdt: num(r.minPriceBdt),
        maxPriceBdt: num(r.maxPriceBdt),
        suggestedDurationMinutes: r.suggestedDurationMinutes,
        isActive: r.isActive,
        archived: r.archivedAt !== null,
        sortOrder: r.sortOrder,
        categories: r.categories.map((c) => c.category),
        coverUrl: cover?.uploadedFileId ? imageUrl(cover.uploadedFileId) : null,
        imageCount: r.media.filter((m) => m.kind === MediaKind.IMAGE).length,
        hasVideo: r.media.some((m) => m.kind === MediaKind.VIDEO),
        usedBy: usedBy.get(r.id) ?? 0,
        updatedAt: r.updatedAt.toISOString(),
      };
    }),
  };
}

export async function adminGetCatalogItem(id: string) {
  const prisma = getPrisma();
  const r = await prisma.serviceCatalogItem.findUnique({
    where: { id },
    include: {
      categories: { select: { categoryId: true } },
      media: { orderBy: [{ kind: 'asc' }, { isCover: 'desc' }, { sortOrder: 'asc' }], include: { mediaAsset: true } },
    },
  });
  if (!r) return null;
  const usedBy = await prisma.providerServiceOffering.count({ where: { catalogId: id } });
  return {
    id: r.id,
    key: r.key,
    titleBn: r.titleBn,
    description: r.description,
    includes: r.includes,
    type: r.category,
    providerKinds: r.providerKinds,
    species: r.species,
    mode: r.mode,
    minPriceBdt: num(r.minPriceBdt),
    maxPriceBdt: num(r.maxPriceBdt),
    suggestedDurationMinutes: r.suggestedDurationMinutes,
    isActive: r.isActive,
    archived: r.archivedAt !== null,
    sortOrder: r.sortOrder,
    categoryIds: r.categories.map((c) => c.categoryId),
    usedBy,
    media: r.media.map((m) => ({
      id: m.id,
      kind: m.kind,
      isCover: m.isCover,
      url: m.uploadedFileId ? imageUrl(m.uploadedFileId) : null,
      video: m.mediaAsset
        ? {
            assetId: m.mediaAsset.id,
            status: m.mediaAsset.status,
            error: m.mediaAsset.processingError,
            progress: m.mediaAsset.processingProgress,
            durationSec: m.mediaAsset.durationMs ? Math.round(m.mediaAsset.durationMs / 1000) : null,
          }
        : null,
    })),
  };
}

export type CatalogItemInput = {
  key?: string | undefined;
  titleBn: string;
  description?: string | null | undefined;
  includes?: string[] | undefined;
  type: string;
  providerKinds: ProviderKind[];
  mode: ProviderServiceMode;
  minPriceBdt?: number | null | undefined;
  maxPriceBdt?: number | null | undefined;
  suggestedDurationMinutes?: number | null | undefined;
  isActive: boolean;
  sortOrder?: number | undefined;
  categoryIds: string[];
};

async function validateItem(
  p: { type?: string | undefined; mode?: ProviderServiceMode | undefined; providerKinds?: ProviderKind[] | undefined; minPriceBdt?: number | null | undefined; maxPriceBdt?: number | null | undefined; includes?: string[] | undefined; categoryIds?: string[] | undefined },
  current?: { min: number | null; max: number | null; type?: string; mode?: ProviderServiceMode },
): Promise<{ ok: true; includes?: string[]; species?: string[] } | { ok: false; res: AdminResult }> {
  if (p.providerKinds && p.providerKinds.length === 0) {
    return { ok: false, res: adminFail(422, 'KINDS_REQUIRED', 'অন্তত একটি সেবাদাতার ধরন বেছে নিন।') };
  }
  const min = p.minPriceBdt !== undefined ? p.minPriceBdt : current?.min ?? null;
  const max = p.maxPriceBdt !== undefined ? p.maxPriceBdt : current?.max ?? null;
  if (min !== null && max !== null && min > max) {
    return { ok: false, res: adminFail(422, 'PRICE_RANGE', 'সর্বনিম্ন দাম সর্বোচ্চ দামের বেশি হতে পারে না।') };
  }
  // Remote modes (online / emergency call) are for consultations only; retired modes are refused for new choices.
  if (p.type !== undefined || p.mode !== undefined) {
    const type = p.type ?? current?.type;
    const mode = p.mode ?? current?.mode;
    if (type !== undefined && mode !== undefined) {
      const mc = checkModeForType(type, mode as DeliveryMode);
      if (!mc.ok) return { ok: false, res: adminFail(422, mc.code, mc.message) };
    }
  }
  const out: { ok: true; includes?: string[]; species?: string[] } = { ok: true };
  if (p.includes !== undefined) {
    const inc = normalizeIncludes(p.includes);
    if (!inc.ok) return { ok: false, res: adminFail(422, 'INCLUDES_INVALID', inc.message) };
    if (inc.value.length > MAX_CATALOG_INCLUDES) return { ok: false, res: adminFail(422, 'INCLUDES_INVALID', `সর্বোচ্চ ${MAX_CATALOG_INCLUDES}টি।`) };
    out.includes = inc.value;
  }
  if (p.categoryIds !== undefined) {
    if (p.categoryIds.length === 0) return { ok: false, res: adminFail(422, 'CATEGORY_REQUIRED', 'অন্তত একটি ক্যাটাগরি বেছে নিন।') };
    const nodes = await getPrisma().catalogCategory.findMany({ select: { id: true, parentId: true, key: true, speciesTrack: true } });
    const known = new Set(nodes.map((n) => n.id));
    if (p.categoryIds.some((c) => !known.has(c))) return { ok: false, res: adminFail(422, 'CATEGORY_UNKNOWN', 'ক্যাটাগরি পাওয়া যায়নি।') };
    // Track(s) first, then the specific pet species (cat, dog, bird, other_pet) when the service targets them.
    out.species = [...speciesFromCategories(p.categoryIds, nodes), ...petSpeciesFromCategories(p.categoryIds, nodes)];
  }
  return out;
}

export async function adminCreateCatalogItem(input: CatalogItemInput): Promise<AdminResult & { id?: string }> {
  const prisma = getPrisma();
  const v = await validateItem(input);
  if (!v.ok) return v.res;
  const key = input.key ? normalizeKey(input.key) : newCatalogKey(rand);
  if (!key) return adminFail(422, 'KEY_INVALID', 'কী (key) ইংরেজি ছোট হাতের অক্ষর, সংখ্যা ও _ দিয়ে হবে।');
  if (await prisma.serviceCatalogItem.findUnique({ where: { key }, select: { id: true } })) {
    return adminFail(409, 'KEY_EXISTS', 'এই কী আগেই আছে।');
  }
  const desc = normalizeDescription(input.description);
  if (!desc.ok) return adminFail(422, 'DESCRIPTION_INVALID', desc.message);
  const created = await prisma.serviceCatalogItem.create({
    data: {
      key,
      titleBn: input.titleBn,
      description: desc.html,
      includes: v.includes ?? [],
      category: input.type,
      providerKinds: input.providerKinds,
      species: v.species ?? [],
      mode: input.mode,
      minPriceBdt: input.minPriceBdt ?? null,
      maxPriceBdt: input.maxPriceBdt ?? null,
      suggestedDurationMinutes: input.suggestedDurationMinutes ?? null,
      isActive: input.isActive,
      sortOrder: input.sortOrder ?? 0,
      categories: { create: input.categoryIds.map((categoryId) => ({ categoryId })) },
    },
    select: { id: true },
  });
  return { ok: true, id: created.id };
}

export type CatalogItemPatch = { [K in keyof Omit<CatalogItemInput, 'key'>]?: Omit<CatalogItemInput, 'key'>[K] | undefined };

export async function adminUpdateCatalogItem(id: string, p: CatalogItemPatch): Promise<AdminResult> {
  const prisma = getPrisma();
  const row = await prisma.serviceCatalogItem.findUnique({ where: { id } });
  if (!row) return adminFail(404, 'NOT_FOUND', 'সেবা পাওয়া যায়নি।');
  if ((p.type !== undefined && p.type !== row.category) || (p.mode !== undefined && p.mode !== row.mode)) {
    if (await prisma.providerServiceOffering.count({ where: { catalogId: id } })) {
      return adminFail(409, 'CATALOG_IN_USE', 'এই ক্যাটালগের সেবা চালু আছে। নতুন ধরন বা মাধ্যমের জন্য নতুন ক্যাটালগ তৈরি করুন।');
    }
  }
  const v = await validateItem(p, { min: num(row.minPriceBdt), max: num(row.maxPriceBdt), type: row.category, mode: row.mode });
  if (!v.ok) return v.res;
  const data: Prisma.ServiceCatalogItemUpdateInput = {};
  if (p.titleBn !== undefined) data.titleBn = p.titleBn;
  if (p.description !== undefined) data.description = p.description;
  if (v.includes !== undefined) data.includes = v.includes;
  if (p.type !== undefined) data.category = p.type;
  if (p.providerKinds !== undefined) data.providerKinds = p.providerKinds;
  if (p.mode !== undefined) data.mode = p.mode;
  if (p.minPriceBdt !== undefined) data.minPriceBdt = p.minPriceBdt;
  if (p.maxPriceBdt !== undefined) data.maxPriceBdt = p.maxPriceBdt;
  if (p.suggestedDurationMinutes !== undefined) data.suggestedDurationMinutes = p.suggestedDurationMinutes;
  if (p.isActive !== undefined) data.isActive = p.isActive;
  if (p.sortOrder !== undefined) data.sortOrder = p.sortOrder;
  if (v.species !== undefined) data.species = v.species;
  await prisma.$transaction(async (tx) => {
    if (p.categoryIds) {
      await tx.serviceCatalogCategory.deleteMany({ where: { catalogId: id } });
      await tx.serviceCatalogCategory.createMany({ data: p.categoryIds.map((categoryId) => ({ catalogId: id, categoryId })) });
    }
    await tx.serviceCatalogItem.update({ where: { id }, data });
  });
  return { ok: true };
}

export async function adminDuplicateCatalogItem(id: string): Promise<AdminResult & { id?: string }> {
  const src = await adminGetCatalogItem(id);
  if (!src) return adminFail(404, 'NOT_FOUND', 'সেবা পাওয়া যায়নি।');
  return adminCreateCatalogItem({
    titleBn: `${src.titleBn} (কপি)`.slice(0, 120),
    description: src.description,
    includes: src.includes,
    type: src.type,
    providerKinds: src.providerKinds,
    mode: src.mode,
    minPriceBdt: src.minPriceBdt,
    maxPriceBdt: src.maxPriceBdt,
    suggestedDurationMinutes: src.suggestedDurationMinutes,
    isActive: false,
    sortOrder: src.sortOrder,
    categoryIds: src.categoryIds,
  });
}

/** Items providers already use are archived (history intact); unused ones are removed with their media. */
export async function adminDeleteCatalogItem(id: string): Promise<AdminResult & { archived?: boolean }> {
  const prisma = getPrisma();
  const item = await prisma.serviceCatalogItem.findUnique({ where: { id }, include: { media: true } });
  if (!item) return adminFail(404, 'NOT_FOUND', 'সেবা পাওয়া যায়নি।');
  const usedBy = await prisma.providerServiceOffering.count({ where: { catalogId: id } });
  if (usedBy > 0) {
    await prisma.serviceCatalogItem.update({ where: { id }, data: { isActive: false, archivedAt: new Date() } });
    return { ok: true, archived: true };
  }
  await purgeMedia(item.media);
  await prisma.serviceCatalogItem.delete({ where: { id } });
  return { ok: true, archived: false };
}

export async function adminRestoreCatalogItem(id: string): Promise<AdminResult> {
  const r = await getPrisma().serviceCatalogItem.updateMany({ where: { id, archivedAt: { not: null } }, data: { archivedAt: null } });
  return r.count ? { ok: true } : adminFail(404, 'NOT_FOUND', 'আর্কাইভ করা সেবা পাওয়া যায়নি।');
}

export async function adminBulkCatalog(ids: string[], action: 'activate' | 'deactivate' | 'archive'): Promise<AdminResult & { count?: number }> {
  const prisma = getPrisma();
  const data: Prisma.ServiceCatalogItemUpdateManyMutationInput =
    action === 'activate' ? { isActive: true } : action === 'deactivate' ? { isActive: false } : { isActive: false, archivedAt: new Date() };
  const r = await prisma.serviceCatalogItem.updateMany({ where: { id: { in: ids } }, data });
  return { ok: true, count: r.count };
}

// ───────────────────────── default media ─────────────────────────

async function purgeMedia(media: { uploadedFileId: string | null; mediaAssetId: string | null }[]): Promise<void> {
  const prisma = getPrisma();
  const files = media.map((m) => m.uploadedFileId).filter((x): x is string => !!x);
  const assets = media.map((m) => m.mediaAssetId).filter((x): x is string => !!x);
  if (files.length) await prisma.uploadedFile.updateMany({ where: { id: { in: files } }, data: { status: UploadedFileStatus.DELETED } });
  if (assets.length) {
    await prisma.mediaAsset.updateMany({ where: { id: { in: assets }, status: { not: 'PROCESSING' } }, data: { status: 'DELETED', deletedAt: new Date() } });
  }
}

const UPLOAD_MSG: Record<string, { status: number; message: string }> = {
  FILE_TOO_LARGE: { status: 413, message: 'ছবি অনেক বড় (সর্বোচ্চ ৫ MB)।' },
  INVALID_TYPE: { status: 415, message: 'শুধু ছবি (JPG/PNG/WebP) দেওয়া যাবে।' },
  UPLOAD_FAILED: { status: 502, message: 'আপলোড হয়নি, আবার চেষ্টা করুন।' },
};

export async function adminAddCatalogImage(input: {
  itemId: string;
  adminUserId: string;
  file: { buffer: Buffer; name: string; mime: string | null };
  appBaseUrl: string;
}): Promise<AdminResult> {
  const prisma = getPrisma();
  if (!(input.file.mime ?? '').startsWith('image/')) return adminFail(415, 'INVALID_TYPE', UPLOAD_MSG.INVALID_TYPE!.message);
  const item = await prisma.serviceCatalogItem.findUnique({ where: { id: input.itemId }, select: { id: true } });
  if (!item) return adminFail(404, 'NOT_FOUND', 'সেবা পাওয়া যায়নি।');
  const imgs = await prisma.serviceCatalogMedia.findMany({ where: { catalogId: item.id, kind: MediaKind.IMAGE }, select: { sortOrder: true } });
  if (imgs.length >= MAX_CATALOG_IMAGES) return adminFail(409, 'IMAGE_LIMIT', `সর্বোচ্চ ${MAX_CATALOG_IMAGES}টি ছবি রাখা যাবে।`);
  const up = await uploadFile({
    ownerUserId: input.adminUserId,
    purpose: MobileUploadPurpose.SERVICE_OFFERING_IMAGE,
    originalName: input.file.name,
    declaredMime: input.file.mime,
    fileBuffer: input.file.buffer,
    appBaseUrl: input.appBaseUrl,
  });
  if (up.ok !== true) {
    const e = UPLOAD_MSG[String(up.ok)] ?? UPLOAD_MSG.UPLOAD_FAILED!;
    return adminFail(e.status, String(up.ok), e.message);
  }
  await prisma.serviceCatalogMedia.create({
    data: {
      catalogId: item.id,
      kind: MediaKind.IMAGE,
      uploadedFileId: up.data.fileId,
      sortOrder: imgs.length ? Math.max(...imgs.map((i) => i.sortOrder)) + 1 : 0,
      isCover: imgs.length === 0,
    },
  });
  return { ok: true };
}

/** Link a video that was uploaded through the media API (init → PUT → complete) by this admin. */
export async function adminAttachCatalogVideo(itemId: string, mediaAssetId: string, adminUserId: string): Promise<AdminResult> {
  const prisma = getPrisma();
  const item = await prisma.serviceCatalogItem.findUnique({ where: { id: itemId }, select: { id: true } });
  if (!item) return adminFail(404, 'NOT_FOUND', 'সেবা পাওয়া যায়নি।');
  const asset = await prisma.mediaAsset.findFirst({
    where: { id: mediaAssetId, ownerUserId: adminUserId, kind: 'VIDEO', purpose: MobileUploadPurpose.SERVICE_OFFERING_VIDEO, deletedAt: null },
    select: { id: true, catalogMedia: { select: { id: true } }, serviceVideo: { select: { id: true } } },
  });
  if (!asset) return adminFail(404, 'NOT_FOUND', 'ভিডিও পাওয়া যায়নি।');
  if (asset.catalogMedia || asset.serviceVideo) return adminFail(409, 'ALREADY_LINKED', 'এই ভিডিও আগেই ব্যবহৃত হয়েছে।');
  const old = await prisma.serviceCatalogMedia.findFirst({ where: { catalogId: item.id, kind: MediaKind.VIDEO } });
  await prisma.$transaction(async (tx) => {
    if (old) await tx.serviceCatalogMedia.delete({ where: { id: old.id } });
    await tx.serviceCatalogMedia.create({ data: { catalogId: item.id, kind: MediaKind.VIDEO, mediaAssetId: asset.id } });
  });
  if (old) await purgeMedia([old]);
  return { ok: true };
}

export async function adminDeleteCatalogMedia(itemId: string, mediaId: string): Promise<AdminResult> {
  const prisma = getPrisma();
  const m = await prisma.serviceCatalogMedia.findFirst({ where: { id: mediaId, catalogId: itemId } });
  if (!m) return adminFail(404, 'NOT_FOUND', 'মিডিয়া পাওয়া যায়নি।');
  await prisma.serviceCatalogMedia.delete({ where: { id: m.id } });
  await purgeMedia([m]);
  if (m.isCover && m.kind === MediaKind.IMAGE) {
    const next = await prisma.serviceCatalogMedia.findFirst({ where: { catalogId: itemId, kind: MediaKind.IMAGE }, orderBy: { sortOrder: 'asc' } });
    if (next) await prisma.serviceCatalogMedia.update({ where: { id: next.id }, data: { isCover: true } });
  }
  return { ok: true };
}

export async function adminSetCatalogCover(itemId: string, mediaId: string): Promise<AdminResult> {
  const prisma = getPrisma();
  const m = await prisma.serviceCatalogMedia.findFirst({ where: { id: mediaId, catalogId: itemId, kind: MediaKind.IMAGE } });
  if (!m) return adminFail(404, 'NOT_FOUND', 'ছবি পাওয়া যায়নি।');
  await prisma.$transaction([
    prisma.serviceCatalogMedia.updateMany({ where: { catalogId: itemId, kind: MediaKind.IMAGE }, data: { isCover: false } }),
    prisma.serviceCatalogMedia.update({ where: { id: m.id }, data: { isCover: true } }),
  ]);
  return { ok: true };
}

// ───────────────────────── defaults used by providers/customers ─────────────────────────

export async function loadCatalogDefaults(catalogIds: string[]): Promise<Map<string, DefaultsSource>> {
  const ids = [...new Set(catalogIds.filter(Boolean))];
  const out = new Map<string, DefaultsSource>();
  if (ids.length === 0) return out;
  const rows = await getPrisma().serviceCatalogItem.findMany({
    where: { id: { in: ids } },
    select: {
      id: true,
      description: true,
      includes: true,
      media: {
        orderBy: [{ isCover: 'desc' }, { sortOrder: 'asc' }],
        select: { kind: true, uploadedFileId: true, mediaAsset: { select: { id: true, status: true, durationMs: true } } },
      },
    },
  });
  for (const r of rows) {
    const v = r.media.find((m) => m.kind === MediaKind.VIDEO && m.mediaAsset);
    out.set(r.id, {
      description: r.description,
      includes: r.includes,
      images: r.media.filter((m) => m.kind === MediaKind.IMAGE && m.uploadedFileId).map((m) => imageUrl(m.uploadedFileId!)),
      video: v?.mediaAsset
        ? { assetId: v.mediaAsset.id, durationSec: v.mediaAsset.durationMs ? Math.round(v.mediaAsset.durationMs / 1000) : null, ready: v.mediaAsset.status === 'READY' }
        : null,
    });
  }
  return out;
}
