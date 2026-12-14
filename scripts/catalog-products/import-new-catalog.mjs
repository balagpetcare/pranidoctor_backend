// Loads data/products-all-details (catalog.json + categories.json) into the product tables.
//   npx tsx scripts/catalog-products/import-new-catalog.mjs                 # DRY RUN: counts + checks, writes nothing
//   npx tsx scripts/catalog-products/import-new-catalog.mjs --apply         # writes
//   add --limit 200 to try the first 200 products; --include-bdpetmart to also load that held-back site
// Run purge-products.mjs first for a clean start. Safe to re-run: products whose code already exists are skipped.
import { randomUUID } from 'node:crypto';
import { loadNewCatalog } from './new-catalog.mjs';

const args = process.argv.slice(2);
const APPLY = args.includes('--apply');
const LIMIT = Number(args[args.indexOf('--limit') + 1] ?? NaN);
const { openDb } = await import('../catalog-medicine/db.js');
const { prisma, close } = await openDb();
const { brandKey } = await import('../../src/modules/catalog-brand/catalog-brand.service.ts');

const id = () => randomUUID().replace(/-/g, '');
const chunks = (a, n) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, (i + 1) * n));

try {
  let { categories, products, brands, report } = loadNewCatalog({ includeHeld: args.includes('--include-bdpetmart') });
  if (Number.isFinite(LIMIT)) products = products.slice(0, LIMIT);
  console.log(JSON.stringify(report, null, 1));

  const existing = new Set((await prisma.catalogProduct.findMany({ select: { code: true } })).map((p) => p.code));
  const fresh = products.filter((p) => !existing.has(p.code));
  console.log(`products to create: ${fresh.length} (already in DB, skipped: ${products.length - fresh.length})`);
  if (!APPLY) { console.log('DRY RUN (nothing written). Add --apply to write.'); process.exit(0); }

  // categories (flat)
  const catId = new Map();
  for (const c of categories) {
    const row = await prisma.catalogProductCategory.upsert({
      where: { code: c.code }, update: { nameEn: c.nameEn, scope: c.scope },
      create: { code: c.code, nameEn: c.nameEn, scope: c.scope, sortOrder: c.sortOrder }, select: { id: true },
    });
    catId.set(c.code, row.id);
  }
  // brands
  const brandId = new Map();
  for (const b of brands) {
    const key = brandKey(b.name);
    const row = await prisma.catalogBrand.upsert({ where: { nameKey: key }, update: {}, create: { name: b.name, nameKey: key }, select: { id: true } });
    brandId.set(key, row.id);
  }
  console.log(`categories ${catId.size}, brands ${brandId.size} ready`);

  const now = new Date();
  const tot = { products: 0, variants: 0, sources: 0, prices: 0, images: 0, links: 0 };
  for (const part of chunks(fresh, 300)) {
    const P = [], V = [], S = [], PR = [], I = [], L = [];
    for (const p of part) {
      const pid = id();
      const bid = p.brandName ? brandId.get(brandKey(p.brandName)) ?? null : null;
      P.push({
        id: pid, code: p.code, nameEn: p.nameEn, brand: p.brandName, brandId: bid, categoryId: p.categoryCodes[0] ? catId.get(p.categoryCodes[0]) : null,
        audience: 'PET', originTag: 'SOURCE_IMPORT', description: p.description, shortDescription: p.shortDescription, longDescription: p.longDescription,
        uses: p.uses, ingredients: p.ingredients, instructions: p.instructions, warnings: p.warnings, contraindications: p.contraindications,
        contentMeta: p.contentMeta, matchMethod: p.matchMethod, matchConfidence: p.matchConfidence, needsReview: p.needsReview,
      });
      for (const code of p.categoryCodes) L.push({ productId: pid, categoryId: catId.get(code) });
      p.images.forEach((u, i) => I.push({ id: id(), productId: pid, sourceUrl: u, sortOrder: i, isCover: i === 0 }));
      for (const v of p.variants) {
        const vid = id();
        V.push({ id: vid, code: v.code, productId: pid, name: v.name, sku: v.sku, stockStatus: v.stockStatus });
        for (const s of v.sources) {
          const sid = id();
          S.push({ id: sid, productId: pid, variantId: vid, siteName: s.siteName, url: s.url, sourceProductId: s.sourceProductId, priceBdt: s.priceBdt, origPriceBdt: s.origPriceBdt, availability: s.availability, lastSeenAt: now });
          if (s.priceBdt != null) PR.push({ id: id(), sourceId: sid, priceBdt: s.priceBdt, recordedAt: now });
        }
      }
    }
    await prisma.$transaction(async (tx) => {
      await tx.catalogProduct.createMany({ data: P });
      await tx.catalogProductVariant.createMany({ data: V });
      await tx.catalogProductSource.createMany({ data: S });
      for (const c of chunks(PR, 3000)) await tx.catalogProductPrice.createMany({ data: c });
      for (const c of chunks(I, 3000)) await tx.catalogProductImage.createMany({ data: c });
      await tx.catalogProductCategoryLink.createMany({ data: L, skipDuplicates: true });
    }, { timeout: 300000, maxWait: 60000 });
    tot.products += P.length; tot.variants += V.length; tot.sources += S.length; tot.prices += PR.length; tot.images += I.length; tot.links += L.length;
    process.stdout.write(`\r${tot.products}/${fresh.length}`);
  }
  await prisma.catalogProductAudit.create({ data: { entity: 'IMPORT', action: 'IMPORT', changes: { file: 'products-all-details/catalog.json', ...tot, report }, actorEmail: 'import-new-catalog.mjs' } });
  console.log(`\nAPPLIED ${JSON.stringify(tot)}`);
} finally {
  await close();
}
