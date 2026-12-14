// Reads data/products-all-details/{catalog,categories}.json and turns it into rows shaped like our product tables.
// Pure data work, no database. Used by import-new-catalog.mjs; run it alone for a report:
//   node scripts/catalog-products/new-catalog.mjs [--include-bdpetmart]
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const DIR = resolve(here, '../../../data/products-all-details');

// Not real brands: seller names, origin words and product-type words that landed in the brand column.
const NOT_A_BRAND = new Set(['china', 'made in china', 'cat toy', 'dog toy', 'pet food', 'shokher tola 80 taka']);
// This site's data is held back until the copyright / permission decision.
const HELD_SITES = new Set(['bdpetmart.com']);

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
export function clean(s) {
  if (s == null) return null;
  const t = String(s)
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, n) => ENT[n.toLowerCase()] ?? m)
    .replace(/[​‌‍﻿]/g, '')
    .replace(/[ \t]+/g, ' ')
    .trim();
  return t === '' ? null : t;
}
const cut = (s, n, stat, key) => {
  if (s != null && s.length > n) { stat[key] = (stat[key] ?? 0) + 1; return s.slice(0, n); }
  return s;
};
export const slug = (s) => s.toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 64);

function stockOf(a) {
  const t = String(a ?? '').toLowerCase().replace(/[\s_-]/g, '');
  if (t.includes('outofstock') || t === 'soldout') return 'OutOfStock';
  if (t.includes('instock')) return 'InStock';
  return null;
}
const num = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : null);

export function loadNewCatalog({ includeHeld = false } = {}) {
  const cat = JSON.parse(readFileSync(resolve(DIR, 'catalog.json'), 'utf8'));
  const catIdx = JSON.parse(readFileSync(resolve(DIR, 'categories.json'), 'utf8'));
  const stat = { truncated: {} };
  const report = { source: cat.products.length, droppedHeld: 0, droppedNoOffer: 0, badBrand: 0, noCategory: 0, multiCategory: 0, review: 0 };

  // Categories (flat; the source has no tree). "Uncategorized" is not a category: those products get none.
  const sizeByName = new Map();
  const categories = [];
  for (const c of catIdx.categories) {
    const name = clean(c.category_name);
    if (!name || name.toLowerCase() === 'uncategorized') continue;
    if (sizeByName.has(name)) continue;
    sizeByName.set(name, c.product_count ?? 0);
    categories.push({ code: slug(name), nameEn: name, scope: 'PET', sortOrder: categories.length });
  }
  const codeOf = new Map(categories.map((c) => [c.nameEn, c.code]));

  const products = [];
  const brandNames = new Map();
  for (const p of cat.products) {
    const variants = [];
    let vi = 0;
    for (const v of p.variants ?? []) {
      const offers = (v.offers ?? []).filter((o) => o?.product_url && (includeHeld || !HELD_SITES.has(o.source)));
      if (!offers.length) continue;
      vi += 1;
      const seen = new Set();
      const sources = [];
      for (const o of offers) {
        if (seen.has(o.product_url)) continue;
        seen.add(o.product_url);
        const sale = num(o.offer_price_bdt);
        const reg = num(o.price_bdt);
        // price_bdt = regular price (0 = not shown), offer_price_bdt = current price
        const price = sale && sale > 0 ? sale : reg && reg > 0 ? reg : null;
        const orig = price != null && reg && reg > price ? reg : null;
        sources.push({
          siteName: cut(clean(o.source) ?? 'unknown', 120, stat.truncated, 'siteName'),
          url: cut(o.product_url, 600, stat.truncated, 'url'),
          sourceProductId: o.source_product_id ? cut(String(o.source_product_id), 120, stat.truncated, 'sourceProductId') : null,
          priceBdt: price,
          origPriceBdt: orig,
          availability: stockOf(o.availability ?? o.stock_status),
          images: (o.image_urls ?? []).filter(Boolean),
          sku: clean(o.sku),
        });
      }
      const stocks = sources.map((s) => s.availability);
      variants.push({
        code: `${p.product_id}-V${vi}`,
        name: cut(clean(v.variant_name) ?? clean(p.product_name) ?? p.product_id, 300, stat.truncated, 'variantName'),
        sku: cut(sources.find((s) => s.sku)?.sku ?? null, 80, stat.truncated, 'sku'),
        stockStatus: stocks.includes('InStock') ? 'IN_STOCK' : stocks.every((s) => s === 'OutOfStock') ? 'OUT_OF_STOCK' : 'UNKNOWN',
        sources,
      });
    }
    if (!variants.length) { if ((p.variants ?? []).length) report.droppedHeld++; else report.droppedNoOffer++; continue; }

    let brand = clean(p.brand_name);
    if (brand && NOT_A_BRAND.has(brand.toLowerCase())) { brand = null; report.badBrand++; }
    if (brand) { const k = brand.toLowerCase(); brandNames.set(k, { name: brandNames.get(k)?.name ?? brand, count: (brandNames.get(k)?.count ?? 0) + 1 }); }

    // all categories become links; the most specific (smallest) one is the main one
    const names = [...new Set((p.categories ?? []).map(clean).filter((n) => n && codeOf.has(n)))];
    names.sort((a, b) => (sizeByName.get(a) ?? 0) - (sizeByName.get(b) ?? 0));
    const catCodes = names.map((n) => codeOf.get(n));
    if (!catCodes.length) report.noCategory++;
    if (catCodes.length > 1) report.multiCategory++;

    const imgs = [...new Set([...(p.images ?? []), ...variants.flatMap((v) => v.sources.flatMap((s) => s.images))].filter(Boolean))]
      .map((u) => cut(u, 1000, stat.truncated, 'image'));

    const conf = p.matching?.confidence ?? null;
    const needsReview = (p.source_count ?? 1) > 1 && conf !== 'HIGH';
    if (needsReview) report.review++;
    products.push({
      code: p.product_id,
      nameEn: cut(clean(p.product_name) ?? p.product_id, 300, stat.truncated, 'name'),
      brandName: brand,
      categoryCodes: catCodes,
      description: clean(p.long_description ?? p.description),
      shortDescription: clean(p.short_description),
      longDescription: clean(p.long_description),
      uses: clean(p.uses), ingredients: clean(p.ingredients), instructions: clean(p.instructions),
      warnings: clean(p.warnings), contraindications: clean(p.contraindications),
      contentMeta: { ...(p.content_metadata ?? {}) },
      matchMethod: p.matching?.method ?? null,
      matchConfidence: conf,
      needsReview,
      images: imgs,
      variants,
    });
  }
  report.products = products.length;
  report.variants = products.reduce((n, p) => n + p.variants.length, 0);
  report.sources = products.reduce((n, p) => n + p.variants.reduce((m, v) => m + v.sources.length, 0), 0);
  report.images = products.reduce((n, p) => n + p.images.length, 0);
  report.categories = categories.length;
  report.brands = brandNames.size;
  report.withContent = products.filter((p) => p.shortDescription || p.longDescription).length;
  report.withClinical = products.filter((p) => p.uses || p.ingredients || p.instructions || p.warnings).length;
  report.truncated = stat.truncated;
  const brands = [...brandNames.values()].sort((a, b) => b.count - a.count);
  return { categories, products, brands, report };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { report, brands } = loadNewCatalog({ includeHeld: process.argv.includes('--include-bdpetmart') });
  console.log(JSON.stringify(report, null, 1));
  console.log('top brands:', brands.slice(0, 15).map((b) => `${b.name} ${b.count}`).join(', '));
}
