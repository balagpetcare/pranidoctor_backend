// Creates a brand for every distinct product "brand" text and links the products to it.
//   npx tsx scripts/catalog-products/backfill-brands.mjs            # DRY RUN: counts only
//   npx tsx scripts/catalog-products/backfill-brands.mjs --apply    # writes (safe to repeat)
// "Royal Canin", "royal canin" and "ROYAL  CANIN" become one brand (spelling used by most products wins).
const APPLY = process.argv.includes('--apply');
const { openDb } = await import('../catalog-medicine/db.js');
const { prisma, close } = await openDb();
const svc = await import('../../src/modules/catalog-brand/catalog-brand.service.ts');
try {
  const res = await svc.backfillBrands(prisma, { dryRun: !APPLY });
  console.log(APPLY ? 'APPLIED' : 'DRY RUN (nothing written)');
  console.log(JSON.stringify(res, null, 1));
  if (APPLY) {
    const [brands, linked, unlinked] = await Promise.all([
      prisma.catalogBrand.count(),
      prisma.catalogProduct.count({ where: { brandId: { not: null } } }),
      prisma.catalogProduct.count({ where: { brandId: null } }),
    ]);
    console.log(`brands: ${brands}, products linked: ${linked}, products without brand: ${unlinked}`);
  }
} finally {
  await close();
}
