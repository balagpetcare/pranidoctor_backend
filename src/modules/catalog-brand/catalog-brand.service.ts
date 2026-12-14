import type { Prisma } from '../../generated/prisma/index.js';
import { prisma } from '../../legacy/web/lib/prisma.js';
import { CatalogError } from '../catalog-product/catalog-product.service.js';
import type { BrandCreate, BrandListQuery, BrandPatch } from './catalog-brand.schemas.js';

type Db = typeof prisma;
type Actor = { id: string; email: string };

export const cleanBrandName = (s: string) => s.trim().replace(/\s+/g, ' ');
export const brandKey = (s: string) => cleanBrandName(s).toLowerCase();
const defined = <T extends object>(o: T): Partial<T> =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;

async function audit(db: Db, action: string, brandId: string, actor: Actor | null, changes: unknown) {
  await db.catalogProductAudit.create({
    data: {
      entity: 'BRAND',
      entityId: brandId,
      action,
      changes: changes as Prisma.InputJsonValue,
      actorId: actor?.id ?? null,
      actorEmail: actor?.email ?? null,
    },
  });
}

/** Finds a brand by name (ignoring case and extra spaces) or creates it. Used by products and imports. */
export async function resolveBrand(db: Db, name: string): Promise<{ id: string; name: string }> {
  const clean = cleanBrandName(name);
  if (!clean) throw new CatalogError('BRAND_EMPTY', 'Brand name is empty', 422);
  const key = brandKey(clean);
  const found = await db.catalogBrand.findUnique({ where: { nameKey: key }, select: { id: true, name: true } });
  if (found) return found;
  try {
    return await db.catalogBrand.create({ data: { name: clean, nameKey: key }, select: { id: true, name: true } });
  } catch (e) {
    // created at the same moment by another request
    const again = await db.catalogBrand.findUnique({ where: { nameKey: key }, select: { id: true, name: true } });
    if (again) return again;
    throw e;
  }
}

export async function listBrands(db: Db, q: BrandListQuery) {
  const and: Prisma.CatalogBrandWhereInput[] = [];
  if (q.status === 'active') and.push({ isActive: true });
  if (q.status === 'hidden') and.push({ isActive: false });
  if (q.q) {
    const like = { contains: q.q, mode: 'insensitive' as const };
    and.push({ OR: [{ name: like }, { nameBn: like }] });
  }
  const where: Prisma.CatalogBrandWhereInput = { AND: and };
  const [total, items, all, active, withoutBrand] = await Promise.all([
    db.catalogBrand.count({ where }),
    db.catalogBrand.findMany({
      where,
      orderBy: q.sort === 'products' ? [{ products: { _count: 'desc' } }, { name: 'asc' }] : [{ name: 'asc' }, { id: 'asc' }],
      skip: (q.page - 1) * q.pageSize,
      take: q.pageSize,
      include: { _count: { select: { products: true } } },
    }),
    db.catalogBrand.count(),
    db.catalogBrand.count({ where: { isActive: true } }),
    db.catalogProduct.count({ where: { brandId: null, archivedAt: null } }),
  ]);
  return { total, page: q.page, pageSize: q.pageSize, items, stats: { all, active, hidden: all - active, productsWithoutBrand: withoutBrand } };
}

/** Light list for dropdowns and suggestions. */
export async function brandOptions(db: Db) {
  return db.catalogBrand.findMany({ where: { isActive: true }, orderBy: { name: 'asc' }, select: { id: true, name: true } });
}

export async function getBrand(db: Db, id: string) {
  return db.catalogBrand.findUnique({ where: { id }, include: { _count: { select: { products: true } } } });
}

export async function createBrand(db: Db, input: BrandCreate, actor: Actor) {
  const name = cleanBrandName(input.name);
  const key = brandKey(name);
  if (await db.catalogBrand.findUnique({ where: { nameKey: key }, select: { id: true } })) {
    throw new CatalogError('DUPLICATE', 'A brand with this name already exists', 409);
  }
  const b = await db.catalogBrand.create({
    data: {
      name,
      nameKey: key,
      nameBn: input.nameBn ?? null,
      website: input.website ?? null,
      logoUrl: input.logoUrl ?? null,
      notes: input.notes ?? null,
      isActive: input.isActive ?? true,
    },
  });
  await audit(db, 'CREATE', b.id, actor, { name });
  return b;
}

