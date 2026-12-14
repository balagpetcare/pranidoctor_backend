// Loads the catalogue JSON (data/catalog-import/pranidoctor_products.json) into the product tables.
//   npx tsx scripts/catalog-products/import-products.mjs              # DRY RUN: counts only, writes nothing
//   npx tsx scripts/catalog-products/import-products.mjs --apply      # writes (safe to re-run: matches by code/url)
//   npx tsx scripts/catalog-products/import-products.mjs --apply --limit 500   # first 500 products only (test)
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const FILE = resolve(here, '../../../data/catalog-import/pranidoctor_products.json');
const args = process.argv.slice(2);
const APPLY = args.includes('--apply');
const LIMIT = Number(args[args.indexOf('--limit') + 1] ?? NaN);
const CHUNK = 200;

const { openDb } = await import('../catalog-medicine/db.js');
const { prisma, close } = await openDb();
const svc = await import('../../src/modules/catalog-product/catalog-product.service.ts');
const schemas = await import('../../src/modules/catalog-product/catalog-product.schemas.ts');

const AUD = new Set(['PET', 'VET', 'FARM']);
const doc = JSON.parse(readFileSync(FILE, 'utf8'));
const actor = { id: 'cli', email: 'import-products.mjs' };

try {
  // 1. Categories (parents first)
  const cats = doc.categories ?? [];
  const byCode = new Map(cats.map((c) => [c.code, c]));
  const ordered = [];
  const seen = new Set();
  const visit = (c) => {
    if (!c || seen.has(c.code)) return;
    if (c.parent_code) visit(byCode.get(c.parent_code));
    seen.add(c.code);
    ordered.push(c);
  };
  cats.forEach(visit);
  console.log(`categories in file: ${cats.length}`);
  if (APPLY) {
    for (const c of ordered) {
      const parent = c.parent_code ? await prisma.catalogProductCategory.findUnique({ where: { code: c.parent_code }, select: { id: true } }) : null;
      const data = { nameEn: c.name_en ?? c.code, nameBn: c.name_bn ?? null, scope: c.scope ?? null, parentId: parent?.id ?? null };
      await prisma.catalogProductCategory.upsert({ where: { code: c.code }, update: data, create: { code: c.code, ...data } });
    }
    console.log('categories written');
  }

  // 2. Products -> import rows (same shape the API and CSV use)
  let products = doc.products ?? [];
  if (Number.isFinite(LIMIT)) products = products.slice(0, LIMIT);
  const rows = [];
  let invalid = 0;
  for (const p of products) {
    const row = {
      code: p.code,
      nameEn: p.name_en ?? p.name ?? '',
      nameBn: p.name_bn ?? null,
      brand: p.brand ?? null,
      manufacturer: p.manufacturer ?? null,
      categoryCode: p.category_code ?? null,
      audience: AUD.has(p.audience) ? p.audience : null,
      description: p.description ?? null,
      variants: [],
      sources: [],
      images: [],
    };
    // Two source shapes exist in the file: "listing" (one) or "listings" (many), and "name" or "size" for the variant.
    (p.variants ?? []).forEach((v, vi) => {
      const listings = [...(Array.isArray(v.listings) ? v.listings : []), ...(v.listing ? [v.listing] : [])];
      const siteName = listings.find((l) => l?.name_on_site)?.name_on_site;
      const name = v.name ?? siteName ?? (v.size ? `${row.nameEn} ${v.size}` : row.nameEn);
      const code = v.code ?? `${p.code}-V${vi + 1}`;
      row.variants.push({
        code, name, sku: v.sku ?? null, packSize: v.pack_size ?? v.size ?? null, packUnit: v.pack_unit ?? null,
        strength: v.strength ?? null, sellPriceBdt: typeof v.price_sell_bdt === 'number' ? v.price_sell_bdt : null,
      });
      for (const l of listings) {
        if (!l?.url) continue;
        row.sources.push({
          siteName: l.source ?? 'unknown', url: l.url, sourceProductId: l.source_id ? String(l.source_id) : null,
          variantCode: code, priceBdt: l.price_bdt ?? null, origPriceBdt: l.orig_price_bdt ?? null, availability: l.availability ?? null,
        });
      }
      for (const im of v.images ?? []) {
        const u = typeof im === 'string' ? im : im?.url;
        if (u) row.images.push({ sourceUrl: u, variantCode: code });
      }
    });
    const check = schemas.importProductSchema.safeParse(row);
    if (!check.success) { invalid++; if (invalid <= 5) console.log('skip', p.code, check.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')); continue; }
    rows.push(check.data);
  }
  console.log(`products to import: ${rows.length} (invalid, skipped: ${invalid})`);

  // 3. Import in chunks
  const total = { products: { created: 0, updated: 0 }, variants: { created: 0, updated: 0 }, sources: { created: 0, updated: 0, priceChanged: 0 }, images: { added: 0 }, errors: [] };
  for (let i = 0; i < rows.length; i += CHUNK) {
    const r = await svc.importProducts(prisma, rows.slice(i, i + CHUNK), { dryRun: !APPLY, actor });
    total.products.created += r.products.created; total.products.updated += r.products.updated;
    total.variants.created += r.variants.created; total.variants.updated += r.variants.updated;
    total.sources.created += r.sources.created; total.sources.updated += r.sources.updated; total.sources.priceChanged += r.sources.priceChanged;
    total.images.added += r.images.added; total.errors.push(...r.errors);
    process.stdout.write(`\r${Math.min(i + CHUNK, rows.length)}/${rows.length}`);
  }
  console.log(`\n${APPLY ? 'APPLIED' : 'DRY RUN (nothing written)'}`);
  console.log(JSON.stringify(total, null, 1));
  console.log(`errors: ${total.errors.length}${total.errors.length ? ' (first: ' + total.errors[0].message + ')' : ''}`);
} finally {
  await close();
}
