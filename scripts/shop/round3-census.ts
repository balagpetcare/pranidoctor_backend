/**
 * Round 3 census: the figures the shop report needs, read-only.
 *
 * - how many source categories are unmapped, and how many products they hold (B2);
 * - how many products and medicines are visible with the new rule (A1);
 * - the impossible source prices, grouped by site (B6);
 * - how many upazilas carry coordinates (F6);
 * - the department totals so the sum can be compared (B2).
 *
 * Read-only: it never writes.
 *   npx tsx scripts/shop/round3-census.ts
 */
import { prisma, disconnectPrisma } from '../../src/compat/legacy-prisma.js';

async function main(): Promise<void> {
  const [productsActive, medicinesActive] = await Promise.all([
    prisma.catalogProduct.count({ where: { isActive: true, archivedAt: null } }),
    prisma.catalogMedicine.count({ where: { isActive: true, reviewStatus: 'ACTIVE' } }),
  ]);
  console.log(`visibleProducts=${productsActive} visibleMedicines=${medicinesActive} sum=${productsActive + medicinesActive}`);

  const maps = await prisma.shopCategoryMap.findMany({ select: { categoryId: true, categoryCode: true, departmentKey: true } });
  const mappedIds = new Set(maps.map((m) => m.categoryId));
  const mappedCodes = new Set(maps.map((m) => m.categoryCode));

  const grouped = await prisma.catalogProduct.groupBy({
    by: ['categoryId'],
    where: { isActive: true, archivedAt: null },
    _count: { _all: true },
  });
  const unmapped = grouped
    .filter((row) => row.categoryId && !mappedIds.has(row.categoryId) && !mappedCodes.has(row.categoryId))
    .map((row) => ({ categoryId: row.categoryId as string, products: row._count._all }))
    .sort((a, b) => b.products - a.products);
  const unmappedProducts = unmapped.reduce((sum, row) => sum + row.products, 0);
  const withoutCategory = grouped.filter((row) => row.categoryId === null).reduce((sum, row) => sum + row._count._all, 0);
  console.log(`categories=${grouped.length} unmappedCategories=${unmapped.length} unmappedProducts=${unmappedProducts} productsWithoutCategory=${withoutCategory}`);
  const knowns = await prisma.catalogProductCategory.findMany({ select: { id: true, code: true, nameEn: true, nameBn: true } });
  const knownById = new Map(knowns.map((row) => [row.id, row]));
  const knownByKey = new Map(knowns.map((row) => [row.code, row]));
  for (const row of unmapped.slice(0, 40)) {
    const known = knownById.get(row.categoryId) ?? knownByKey.get(row.categoryId);
    console.log(`  UNMAPPED ${row.categoryId} products=${row.products} code=${known?.code ?? '?'} name="${known?.nameEn ?? '?'}" bn="${known?.nameBn ?? '?'}"`);
  }

  const departments = await prisma.shopDepartment.findMany({ orderBy: { sortOrder: 'asc' }, select: { key: true, nameEn: true } });
  console.log(`departments=${departments.length} ${departments.map((d) => d.key).join(',')}`);

  // Source prices that cannot be true: more than 3x or less than a third of ours.
  const variants = await prisma.catalogProductVariant.findMany({
    where: { isActive: true, sellPriceBdt: { not: null } },
    select: { id: true, code: true, sellPriceBdt: true, sources: { select: { siteName: true, priceBdt: true, lastSeenAt: true } } },
  });
  const bySite = new Map<string, { suspicious: number; total: number }>();
  const examples: Array<{ code: string; ours: number; site: string; theirs: number; ratio: number }> = [];
  for (const variant of variants) {
    const ours = Number(variant.sellPriceBdt);
    if (!Number.isFinite(ours) || ours <= 0) continue;
    for (const source of variant.sources) {
      if (source.priceBdt === null) continue;
      const theirs = Number(source.priceBdt);
      const entry = bySite.get(source.siteName) ?? { suspicious: 0, total: 0 };
      entry.total += 1;
      const ratio = theirs / ours;
      if (ratio > 3 || ratio < 1 / 3) {
        entry.suspicious += 1;
        examples.push({ code: variant.code, ours, site: source.siteName, theirs, ratio: Math.round(ratio * 100) / 100 });
      }
      bySite.set(source.siteName, entry);
    }
  }
  console.log(`sourcePriceRows=${[...bySite.values()].reduce((s, v) => s + v.total, 0)}`);
  for (const [site, entry] of bySite) console.log(`  SITE ${site} total=${entry.total} suspicious=${entry.suspicious}`);
  examples.sort((a, b) => b.ratio - a.ratio);
  console.log('  worst examples (by ratio):');
  for (const row of examples.slice(0, 10)) {
    console.log(`    ${row.code} ours=${row.ours} site=${row.site} theirs=${row.theirs} x${row.ratio}`);
  }

  const areaCounts = await prisma.area.groupBy({ by: ['type'], _count: { _all: true } });
  console.log(`areaUnits ${areaCounts.map((a) => `${a.type}=${a._count._all}`).join(' ')} withCoordinates=0 (the Area table carries no latitude/longitude column)`);
}

main()
  .then(async () => {
    await disconnectPrisma();
    process.exit(0);
  })
  .catch(async (error) => {
    console.error(error instanceof Error ? error.message : error);
    await disconnectPrisma();
    process.exit(1);
  });
