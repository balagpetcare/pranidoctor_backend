import { randomBytes } from 'node:crypto';
import type { Prisma } from '../../generated/prisma/index.js';
import { prisma } from '../../legacy/web/lib/prisma.js';
import { resolveBrand } from '../catalog-brand/catalog-brand.service.js';
import type {
  AuditQuery,
  BulkBody,
  CategoryInput,
  ImageInput,
  ImportProduct,
  ListQuery,
  ProductCreate,
  ProductPatch,
  SourceInput,
  VariantInput,
} from './catalog-product.schemas.js';

export type Db = typeof prisma;
export type Actor = { id: string; email: string };

export class CatalogError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status = 400,
  ) {
    super(message);
  }
}

const rnd = (prefix: string) => `${prefix}-${randomBytes(4).toString('hex').toUpperCase()}`;
const num = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
const json = (v: unknown) => v as Prisma.InputJsonValue;
// exactOptionalPropertyTypes: drop undefined keys before handing objects to Prisma
const defined = <T extends object>(o: T): Partial<T> =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;
type Loose<T> = { [K in keyof T]?: T[K] | undefined };

async function audit(
  db: Db,
  e: { productId?: string | null; entity: string; entityId?: string | null; action: string; changes?: unknown; actor?: Actor | null },
) {
  await db.catalogProductAudit.create({
    data: {
      productId: e.productId ?? null,
      entity: e.entity,
      entityId: e.entityId ?? null,
      action: e.action,
      ...(e.changes === undefined ? {} : { changes: json(e.changes) }),
      actorId: e.actor?.id ?? null,
      actorEmail: e.actor?.email ?? null,
    },
  });
}

const same = (a: unknown, b: unknown) => {
  const s = (x: unknown) => (x instanceof Date ? x.toISOString() : x === null || x === undefined ? '' : String(x));
  return s(a) === s(b);
};
function diff(before: Record<string, unknown>, patch: Record<string, unknown>) {
  const out: Record<string, { from: unknown; to: unknown }> = {};
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) continue;
    if (!same(before[k], v)) out[k] = { from: before[k] ?? null, to: v ?? null };
  }
  return out;
}

async function assertCategory(db: Db, id: string) {
  const c = await db.catalogProductCategory.findUnique({ where: { id }, select: { id: true } });
  if (!c) throw new CatalogError('CATEGORY_NOT_FOUND', 'Category not found', 422);
}
/** Works out { brand, brandId } for a product from either a brand id or a brand name. undefined = leave unchanged. */
async function brandFields(db: Db, input: { brand?: string | null | undefined; brandId?: string | null | undefined }) {
  if (input.brandId) {
    const b = await db.catalogBrand.findUnique({ where: { id: input.brandId }, select: { id: true, name: true } });
    if (!b) throw new CatalogError('BRAND_NOT_FOUND', 'Brand not found', 422);
    return { brandId: b.id, brand: b.name };
  }
  if (input.brandId === null || input.brand === null) return { brandId: null, brand: null };
  if (typeof input.brand === 'string') {
    if (input.brand.trim() === '') return { brandId: null, brand: null };
    const b = await resolveBrand(db, input.brand);
    return { brandId: b.id, brand: b.name };
  }
  return {};
}
async function ensureProduct(db: Db, id: string) {
  const p = await db.catalogProduct.findUnique({ where: { id }, select: { id: true } });
  if (!p) throw new CatalogError('NOT_FOUND', 'Product not found', 404);
}

// ───────────── Products ─────────────

/** Replaces the category links of a product. Returns the main category id (kept inside the list). */
async function syncCategoryLinks(db: Db, productId: string, ids: string[], preferred: string | null | undefined): Promise<string | null> {
  const unique = [...new Set(ids)];
  if (preferred && !unique.includes(preferred)) unique.unshift(preferred);
  if (unique.length) {
    const found = await db.catalogProductCategory.count({ where: { id: { in: unique } } });
    if (found !== unique.length) throw new CatalogError('CATEGORY_NOT_FOUND', 'Category not found', 422);
  }
  await db.catalogProductCategoryLink.deleteMany({ where: { productId } });
  if (unique.length) await db.catalogProductCategoryLink.createMany({ data: unique.map((categoryId) => ({ productId, categoryId })) });
  return preferred ?? unique[0] ?? null;
}

