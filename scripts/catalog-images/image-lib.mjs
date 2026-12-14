// Shared helpers for the product/medicine image pipeline (plain Node, no dependencies).
// Naming is deterministic from the source URL, so the plan can be built before anything is downloaded,
// and the same names are used locally and as R2 object keys.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
// pranidoctor-backend/scripts/catalog-images -> PraniDoctor root
export const ROOT = resolve(here, '../../..');
export const CATALOG_DIR = resolve(ROOT, 'data/catalog-import');
export const IMAGE_DIR = resolve(ROOT, 'data/product-images');
export const PLAN_FILE = resolve(IMAGE_DIR, 'image-plan.json');
export const R2_PREFIX = 'catalog/images/';

export const urlHash = (url) => createHash('sha1').update(url).digest('hex').slice(0, 16);

export function extOf(url) {
  const path = new URL(url).pathname.toLowerCase();
  const m = path.match(/\.(jpe?g|png|webp|gif|avif)$/);
  return m ? (m[1] === 'jpeg' ? 'jpg' : m[1]) : 'jpg';
}

export function imageRef(url) {
  const h = urlHash(url);
  const ext = extOf(url);
  return {
    sourceUrl: url,
    urlHash: h,
    ext,
    localPath: `files/${h}.${ext}`, // relative to data/product-images
    r2Key: `${R2_PREFIX}${h}.${ext}`,
  };
}

// Reads the two catalogue JSON files and returns, per medicine/product, its image URLs in order.
export function readCatalogImages() {
  const sources = [
    { kind: 'product', file: 'pranidoctor_products.json', list: 'products' },
    { kind: 'medicine', file: 'pranidoctor_medicines.json', list: 'medicines' },
  ];
  const out = [];
  for (const s of sources) {
    const doc = JSON.parse(readFileSync(resolve(CATALOG_DIR, s.file), 'utf8'));
    for (const item of doc[s.list] ?? []) {
      const urls = [];
      for (const v of item.variants ?? []) {
        for (const im of v.images ?? []) {
          const u = typeof im === 'string' ? im : im?.url;
          if (u && /^https?:\/\//.test(u) && !urls.includes(u)) urls.push(u);
        }
      }
      if (urls.length) out.push({ kind: s.kind, code: item.code, urls });
    }
  }
  return out;
}
