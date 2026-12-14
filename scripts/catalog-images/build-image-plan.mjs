// Step 1 (no network): builds data/product-images/image-plan.json from the catalogue JSON files.
//   node scripts/catalog-images/build-image-plan.mjs
// Writes: image-plan.json (per product/medicine, ordered images with local path and R2 key)
//         image-urls.csv (one row per unique image URL, used by the downloader and the checker)
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { IMAGE_DIR, PLAN_FILE, imageRef, readCatalogImages } from './image-lib.mjs';

mkdirSync(resolve(IMAGE_DIR, 'files'), { recursive: true });
const items = readCatalogImages();
const unique = new Map();
const plan = [];
for (const it of items) {
  const images = it.urls.map((u, i) => {
    const ref = imageRef(u);
    if (!unique.has(ref.urlHash)) unique.set(ref.urlHash, ref);
    return { ...ref, sort: i + 1, isCover: i === 0 };
  });
  plan.push({ kind: it.kind, code: it.code, images });
}

writeFileSync(PLAN_FILE, JSON.stringify({ generatedAt: new Date().toISOString(), items: plan }, null, 1), 'utf8');

const esc = (v) => `"${String(v).replace(/"/g, '""')}"`;
const rows = [['url_hash', 'host', 'ext', 'source_url', 'local_path', 'r2_key', 'status']];
for (const r of unique.values()) rows.push([r.urlHash, new URL(r.sourceUrl).host, r.ext, r.sourceUrl, r.localPath, r.r2Key, 'PENDING']);
writeFileSync(resolve(IMAGE_DIR, 'image-urls.csv'), '﻿' + rows.map((r) => r.map(esc).join(',')).join('\n'), 'utf8');

const byKind = plan.reduce((a, p) => ((a[p.kind] = (a[p.kind] ?? 0) + 1), a), {});
console.log(`items with images: ${JSON.stringify(byKind)}`);
console.log(`image references: ${plan.reduce((n, p) => n + p.images.length, 0)}`);
console.log(`unique image URLs to download: ${unique.size}`);
console.log(`wrote ${PLAN_FILE}`);