export async function listProducts(db: Db, q: ListQuery) {
  const and: Prisma.CatalogProductWhereInput[] = [];
  if (q.status === 'active') and.push({ archivedAt: null, isActive: true });
  if (q.status === 'blocked') and.push({ archivedAt: null, isActive: false });
  if (q.status === 'archived') and.push({ archivedAt: { not: null } });
  if (q.categoryId) and.push({ OR: [{ categoryId: q.categoryId }, { categoryLinks: { some: { categoryId: q.categoryId } } }] });
  if (q.brandId) and.push({ brandId: q.brandId });
  if (q.audience) and.push({ audience: q.audience });
  if (q.review) and.push({ needsReview: true });
  if (q.uncategorized) and.push({ categoryId: null, categoryLinks: { none: {} } });
  if (q.noBrand) and.push({ brandId: null });
  if (q.noImage) and.push({ images: { none: {} } });
  if (q.noPrice) and.push({ sources: { none: { isActive: true, priceBdt: { gt: 0 } } } });
  if (q.unverified) and.push({ contentVerifiedAt: null, OR: [{ uses: { not: null } }, { ingredients: { not: null } }, { instructions: { not: null } }, { warnings: { not: null } }, { contraindications: { not: null } }] });
  if (q.stock === 'in') and.push({ sources: { some: { availability: 'InStock', isActive: true } } });
  if (q.stock === 'out') and.push({ sources: { none: { availability: 'InStock', isActive: true } } });
  if (q.site) and.push({ sources: { some: { siteName: q.site } } });
  if (q.q) {
    for (const t of q.q.split(/\s+/).filter(Boolean).slice(0, 6)) {
      const like = { contains: t, mode: 'insensitive' as const };
      and.push({
        OR: [
          { code: like },
          { nameEn: like },
          { nameBn: like },
          { brand: like },
          { variants: { some: { OR: [{ name: like }, { sku: like }] } } },
        ],
      });
    }
  }
  const where: Prisma.CatalogProductWhereInput = { AND: and };
  const [total, rows] = await Promise.all([
    db.catalogProduct.count({ where }),
    db.catalogProduct.findMany({
      where,
      orderBy: q.sort === 'newest' ? [{ createdAt: 'desc' }, { id: 'asc' }] : q.sort === 'updated' ? [{ updatedAt: 'desc' }, { id: 'asc' }] : [{ nameEn: 'asc' }, { id: 'asc' }],
      skip: (q.page - 1) * q.pageSize,
      take: q.pageSize,
      select: {
        id: true,
        code: true,
        nameEn: true,
        nameBn: true,
        brand: true,
        brandId: true,
        audience: true,
        archivedAt: true,
        isActive: true,
        needsReview: true,
        contentVerifiedAt: true,
        category: { select: { id: true, nameEn: true } },
        variants: { select: { sellPriceBdt: true } },
        sources: { where: { isActive: true }, select: { priceBdt: true, availability: true, siteName: true } },
        _count: { select: { variants: true, sources: true, images: true, categoryLinks: true } },
        images: { orderBy: [{ isCover: 'desc' }, { sortOrder: 'asc' }], take: 1, select: { sourceUrl: true, publicUrl: true } },
      },
    }),
  ]);
  return {
    total,
    page: q.page,
    pageSize: q.pageSize,
    items: rows.map(({ variants, sources, ...p }) => {
      const prices = variants.map((v) => num(v.sellPriceBdt)).filter((x): x is number => x !== null);
      const src = sources.map((s) => num(s.priceBdt)).filter((x): x is number => x !== null && x > 0);
      return {
        ...p,
        sellMin: prices.length ? Math.min(...prices) : null,
        sellMax: prices.length ? Math.max(...prices) : null,
        sourceMin: src.length ? Math.min(...src) : null,
        sourceMax: src.length ? Math.max(...src) : null,
        inStock: sources.some((s) => s.availability === 'InStock'),
        sites: [...new Set(sources.map((s) => s.siteName))],
      };
    }),
  };
}

export async function getProduct(db: Db, id: string) {
  return db.catalogProduct.findUnique({
    where: { id },
    include: {
      category: { select: { id: true, code: true, nameEn: true } },
      categoryLinks: { select: { categoryId: true, category: { select: { id: true, code: true, nameEn: true } } } },
      variants: { orderBy: [{ code: 'asc' }], include: { _count: { select: { sources: true, images: true } } } },
      sources: {
        orderBy: [{ siteName: 'asc' }, { url: 'asc' }],
        include: { prices: { orderBy: { recordedAt: 'desc' }, take: 5 } },
      },
      images: { orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] },
    },
  });
}

export async function createProduct(db: Db, input: ProductCreate, actor: Actor) {
  if (input.categoryId) await assertCategory(db, input.categoryId);
  const code = input.code ?? rnd('PRD-M');
  const bf = await brandFields(db, input);
  const p = await db.catalogProduct.create({
    data: {
      code,
      nameEn: input.nameEn,
      nameBn: input.nameBn ?? null,
      brand: bf.brand ?? null,
      brandId: bf.brandId ?? null,
      manufacturer: input.manufacturer ?? null,
      categoryId: input.categoryId ?? null,
      audience: input.audience ?? null,
      description: input.description ?? null,
      notes: input.notes ?? null,
      shortDescription: input.shortDescription ?? null,
      longDescription: input.longDescription ?? null,
      uses: input.uses ?? null,
      ingredients: input.ingredients ?? null,
      instructions: input.instructions ?? null,
      warnings: input.warnings ?? null,
      contraindications: input.contraindications ?? null,
      needsReview: input.needsReview ?? false,
      isActive: input.isActive ?? true,
      originTag: 'MANUAL',
    },
  });
  const linkIds = [...(input.categoryIds ?? []), ...(input.categoryId ? [input.categoryId] : [])];
  if (linkIds.length) {
    const main = await syncCategoryLinks(db, p.id, linkIds, input.categoryId);
    if (main !== (input.categoryId ?? null)) await db.catalogProduct.update({ where: { id: p.id }, data: { categoryId: main } });
  }
  await audit(db, { productId: p.id, entity: 'PRODUCT', entityId: p.id, action: 'CREATE', actor, changes: { code } });
  return p;
}

export async function updateProduct(db: Db, id: string, patch: ProductPatch, actor: Actor) {
  const before = await db.catalogProduct.findUnique({ where: { id } });
  if (!before) throw new CatalogError('NOT_FOUND', 'Product not found', 404);
  if (patch.categoryId) await assertCategory(db, patch.categoryId);
  const { archived, contentVerified, categoryIds, brand: _brand, brandId: _brandId, ...fields } = patch;
  const data: Record<string, unknown> = { ...fields, ...(await brandFields(db, patch)) };
  if (archived !== undefined) data['archivedAt'] = archived ? new Date() : null;
  if (contentVerified !== undefined) data['contentVerifiedAt'] = contentVerified ? new Date() : null;
  if (categoryIds !== undefined) {
    const keep = patch.categoryId === undefined ? (before.categoryId && categoryIds.includes(before.categoryId) ? before.categoryId : null) : patch.categoryId;
    data['categoryId'] = await syncCategoryLinks(db, id, categoryIds, keep);
  } else if (patch.categoryId) {
    await db.catalogProductCategoryLink.upsert({
      where: { productId_categoryId: { productId: id, categoryId: patch.categoryId } },
      update: {},
      create: { productId: id, categoryId: patch.categoryId },
    });
  }
  const changes = diff(before as unknown as Record<string, unknown>, data);
  const after = await db.catalogProduct.update({ where: { id }, data: data as Prisma.CatalogProductUncheckedUpdateInput });
  if (Object.keys(changes).length) await audit(db, { productId: id, entity: 'PRODUCT', entityId: id, action: 'UPDATE', actor, changes });
  return after;
}

