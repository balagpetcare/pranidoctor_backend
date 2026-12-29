import { prisma, disconnectPrisma } from '../../src/compat/legacy-prisma.js';

async function main() {
  const maps = await prisma.shopCategoryMap.findMany({ select: { categoryId: true, categoryCode: true } });
  const mapped = new Set(maps.map((row) => row.categoryId));
  const byCode = new Map(maps.map((row) => [row.categoryCode, row.categoryId] as const));

  // The catalogue keys products by its own category id; the shop mapping is keyed the same way.
  const counts = await prisma.catalogProduct.groupBy({
    by: ['categoryId'],
    _count: { _all: true },
    where: { isActive: true },
  });
  const unmapped = counts
    .map((row) => ({ code: row.categoryId ?? '', products: row._count._all }))
    .filter((row) => !mapped.has(row.code) && !byCode.has(row.code) && row.products > 0)
    .sort((a, b) => b.products - a.products);
  console.log(
    `mappingRows=${maps.length} productCategories=${counts.length} unmappedWithProducts=${unmapped.length}`,
  );
  for (const row of unmapped.slice(0, 40)) {
    const known = row.code
      ? await prisma.catalogCategory.findUnique({ where: { id: row.code }, select: { key: true, nameBn: true } })
      : null;
    console.log(`${row.code || '(none)'}\t${row.products}\t${known?.key ?? '?'}\t${known?.nameBn ?? '?'}`);
  }
}

main()
  .then(async () => {
    await disconnectPrisma();
    process.exit(0);
  })
  .catch(async (error) => {
    console.error(error);
    await disconnectPrisma();
    process.exit(1);
  });
