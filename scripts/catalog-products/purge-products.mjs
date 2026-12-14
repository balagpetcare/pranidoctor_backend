// Removes the imported SHOP PRODUCT data (products, variants, sources, prices, images, product categories, brands).
// Medicines are NOT touched (separate tables: CatalogMedicine*). Products created by hand (originTag MANUAL) are kept.
//   npx tsx scripts/catalog-products/purge-products.mjs                                   # DRY RUN: only counts
//   npx tsx scripts/catalog-products/purge-products.mjs --apply --confirm=DELETE-PRODUCTS # deletes
// Take a database backup first (see the pg_dump line in the hand-over note). The old source file
// data/catalog-import/pranidoctor_products.json stays, so import-products.mjs can bring the old data back.
import { writeFileSync, mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const APPLY = args.includes('--apply');
const CONFIRMED = args.includes('--confirm=DELETE-PRODUCTS');
const here = dirname(fileURLToPath(import.meta.url));
const { openDb } = await import('../catalog-medicine/db.js');
const { prisma, close } = await openDb();

const where = { OR: [{ originTag: null }, { originTag: { not: 'MANUAL' } }] };
try {
  const [products, manual, variants, sources, prices, images, cats, brands] = await Promise.all([
    prisma.catalogProduct.count({ where }),
    prisma.catalogProduct.count({ where: { originTag: 'MANUAL' } }),
    prisma.catalogProductVariant.count({ where: { product: where } }),
    prisma.catalogProductSource.count({ where: { product: where } }),
    prisma.catalogProductPrice.count({ where: { source: { product: where } } }),
    prisma.catalogProductImage.count({ where: { product: where } }),
    prisma.catalogProductCategory.count(),
    prisma.catalogBrand.count(),
  ]);
  const plan = { productsToDelete: products, manualProductsKept: manual, variants, sources, priceRows: prices, images, productCategories: cats, brands };
  console.log(APPLY && CONFIRMED ? 'DELETING' : 'DRY RUN (nothing deleted)');
  console.log(JSON.stringify(plan, null, 1));
  if (!APPLY) { console.log('To delete: add  --apply --confirm=DELETE-PRODUCTS'); process.exit(0); }
  if (!CONFIRMED) { console.log('Refused: --apply needs --confirm=DELETE-PRODUCTS'); process.exit(1); }

  // light snapshot of what is removed (codes + names) for the record
  const rows = await prisma.catalogProduct.findMany({ where, select: { code: true, nameEn: true, brand: true } });
  const dir = resolve(here, '../../../data/backups');
  mkdirSync(dir, { recursive: true });
  const file = resolve(dir, `purged-products-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  writeFileSync(file, JSON.stringify({ plan, products: rows }));
  console.log(`snapshot: ${file}`);

  await prisma.$transaction(async (tx) => {
    await tx.catalogProduct.deleteMany({ where });           // variants, sources, prices, images, category links cascade
    await tx.catalogProductCategory.updateMany({ data: { parentId: null } });
    await tx.catalogProductCategory.deleteMany({});          // manual products fall back to "no category"
    await tx.catalogBrand.deleteMany({});                    // manual products keep their brand text
    await tx.catalogProductAudit.create({ data: { entity: 'IMPORT', action: 'DELETE', changes: plan, actorEmail: 'purge-products.mjs' } });
  }, { timeout: 600000, maxWait: 60000 });
  console.log('DONE. Medicines were not touched.');
} finally {
  await close();
}