export async function deleteProduct(db: Db, id: string, actor: Actor) {
  const p = await db.catalogProduct.findUnique({ where: { id }, select: { id: true, code: true, nameEn: true } });
  if (!p) throw new CatalogError('NOT_FOUND', 'Product not found', 404);
  await db.catalogProduct.delete({ where: { id } });
  await audit(db, { productId: null, entity: 'PRODUCT', entityId: id, action: 'DELETE', actor, changes: { code: p.code, nameEn: p.nameEn } });
}

// ───────────── Variants ─────────────

export async function addVariant(db: Db, productId: string, input: VariantInput, actor: Actor) {
  await ensureProduct(db, productId);
  const v = await db.catalogProductVariant.create({
    data: {
      code: input.code ?? rnd('VAR-M'),
      productId,
      name: input.name,
      sku: input.sku ?? null,
      packSize: input.packSize ?? null,
      packUnit: input.packUnit ?? null,
      strength: input.strength ?? null,
      sellPriceBdt: input.sellPriceBdt ?? null,
      stockStatus: input.stockStatus ?? null,
      isActive: input.isActive ?? true,
    },
  });
  await audit(db, { productId, entity: 'VARIANT', entityId: v.id, action: 'CREATE', actor, changes: { code: v.code, name: v.name } });
  return v;
}

export async function updateVariant(db: Db, id: string, patch: Loose<VariantInput>, actor: Actor) {
  const before = await db.catalogProductVariant.findUnique({ where: { id } });
  if (!before) throw new CatalogError('NOT_FOUND', 'Variant not found', 404);
  const changes = diff(before as unknown as Record<string, unknown>, patch as unknown as Record<string, unknown>);
  const v = await db.catalogProductVariant.update({ where: { id }, data: patch as unknown as Prisma.CatalogProductVariantUncheckedUpdateInput });
  if (Object.keys(changes).length) await audit(db, { productId: before.productId, entity: 'VARIANT', entityId: id, action: 'UPDATE', actor, changes });
  return v;
}

export async function deleteVariant(db: Db, id: string, actor: Actor) {
  const before = await db.catalogProductVariant.findUnique({ where: { id } });
  if (!before) throw new CatalogError('NOT_FOUND', 'Variant not found', 404);
  await db.catalogProductVariant.delete({ where: { id } });
  await audit(db, { productId: before.productId, entity: 'VARIANT', entityId: id, action: 'DELETE', actor, changes: { code: before.code, name: before.name } });
}

// ───────────── Sources (site links and prices) ─────────────

async function recordPrice(db: Db, sourceId: string, price: number | null | undefined) {
  if (price === null || price === undefined) return false;
  await db.catalogProductPrice.create({ data: { sourceId, priceBdt: price } });
  return true;
}

export async function addSource(db: Db, productId: string, input: SourceInput, actor: Actor) {
  await ensureProduct(db, productId);
  if (input.variantId) {
    const v = await db.catalogProductVariant.findUnique({ where: { id: input.variantId }, select: { productId: true } });
    if (!v || v.productId !== productId) throw new CatalogError('VARIANT_NOT_FOUND', 'Variant does not belong to this product', 422);
  }
  const s = await db.catalogProductSource.create({
    data: {
      productId,
      variantId: input.variantId ?? null,
      siteName: input.siteName,
      url: input.url,
      sourceProductId: input.sourceProductId ?? null,
      priceBdt: input.priceBdt ?? null,
      origPriceBdt: input.origPriceBdt ?? null,
      availability: input.availability ?? null,
      lastSeenAt: input.priceBdt !== undefined && input.priceBdt !== null ? new Date() : null,
      isActive: input.isActive ?? true,
    },
  });
  await recordPrice(db, s.id, input.priceBdt);
  await audit(db, { productId, entity: 'SOURCE', entityId: s.id, action: 'CREATE', actor, changes: { siteName: s.siteName, url: s.url } });
  return s;
}

export async function updateSource(db: Db, id: string, patch: Loose<SourceInput>, actor: Actor) {
  const before = await db.catalogProductSource.findUnique({ where: { id } });
  if (!before) throw new CatalogError('NOT_FOUND', 'Source not found', 404);
  const data: Record<string, unknown> = { ...patch };
  const priceChanged = patch.priceBdt !== undefined && !same(before.priceBdt, patch.priceBdt);
  if (priceChanged) data['lastSeenAt'] = new Date();
  const changes = diff(before as unknown as Record<string, unknown>, data);
  const s = await db.catalogProductSource.update({ where: { id }, data: data as unknown as Prisma.CatalogProductSourceUncheckedUpdateInput });
  if (priceChanged) await recordPrice(db, id, patch.priceBdt);
  if (Object.keys(changes).length) await audit(db, { productId: before.productId, entity: 'SOURCE', entityId: id, action: priceChanged ? 'PRICE' : 'UPDATE', actor, changes });
  return s;
}

export async function deleteSource(db: Db, id: string, actor: Actor) {
  const before = await db.catalogProductSource.findUnique({ where: { id } });
  if (!before) throw new CatalogError('NOT_FOUND', 'Source not found', 404);
  await db.catalogProductSource.delete({ where: { id } });
  await audit(db, { productId: before.productId, entity: 'SOURCE', entityId: id, action: 'DELETE', actor, changes: { siteName: before.siteName, url: before.url } });
}

// ───────────── Images (source URLs; storage fields are filled by the publish step later) ─────────────

export async function addImage(db: Db, productId: string, input: ImageInput, actor: Actor) {
  await ensureProduct(db, productId);
  const existing = await db.catalogProductImage.findFirst({ where: { productId, sourceUrl: input.sourceUrl } });
  if (existing) return existing;
  const [count, last] = await Promise.all([
    db.catalogProductImage.count({ where: { productId } }),
    db.catalogProductImage.findFirst({ where: { productId }, orderBy: { sortOrder: 'desc' }, select: { sortOrder: true } }),
  ]);
  const img = await db.catalogProductImage.create({
    data: {
      productId,
      variantId: input.variantId ?? null,
      sourceUrl: input.sourceUrl,
      sortOrder: (last?.sortOrder ?? 0) + 1,
      isCover: count === 0,
    },
  });
  await audit(db, { productId, entity: 'IMAGE', entityId: img.id, action: 'CREATE', actor, changes: { sourceUrl: img.sourceUrl } });
  return img;
}

