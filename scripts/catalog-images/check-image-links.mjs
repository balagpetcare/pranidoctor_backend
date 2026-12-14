/**
 * Read-only check: do the medicine variants in the database point at images we have on disk?
 * Nothing is written to the database. Run from pranidoctor-backend:
 *   npx tsx scripts/catalog-images/check-image-links.ts
 * Needs data/product-images/image-plan.json (node scripts/catalog-images/build-image-plan.mjs first).
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { openDb } from '../catalog-medicine/db.js';
import { IMAGE_DIR, imageRef } from './image-lib.mjs';

function localOk(url) {
  const p = resolve(IMAGE_DIR, imageRef(url).localPath);
  return existsSync(p) && statSync(p).size > 0;
}

async function main() {
  const { prisma, close } = await openDb();
  try {
    const variants = await prisma.catalogMedicineVariant.findMany({
      where: { images: { not: null } },
      select: { code: true, images: true, medicine: { select: { code: true, brandName: true } } },
    });
    let withUrls = 0, ok = 0, missing = 0;
    const samples = [];
    for (const v of variants) {
      const list = Array.isArray(v.images) ? v.images : [];
      const urls = list.map((x) => x?.url).filter((u) => !!u && /^https?:\/\//.test(u));
      if (!urls.length) continue;
      withUrls++;
      for (const u of urls) {
        if (localOk(u)) ok++;
        else { missing++; if (samples.length < 5) samples.push(`${v.medicine.brandName} (${v.code}): ${u}`); }
      }
    }
    console.log(`variants with image links in DB: ${withUrls}`);
    console.log(`image links found on disk: ${ok}`);
    console.log(`image links NOT on disk: ${missing}`);
    if (samples.length) { console.log('examples not on disk:'); samples.forEach((s) => console.log('  ' + s)); }
    const plan = JSON.parse(readFileSync(resolve(IMAGE_DIR, 'image-plan.json'), 'utf8'));
    console.log(`plan items: ${plan.items.length}`);
  } finally {
    await close();
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
