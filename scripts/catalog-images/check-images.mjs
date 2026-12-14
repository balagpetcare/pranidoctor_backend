// Step 3 (no network): how many planned images are on disk, per host. Writes missing-images.csv.
//   node scripts/catalog-images/check-images.mjs
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { IMAGE_DIR, PLAN_FILE } from './image-lib.mjs';

const plan = JSON.parse(readFileSync(PLAN_FILE, 'utf8'));
const perHost = {};
const missing = [['kind', 'code', 'source_url', 'local_path']];
let have = 0;
let total = 0;
for (const it of plan.items) {
  let itemOk = 0;
  for (const im of it.images) {
    total++;
    const p = resolve(IMAGE_DIR, im.localPath);
    const host = new URL(im.sourceUrl).host;
    perHost[host] ??= { ok: 0, missing: 0 };
    if (existsSync(p) && statSync(p).size > 0) { have++; itemOk++; perHost[host].ok++; }
    else { perHost[host].missing++; missing.push([it.kind, it.code, im.sourceUrl, im.localPath]); }
  }
}
const esc = (v) => `"${String(v).replace(/"/g, '""')}"`;
writeFileSync(resolve(IMAGE_DIR, 'missing-images.csv'), '﻿' + missing.map((r) => r.map(esc).join(',')).join('\n'), 'utf8');
console.log(`image references on disk: ${have} / ${total}`);
console.table(Object.entries(perHost).sort((a, b) => b[1].missing - a[1].missing).slice(0, 20).map(([host, v]) => ({ host, ...v })));
console.log(`missing list: data/product-images/missing-images.csv (${missing.length - 1} rows)`);