export async function updateImage(db: Db, id: string, patch: { sourceUrl?: string | undefined; variantId?: string | null | undefined; isCover?: boolean | undefined }, actor: Actor) {
  const before = await db.catalogProductImage.findUnique({ where: { id } });
  if (!before) throw new CatalogError('NOT_FOUND', 'Image not found', 404);
  const data: Record<string, unknown> = {};
  if (patch.variantId !== undefined) data['variantId'] = patch.variantId;
  if (patch.sourceUrl !== undefined && patch.sourceUrl !== before.sourceUrl) {
    // A new source means different content: forget any stored copy so the publish step uploads it again.
    data['sourceUrl'] = patch.sourceUrl;
    data['storageStatus'] = 'SOURCE_ONLY';
    data['r2Key'] = null;
    data['publicUrl'] = null;
  }
  if (patch.isCover === true) {
    await db.$transaction([
      db.catalogProductImage.updateMany({ where: { productId: before.productId, isCover: true }, data: { isCover: false } }),
      db.catalogProductImage.update({ where: { id }, data: { isCover: true } }),
    ]);
  } else if (patch.isCover === false) {
    data['isCover'] = false;
  }
  const changes = diff(before as unknown as Record<string, unknown>, data);
  const img = Object.keys(data).length
    ? await db.catalogProductImage.update({ where: { id }, data: data as unknown as Prisma.CatalogProductImageUncheckedUpdateInput })
    : await db.catalogProductImage.findUniqueOrThrow({ where: { id } });
  if (Object.keys(changes).length || patch.isCover === true) {
    await audit(db, { productId: before.productId, entity: 'IMAGE', entityId: id, action: 'UPDATE', actor, changes: { ...changes, ...(patch.isCover ? { isCover: { from: before.isCover, to: true } } : {}) } });
  }
  return img;
}

export async function deleteImage(db: Db, id: string, actor: Actor) {
  const before = await db.catalogProductImage.findUnique({ where: { id } });
  if (!before) throw new CatalogError('NOT_FOUND', 'Image not found', 404);
  await db.catalogProductImage.delete({ where: { id } });
  if (before.isCover) {
    const next = await db.catalogProductImage.findFirst({ where: { productId: before.productId }, orderBy: { sortOrder: 'asc' } });
    if (next) await db.catalogProductImage.update({ where: { id: next.id }, data: { isCover: true } });
  }
  await audit(db, { productId: before.productId, entity: 'IMAGE', entityId: id, action: 'DELETE', actor, changes: { sourceUrl: before.sourceUrl } });
}

export async function reorderImages(db: Db, productId: string, ids: string[], actor: Actor) {
  await ensureProduct(db, productId);
  const found = await db.catalogProductImage.count({ where: { productId, id: { in: ids } } });
  if (found !== ids.length) throw new CatalogError('VALIDATION_ERROR', 'Some images do not belong to this product', 422);
  await db.$transaction(ids.map((id, i) => db.catalogProductImage.update({ where: { id }, data: { sortOrder: i + 1 } })));
  await audit(db, { productId, entity: 'IMAGE', action: 'UPDATE', actor, changes: { order: ids } });
}

// ───────────── Categories ─────────────

export async function listCategories(db: Db) {
  return db.catalogProductCategory.findMany({
    orderBy: [{ sortOrder: 'asc' }, { nameEn: 'asc' }],
    select: {
      id: true, code: true, parentId: true, nameEn: true, nameBn: true, scope: true, sortOrder: true, isActive: true,
      _count: { select: { products: true, children: true, productLinks: true } },
    },
  });
}

async function isAncestor(db: Db, candidateId: string, id: string): Promise<boolean> {
  let cur: string | null = candidateId;
  for (let i = 0; cur && i < 50; i++) {
    if (cur === id) return true;
    const row: { parentId: string | null } | null = await db.catalogProductCategory.findUnique({ where: { id: cur }, select: { parentId: true } });
    cur = row?.parentId ?? null;
  }
  return false;
}

export async function createCategory(db: Db, input: CategoryInput, actor: Actor) {
  if (input.parentId) await assertCategory(db, input.parentId);
  const c = await db.catalogProductCategory.create({
    data: {
      code: input.code,
      nameEn: input.nameEn,
      nameBn: input.nameBn ?? null,
      parentId: input.parentId ?? null,
      scope: input.scope ?? null,
      sortOrder: input.sortOrder ?? 0,
      isActive: input.isActive ?? true,
    },
  });
  await audit(db, { entity: 'CATEGORY', entityId: c.id, action: 'CREATE', actor, changes: { code: c.code, nameEn: c.nameEn } });
  return c;
}

export async function updateCategory(db: Db, id: string, patch: Loose<CategoryInput>, actor: Actor) {
  const before = await db.catalogProductCategory.findUnique({ where: { id } });
  if (!before) throw new CatalogError('NOT_FOUND', 'Category not found', 404);
  if (patch.parentId) {
    await assertCategory(db, patch.parentId);
    if (await isAncestor(db, patch.parentId, id)) throw new CatalogError('CYCLE', 'A category cannot sit under its own child', 422);
  }
  const changes = diff(before as unknown as Record<string, unknown>, patch as unknown as Record<string, unknown>);
  const c = await db.catalogProductCategory.update({ where: { id }, data: patch as unknown as Prisma.CatalogProductCategoryUncheckedUpdateInput });
  if (Object.keys(changes).length) await audit(db, { entity: 'CATEGORY', entityId: id, action: 'UPDATE', actor, changes });
  return c;
}