export async function updateBrand(db: Db, id: string, patch: BrandPatch, actor: Actor) {
  const before = await db.catalogBrand.findUnique({ where: { id } });
  if (!before) throw new CatalogError('NOT_FOUND', 'Brand not found', 404);
  const data: Record<string, unknown> = { ...defined(patch) };
  let renamed: string | null = null;
  if (patch.name !== undefined) {
    const name = cleanBrandName(patch.name);
    const key = brandKey(name);
    const clash = await db.catalogBrand.findUnique({ where: { nameKey: key }, select: { id: true } });
    if (clash && clash.id !== id) throw new CatalogError('DUPLICATE', 'Another brand already has this name. Use Merge to combine them.', 409);
    data['name'] = name;
    data['nameKey'] = key;
    if (name !== before.name) renamed = name;
  }
  const after = await db.catalogBrand.update({ where: { id }, data: data as Prisma.CatalogBrandUncheckedUpdateInput });
  if (renamed) await db.catalogProduct.updateMany({ where: { brandId: id }, data: { brand: renamed } });
  await audit(db, 'UPDATE', id, actor, { from: before.name, to: after.name, fields: Object.keys(patch) });
  return after;
}

export async function deleteBrand(db: Db, id: string, actor: Actor) {
  const b = await db.catalogBrand.findUnique({ where: { id }, include: { _count: { select: { products: true } } } });
  if (!b) throw new CatalogError('NOT_FOUND', 'Brand not found', 404);
  if (b._count.products > 0) {
    throw new CatalogError('IN_USE', `${b._count.products} product(s) use this brand. Merge it into another brand, or hide it instead.`, 409);
  }
  await db.catalogBrand.delete({ where: { id } });
  await audit(db, 'DELETE', id, actor, { name: b.name });
}

/** Moves every product of `sourceId` to `targetId`, then removes the source brand. */
export async function mergeBrands(db: Db, sourceId: string, targetId: string, actor: Actor) {
  const [src, dst] = await Promise.all([
    db.catalogBrand.findUnique({ where: { id: sourceId } }),
    db.catalogBrand.findUnique({ where: { id: targetId } }),
  ]);
  if (!src || !dst) throw new CatalogError('NOT_FOUND', 'Brand not found', 404);
  const moved = await db.catalogProduct.updateMany({ where: { brandId: sourceId }, data: { brandId: targetId, brand: dst.name } });
  await db.catalogBrand.delete({ where: { id: sourceId } });
  await audit(db, 'MERGE', targetId, actor, { from: src.name, into: dst.name, products: moved.count });
  return { moved: moved.count, target: dst };
}

/** Creates a brand for every distinct product `brand` text and links the products. Safe to repeat. */
export async function backfillBrands(db: Db, opts: { dryRun: boolean }) {
  const rows = await db.catalogProduct.groupBy({ by: ['brand'], where: { brandId: null, brand: { not: null } }, _count: { _all: true } });
  const byKey = new Map<string, { names: Map<string, number>; count: number }>();
  for (const r of rows) {
    const raw = r.brand ?? '';
    const clean = cleanBrandName(raw);
    if (!clean) continue;
    const e = byKey.get(brandKey(clean)) ?? { names: new Map(), count: 0 };
    e.names.set(clean, (e.names.get(clean) ?? 0) + r._count._all);
    e.count += r._count._all;
    byKey.set(brandKey(clean), e);
  }
  let brandsCreated = 0;
  let linked = 0;
  for (const [key, e] of byKey) {
    // display name = the spelling used by most products
    const display = [...e.names.entries()].sort((a, b) => b[1] - a[1])[0]![0];
    const existing = await db.catalogBrand.findUnique({ where: { nameKey: key }, select: { id: true, name: true } });
    if (!existing) brandsCreated++;
    linked += e.count;
    if (opts.dryRun) continue;
    const brand = existing ?? (await db.catalogBrand.create({ data: { name: display, nameKey: key }, select: { id: true, name: true } }));
    for (const spelling of e.names.keys()) {
      await db.catalogProduct.updateMany({ where: { brandId: null, brand: spelling }, data: { brandId: brand.id, brand: brand.name } });
    }
  }
  return { dryRun: opts.dryRun, distinctBrands: byKey.size, brandsCreated, productsToLink: linked };
}