export async function deleteCategory(db: Db, id: string, actor: Actor) {
  const c = await db.catalogProductCategory.findUnique({ where: { id }, select: { id: true, code: true, _count: { select: { products: true, children: true, productLinks: true } } } });
  if (!c) throw new CatalogError('NOT_FOUND', 'Category not found', 404);
  if (c._count.children > 0) throw new CatalogError('HAS_CHILDREN', 'Move or delete the sub-categories first', 409);
  const used = Math.max(c._count.products, c._count.productLinks);
  if (used > 0) throw new CatalogError('HAS_PRODUCTS', `${used} products use this category. Move them first.`, 409);
  await db.catalogProductCategory.delete({ where: { id } });
  await audit(db, { entity: 'CATEGORY', entityId: id, action: 'DELETE', actor, changes: { code: c.code } });
}

// ───────────── Import (JSON or CSV, dry-run preview first) ─────────────

export type ImportResult = {
  dryRun: boolean;
  products: { created: number; updated: number };
  variants: { created: number; updated: number };
  sources: { created: number; updated: number; priceChanged: number };
  images: { added: number };
  errors: { code: string; message: string }[];
};

export async function importProducts(db: Db, rows: ImportProduct[], opts: { dryRun: boolean; actor: Actor | null }): Promise<ImportResult> {
  const res: ImportResult = {
    dryRun: opts.dryRun,
    products: { created: 0, updated: 0 },
    variants: { created: 0, updated: 0 },
    sources: { created: 0, updated: 0, priceChanged: 0 },
    images: { added: 0 },
    errors: [],
  };
  const cats = new Map((await db.catalogProductCategory.findMany({ select: { id: true, code: true } })).map((c) => [c.code, c.id]));

  for (const row of rows) {
    try {
      const categoryId = row.categoryCode ? cats.get(row.categoryCode) : undefined;
      if (row.categoryCode && !categoryId && !opts.dryRun) throw new CatalogError('UNKNOWN_CATEGORY', `Category ${row.categoryCode} does not exist`, 422);
      const existing = await db.catalogProduct.findUnique({ where: { code: row.code }, select: { id: true } });
      let productId: string | null = existing?.id ?? null;
      const brandRes = row.brand && !opts.dryRun ? await resolveBrand(db, row.brand) : null;
      const fields = {
        nameEn: row.nameEn,
        nameBn: row.nameBn ?? undefined,
        brand: brandRes ? brandRes.name : (row.brand ?? undefined),
        brandId: brandRes ? brandRes.id : undefined,
        manufacturer: row.manufacturer ?? undefined,
        categoryId: categoryId ?? undefined,
        audience: row.audience ?? undefined,
        description: row.description ?? undefined,
      };
      if (existing) {
        res.products.updated++;
        if (!opts.dryRun) await db.catalogProduct.update({ where: { id: existing.id }, data: defined(fields) as Prisma.CatalogProductUncheckedUpdateInput });
      } else {
        res.products.created++;
        if (!opts.dryRun) {
          const p = await db.catalogProduct.create({ data: { ...defined(fields), code: row.code, categoryId: categoryId ?? null, audience: row.audience ?? null, originTag: 'SOURCE_IMPORT' } as Prisma.CatalogProductUncheckedCreateInput });
          productId = p.id;
        }
      }

      // Variants: by code, else by name within the product
      const variantIdByCode = new Map<string, string>();
      for (const v of row.variants ?? []) {
        let vid: string | null = null;
        if (productId) {
          const found = v.code
            ? await db.catalogProductVariant.findFirst({ where: { productId, code: v.code }, select: { id: true } })
            : await db.catalogProductVariant.findFirst({ where: { productId, name: v.name }, select: { id: true } });
          vid = found?.id ?? null;
        }
        const vdata = {
          name: v.name,
          sku: v.sku ?? undefined,
          packSize: v.packSize ?? undefined,
          packUnit: v.packUnit ?? undefined,
          strength: v.strength ?? undefined,
          sellPriceBdt: v.sellPriceBdt ?? undefined,
        };
        if (vid) {
          res.variants.updated++;
          if (!opts.dryRun) await db.catalogProductVariant.update({ where: { id: vid }, data: defined(vdata) as Prisma.CatalogProductVariantUncheckedUpdateInput });
        } else {
          res.variants.created++;
          if (!opts.dryRun && productId) {
            const nv = await db.catalogProductVariant.create({ data: { ...defined(vdata), code: v.code ?? rnd('VAR-M'), productId, sellPriceBdt: v.sellPriceBdt ?? null } as Prisma.CatalogProductVariantUncheckedCreateInput });
            vid = nv.id;
          }
        }
        if (v.code) variantIdByCode.set(v.code, vid ?? '');
      }

      // Sources: by product + url. A changed price is written to the price history.
      for (const s of row.sources ?? []) {
        const variantId = s.variantCode ? variantIdByCode.get(s.variantCode) || null : null;
        const found = productId ? await db.catalogProductSource.findUnique({ where: { productId_url: { productId, url: s.url } } }) : null;
        if (found) {
          res.sources.updated++;
          const priceChanged = s.priceBdt !== null && s.priceBdt !== undefined && !same(found.priceBdt, s.priceBdt);
          if (priceChanged) res.sources.priceChanged++;
          if (!opts.dryRun) {
            await db.catalogProductSource.update({
              where: { id: found.id },
              data: defined({
                siteName: s.siteName,
                sourceProductId: s.sourceProductId ?? undefined,
                variantId: variantId ?? undefined,
                priceBdt: s.priceBdt ?? undefined,
                origPriceBdt: s.origPriceBdt ?? undefined,
                availability: s.availability ?? undefined,
                ...(priceChanged ? { lastSeenAt: new Date() } : {}),
              }) as Prisma.CatalogProductSourceUncheckedUpdateInput,
            });
            if (priceChanged) await recordPrice(db, found.id, s.priceBdt);
          }
        } else {
          res.sources.created++;
          if (!opts.dryRun && productId) {
            const ns = await db.catalogProductSource.create({
              data: {
                productId,
                variantId,
                siteName: s.siteName,
                url: s.url,
                sourceProductId: s.sourceProductId ?? null,
                priceBdt: s.priceBdt ?? null,
                origPriceBdt: s.origPriceBdt ?? null,
                availability: s.availability ?? null,
                lastSeenAt: s.priceBdt !== null && s.priceBdt !== undefined ? new Date() : null,
              },
            });
            await recordPrice(db, ns.id, s.priceBdt);
          }
        }
      }

      // Images: by product + source URL. The first image becomes the cover when there is none yet.
      for (const im of row.images ?? []) {
        const exists = productId ? await db.catalogProductImage.findFirst({ where: { productId, sourceUrl: im.sourceUrl }, select: { id: true } }) : null;
        if (exists) continue;
        res.images.added++;
        if (!opts.dryRun && productId) {
          const count = await db.catalogProductImage.count({ where: { productId } });
          const last = await db.catalogProductImage.findFirst({ where: { productId }, orderBy: { sortOrder: 'desc' }, select: { sortOrder: true } });
          const variantId = im.variantCode ? variantIdByCode.get(im.variantCode) || null : null;
          await db.catalogProductImage.create({
            data: { productId, variantId, sourceUrl: im.sourceUrl, sortOrder: (last?.sortOrder ?? 0) + 1, isCover: count === 0 },
          });
        }
      }
    } catch (e) {
      res.errors.push({ code: e instanceof CatalogError ? e.code : 'ROW_FAILED', message: `${row.code}: ${e instanceof Error ? e.message : 'failed'}` });
    }
  }

  if (!opts.dryRun) {
    await audit(db, {
      entity: 'IMPORT',
      action: 'IMPORT',
      actor: opts.actor,
      changes: { rows: rows.length, products: res.products, variants: res.variants, sources: res.sources, images: res.images, errors: res.errors.length },
    });
  }
  return res;
}

// CSV: one row per variant / source / image, grouped by product_code. Header names are fixed (see the template).
export const CSV_HEADERS = [
  'product_code', 'name_en', 'name_bn', 'brand', 'manufacturer', 'category_code', 'audience', 'description',
  'variant_code', 'variant_name', 'pack_size', 'pack_unit', 'strength', 'sku', 'sell_price_bdt',
  'source_site', 'source_url', 'source_product_id', 'source_price_bdt', 'source_orig_price_bdt', 'availability',
  'image_url',
];

export function parseCsv(text: string): string[][] {
  const src = text.replace(/^﻿/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i] as string;
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some((c) => c.trim() !== '')) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim() !== '')) rows.push(row);
  return rows;
}

export function importRowsFromCsv(text: string): { rows: ImportProduct[]; errors: { code: string; message: string }[] } {
  const table = parseCsv(text);
  const errors: { code: string; message: string }[] = [];
  const header = (table[0] ?? []).map((h) => h.trim());
  const missing = ['product_code', 'name_en'].filter((h) => !header.includes(h));
  if (missing.length) return { rows: [], errors: [{ code: 'CSV_HEADER', message: `Missing column(s): ${missing.join(', ')}` }] };
  const idx = (name: string) => header.indexOf(name);
  const get = (r: string[], name: string) => {
    const i = idx(name);
    const v = i >= 0 ? (r[i] ?? '').trim() : '';
    return v === '' ? null : v;
  };
  const num2 = (v: string | null, line: number, name: string): number | null => {
    if (v === null) return null;
    const n = Number(v.replace(/,/g, ''));
    if (!Number.isFinite(n) || n < 0) { errors.push({ code: 'CSV_VALUE', message: `Row ${line}: ${name} must be a number (got "${v}")` }); return null; }
    return n;
  };
  const byCode = new Map<string, ImportProduct>();
  for (let r = 1; r < table.length; r++) {
    const line = r + 1;
    const cells = table[r] ?? [];
    const code = get(cells, 'product_code');
    if (!code) { errors.push({ code: 'CSV_VALUE', message: `Row ${line}: product_code is empty` }); continue; }
    let p = byCode.get(code);
    if (!p) {
      p = {
        code,
        nameEn: get(cells, 'name_en') ?? '',
        nameBn: get(cells, 'name_bn'),
        brand: get(cells, 'brand'),
        manufacturer: get(cells, 'manufacturer'),
        categoryCode: get(cells, 'category_code'),
        audience: (get(cells, 'audience') as ImportProduct['audience']) ?? null,
        description: get(cells, 'description'),
        variants: [],
        sources: [],
        images: [],
      };
      byCode.set(code, p);
    }
    if (!p.nameEn) { const n = get(cells, 'name_en'); if (n) p.nameEn = n; }
    const variantCode = get(cells, 'variant_code');
    const variantName = get(cells, 'variant_name');
    if (variantName) {
      p.variants = [...(p.variants ?? []), {
        code: variantCode ?? undefined,
        name: variantName,
        sku: get(cells, 'sku'),
        packSize: get(cells, 'pack_size'),
        packUnit: get(cells, 'pack_unit'),
        strength: get(cells, 'strength'),
        sellPriceBdt: num2(get(cells, 'sell_price_bdt'), line, 'sell_price_bdt'),
      }];
    }
    const url = get(cells, 'source_url');
    if (url) {
      p.sources = [...(p.sources ?? []), {
        siteName: get(cells, 'source_site') ?? 'unknown',
        url,
        sourceProductId: get(cells, 'source_product_id'),
        variantCode,
        priceBdt: num2(get(cells, 'source_price_bdt'), line, 'source_price_bdt'),
        origPriceBdt: num2(get(cells, 'source_orig_price_bdt'), line, 'source_orig_price_bdt'),
        availability: get(cells, 'availability'),
      }];
    }
    const img = get(cells, 'image_url');
    if (img) p.images = [...(p.images ?? []), { sourceUrl: img, variantCode }];
  }
  const rows = [...byCode.values()];
  return { rows, errors };
}

// ───────────── Read-only helpers for the admin UI ─────────────

export async function getMeta(db: Db) {
  const [categories, products] = await Promise.all([listCategories(db), db.catalogProduct.count()]);
  return { categories, productCount: products };
}

export async function latestAudit(db: Db, productId: string) {
  return db.catalogProductAudit.findMany({ where: { productId }, orderBy: { createdAt: 'desc' }, take: 50 });
}

/** Numbers for the products dashboard strip and the "needs attention" filters. */
export async function getCatalogStats(db: Db) {
  const live = { archivedAt: null };
  const [total, archived, review, uncategorized, noBrand, noImage, unverified, outOfStock, sites, blocked, noPrice] = await Promise.all([
    db.catalogProduct.count({ where: { ...live, isActive: true } }),
    db.catalogProduct.count({ where: { archivedAt: { not: null } } }),
    db.catalogProduct.count({ where: { ...live, needsReview: true } }),
    db.catalogProduct.count({ where: { ...live, categoryId: null, categoryLinks: { none: {} } } }),
    db.catalogProduct.count({ where: { ...live, brandId: null } }),
    db.catalogProduct.count({ where: { ...live, images: { none: {} } } }),
    db.catalogProduct.count({
      where: { ...live, contentVerifiedAt: null, OR: [{ uses: { not: null } }, { ingredients: { not: null } }, { instructions: { not: null } }, { warnings: { not: null } }, { contraindications: { not: null } }] },
    }),
    db.catalogProduct.count({ where: { ...live, sources: { none: { availability: 'InStock', isActive: true } } } }),
    db.catalogProductSource.groupBy({ by: ['siteName'], _count: { _all: true }, orderBy: { _count: { siteName: 'desc' } } }),
    db.catalogProduct.count({ where: { ...live, isActive: false } }),
    db.catalogProduct.count({ where: { ...live, sources: { none: { isActive: true, priceBdt: { gt: 0 } } } } }),
  ]);
  return {
    total, archived, review, uncategorized, noBrand, noImage, unverified, outOfStock, blocked, noPrice,
    sites: sites.map((s) => ({ siteName: s.siteName, offers: s._count._all })),
  };
}

// ───────────── Live search ─────────────

/** Small result set for the search box: a few products, brands and categories that match what is typed. */
export async function suggest(db: Db, term: string) {
  const tokens = term.split(/\s+/).filter(Boolean).slice(0, 6);
  const like = (t: string) => ({ contains: t, mode: 'insensitive' as const });
  const productWhere: Prisma.CatalogProductWhereInput = {
    archivedAt: null,
    AND: tokens.map((t) => ({
      OR: [{ code: like(t) }, { nameEn: like(t) }, { nameBn: like(t) }, { brand: like(t) }, { variants: { some: { OR: [{ name: like(t) }, { sku: like(t) }] } } }],
    })),
  };
  const lower = term.toLowerCase();
  const [rows, productTotal, brands, categories] = await Promise.all([
    db.catalogProduct.findMany({
      where: productWhere,
      orderBy: [{ nameEn: 'asc' }],
      take: 40,
      select: {
        id: true, code: true, nameEn: true, brand: true, isActive: true,
        category: { select: { nameEn: true } },
        images: { orderBy: [{ isCover: 'desc' }, { sortOrder: 'asc' }], take: 1, select: { sourceUrl: true, publicUrl: true } },
        sources: { where: { isActive: true, priceBdt: { gt: 0 } }, select: { priceBdt: true } },
      },
    }),
    db.catalogProduct.count({ where: productWhere }),
    db.catalogBrand.findMany({
      where: { name: like(term) },
      orderBy: [{ products: { _count: 'desc' } }, { name: 'asc' }],
      take: 4,
      select: { id: true, name: true, _count: { select: { products: true } } },
    }),
    db.catalogProductCategory.findMany({
      where: { OR: [{ nameEn: like(term) }, { nameBn: like(term) }, { code: like(term) }] },
      orderBy: [{ nameEn: 'asc' }],
      take: 4,
      select: { id: true, nameEn: true, _count: { select: { productLinks: true } } },
    }),
  ]);
  const tier = (p: { code: string; nameEn: string }) => (p.code.toLowerCase() === lower ? 0 : p.nameEn.toLowerCase().startsWith(lower) ? 1 : 2);
  const products = [...rows].sort((a, b) => tier(a) - tier(b)).slice(0, 6).map(({ sources, images, ...p }) => {
    const prices = sources.map((s) => num(s.priceBdt)).filter((x): x is number => x !== null);
    return { ...p, image: images[0] ?? null, priceMin: prices.length ? Math.min(...prices) : null };
  });
  return { products, productTotal, brands, categories };
}

// ───────────── Bulk actions ─────────────

export async function bulkProducts(db: Db, body: BulkBody, actor: Actor) {
  const ids = [...new Set(body.ids)];
  const where = { id: { in: ids } };
  let data: Prisma.CatalogProductUncheckedUpdateManyInput | null = null;
  switch (body.action) {
    case 'block': data = { isActive: false }; break;
    case 'unblock': data = { isActive: true }; break;
    case 'archive': data = { archivedAt: new Date() }; break;
    case 'restore': data = { archivedAt: null }; break;
    case 'reviewDone': data = { needsReview: false }; break;
    case 'setBrand': {
      const bf = await brandFields(db, { brandId: body.brandId ?? null });
      data = { brandId: bf.brandId ?? null, brand: bf.brand ?? null };
      break;
    }
    case 'setCategory': {
      if (body.categoryId) await assertCategory(db, body.categoryId);
      data = { categoryId: body.categoryId ?? null };
      break;
    }
  }
  const affected = await db.$transaction(async (tx) => {
    const found = await tx.catalogProduct.findMany({ where, select: { id: true } });
    const real = found.map((f) => f.id);
    if (!real.length) return 0;
    await tx.catalogProduct.updateMany({ where: { id: { in: real } }, data: data! });
    if (body.action === 'setCategory') {
      await tx.catalogProductCategoryLink.deleteMany({ where: { productId: { in: real } } });
      if (body.categoryId) await tx.catalogProductCategoryLink.createMany({ data: real.map((productId) => ({ productId, categoryId: body.categoryId as string })) });
    }
    await tx.catalogProductAudit.create({
      data: {
        entity: 'PRODUCT', action: 'UPDATE', actorId: actor.id, actorEmail: actor.email,
        changes: json({ bulk: body.action, count: real.length, categoryId: body.categoryId ?? null, brandId: body.brandId ?? null, sample: real.slice(0, 20) }),
      },
    });
    return real.length;
  }, { timeout: 60000 });
  return { requested: ids.length, affected };
}

// ───────────── Analytics ─────────────

const BUCKETS: { label: string; min: number; max: number }[] = [
  { label: '< 200', min: 0, max: 200 },
  { label: '200–499', min: 200, max: 500 },
  { label: '500–999', min: 500, max: 1000 },
  { label: '1,000–2,499', min: 1000, max: 2500 },
  { label: '2,500–4,999', min: 2500, max: 5000 },
  { label: '5,000+', min: 5000, max: Number.POSITIVE_INFINITY },
];

export async function getAnalytics(db: Db) {
  const live: Prisma.CatalogProductWhereInput = { archivedAt: null };
  const [total, blocked, archived, withBrand, withCategory, withImage, withDesc, withPrice, inStock, multiSite, byBrand, byCat, bySiteAvail, priceRows, changes7, updates7] = await Promise.all([
    db.catalogProduct.count({ where: live }),
    db.catalogProduct.count({ where: { ...live, isActive: false } }),
    db.catalogProduct.count({ where: { archivedAt: { not: null } } }),
    db.catalogProduct.count({ where: { ...live, brandId: { not: null } } }),
    db.catalogProduct.count({ where: { ...live, OR: [{ categoryId: { not: null } }, { categoryLinks: { some: {} } }] } }),
    db.catalogProduct.count({ where: { ...live, images: { some: {} } } }),
    db.catalogProduct.count({ where: { ...live, OR: [{ longDescription: { not: null } }, { description: { not: null } }] } }),
    db.catalogProduct.count({ where: { ...live, sources: { some: { isActive: true, priceBdt: { gt: 0 } } } } }),
    db.catalogProduct.count({ where: { ...live, sources: { some: { isActive: true, availability: 'InStock' } } } }),
    db.catalogProductSource.groupBy({ by: ['productId'], where: { isActive: true }, having: { productId: { _count: { gt: 1 } } } }),
    db.catalogProduct.groupBy({ by: ['brandId'], where: { ...live, brandId: { not: null } }, _count: { _all: true }, orderBy: { _count: { brandId: 'desc' } }, take: 12 }),
    db.catalogProductCategoryLink.groupBy({ by: ['categoryId'], _count: { _all: true }, orderBy: { _count: { categoryId: 'desc' } }, take: 12 }),
    db.catalogProductSource.groupBy({ by: ['siteName', 'availability'], where: { isActive: true }, _count: { _all: true } }),
    db.catalogProductSource.findMany({ where: { isActive: true, priceBdt: { gt: 0 } }, select: { priceBdt: true } }),
    db.catalogProductAudit.count({ where: { createdAt: { gte: new Date(Date.now() - 7 * 86_400_000) } } }),
    db.catalogProductPrice.count({ where: { recordedAt: { gte: new Date(Date.now() - 7 * 86_400_000) } } }),
  ]);
  const [brandNames, catNames] = await Promise.all([
    db.catalogBrand.findMany({ where: { id: { in: byBrand.map((b) => b.brandId as string) } }, select: { id: true, name: true } }),
    db.catalogProductCategory.findMany({ where: { id: { in: byCat.map((c) => c.categoryId) } }, select: { id: true, nameEn: true } }),
  ]);
  const siteMap = new Map<string, { siteName: string; offers: number; inStock: number; outOfStock: number }>();
  for (const r of bySiteAvail) {
    const row = siteMap.get(r.siteName) ?? { siteName: r.siteName, offers: 0, inStock: 0, outOfStock: 0 };
    row.offers += r._count._all;
    if (r.availability === 'InStock') row.inStock += r._count._all;
    if (r.availability === 'OutOfStock') row.outOfStock += r._count._all;
    siteMap.set(r.siteName, row);
  }
  const prices = priceRows.map((p) => num(p.priceBdt)).filter((x): x is number => x !== null).sort((a, b) => a - b);
  const median = prices.length ? prices[Math.floor(prices.length / 2)]! : null;
  const avg = prices.length ? prices.reduce((a, b) => a + b, 0) / prices.length : null;
  return {
    totals: { total, blocked, archived, inStock, outOfStock: total - inStock, multiSite: multiSite.length },
    completeness: { total, withBrand, withCategory, withImage, withDescription: withDesc, withPrice },
    byBrand: byBrand.map((b) => ({ id: b.brandId as string, name: brandNames.find((n) => n.id === b.brandId)?.name ?? '—', products: b._count._all })),
    byCategory: byCat.map((c) => ({ id: c.categoryId, name: catNames.find((n) => n.id === c.categoryId)?.nameEn ?? '—', products: c._count._all })),
    bySite: [...siteMap.values()].sort((a, b) => b.offers - a.offers),
    priceBuckets: BUCKETS.map((b) => ({ label: b.label, count: prices.filter((p) => p >= b.min && p < b.max).length })),
    price: { median, average: avg === null ? null : Math.round(avg), min: prices[0] ?? null, max: prices[prices.length - 1] ?? null, sampled: prices.length },
    activity7d: { changes: changes7, priceRecords: updates7 },
  };
}

// ───────────── Activity log ─────────────

export async function listAudit(db: Db, q: AuditQuery) {
  const where: Prisma.CatalogProductAuditWhereInput = {
    ...(q.entity ? { entity: q.entity } : {}),
    ...(q.action ? { action: q.action } : {}),
    ...(q.productId ? { productId: q.productId } : {}),
  };
  const [total, rows] = await Promise.all([
    db.catalogProductAudit.count({ where }),
    db.catalogProductAudit.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
  ]);
  const ids = [...new Set(rows.map((r) => r.productId).filter((x): x is string => !!x))];
  const prods = ids.length ? await db.catalogProduct.findMany({ where: { id: { in: ids } }, select: { id: true, code: true, nameEn: true } }) : [];
  return {
    total, page: q.page, pageSize: q.pageSize,
    items: rows.map((r) => ({ ...r, product: prods.find((p) => p.id === r.productId) ?? null })),
  };
}
