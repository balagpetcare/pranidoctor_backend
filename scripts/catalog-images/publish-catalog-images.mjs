// Server step: uploads the catalogue images to Cloudflare R2 and links the database to the R2 URLs.
//
//   npx tsx scripts/catalog-images/publish-catalog-images.mjs              # DRY RUN: shows what would change, writes nothing
//   npx tsx scripts/catalog-images/publish-catalog-images.mjs --apply      # uploads to R2 and updates the database
//   npx tsx scripts/catalog-images/publish-catalog-images.mjs --apply --skip-db     # upload only
//
// Needs (in .env on the server, never in this file):
//   R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET (e.g. pranidoctor-catalog)
//   R2_PUBLIC_BASE_URL (e.g. https://img.pranidoctor.com, no trailing slash)
//
// Also needs on this machine: data/product-images/image-plan.json and data/product-images/files/ (copied from your PC).
//
// Safe to re-run: objects already in the bucket are skipped; database rows already pointing at R2 are skipped.
// The original supplier URL is kept in each image entry as "sourceUrl", so the link can be reverted.
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { S3Client, HeadObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { IMAGE_DIR, PLAN_FILE, imageRef } from './image-lib.mjs';

const args = process.argv.slice(2);
const APPLY = args.includes('--apply');
const SKIP_DB = args.includes('--skip-db');
const SKIP_UPLOAD = args.includes('--skip-upload');
const CONCURRENCY = 4;
const CT = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', avif: 'image/avif' };

const log = (...m) => console.log(...m);
log(APPLY ? '== APPLY MODE: this writes to R2 and the database ==' : '== DRY RUN: nothing will be written (add --apply) ==');

// 1. Plan + local files
const plan = JSON.parse(readFileSync(PLAN_FILE, 'utf8'));
const byKey = new Map(); // r2Key -> { localPath, ext }
const byHash = new Map(); // urlHash -> { r2Key, sourceUrl }
for (const it of plan.items) {
  for (const im of it.images) {
    byKey.set(im.r2Key, { localPath: im.localPath, ext: im.ext });
    byHash.set(im.urlHash, { r2Key: im.r2Key, sourceUrl: im.sourceUrl });
  }
}
const localReady = new Set();
let noLocal = 0;
for (const [key, f] of byKey) {
  const p = resolve(IMAGE_DIR, f.localPath);
  if (existsSync(p) && statSync(p).size > 0) localReady.add(key);
  else noLocal++;
}
log(`planned images: ${byKey.size}, present locally: ${localReady.size}, not downloaded (skipped): ${noLocal}`);

// 2. Upload to R2
const uploaded = new Set();
const report = [['step', 'key_or_id', 'status', 'detail']];
if (!SKIP_UPLOAD) {
  const need = ['R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET'];
  const miss = need.filter((k) => !process.env[k]);
  if (miss.length) {
    log(`R2 upload skipped: set ${miss.join(', ')} in .env`);
  } else {
    const s3 = new S3Client({
      region: 'auto',
      endpoint: `https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
      credentials: { accessKeyId: process.env.R2_ACCESS_KEY_ID, secretAccessKey: process.env.R2_SECRET_ACCESS_KEY },
    });
    const bucket = process.env.R2_BUCKET;
    const keys = [...localReady];
    let next = 0, up = 0, have = 0, failed = 0;
    const worker = async () => {
      while (next < keys.length) {
        const key = keys[next++];
        const f = byKey.get(key);
        try {
          await s3.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
          have++; uploaded.add(key); report.push(['r2', key, 'EXISTS', '']);
          continue;
        } catch { /* not in bucket yet */ }
        if (!APPLY) { report.push(['r2', key, 'WOULD_UPLOAD', '']); continue; }
        try {
          await s3.send(new PutObjectCommand({
            Bucket: bucket, Key: key, Body: readFileSync(resolve(IMAGE_DIR, f.localPath)),
            ContentType: CT[f.ext] ?? 'application/octet-stream',
            CacheControl: 'public, max-age=31536000, immutable',
          }));
          up++; uploaded.add(key); report.push(['r2', key, 'UPLOADED', '']);
        } catch (e) {
          failed++; report.push(['r2', key, 'FAILED', String(e?.message ?? e)]);
        }
      }
    };
    await Promise.all(Array.from({ length: CONCURRENCY }, worker));
    log(`R2: uploaded ${up}, already there ${have}, failed ${failed}${APPLY ? '' : ' (dry run: nothing uploaded)'}`);
  }
}

// 3. Database links (vet medicine variants today; products once the product tables exist)
if (!SKIP_DB) {
  // Loaded only when needed; openDb reads .env and needs tsx (run with: npx tsx ...).
  const { openDb } = await import('../catalog-medicine/db.js');
  const { prisma, close } = await openDb();
  const base = (process.env.R2_PUBLIC_BASE_URL ?? '').replace(/\/+$/, '');
  try {
    const variants = await prisma.catalogMedicineVariant.findMany({
      where: { images: { not: null } },
      select: { id: true, code: true, images: true },
    });
    let touched = 0, alreadyR2 = 0, notInPlan = 0, notUploaded = 0;
    for (const v of variants) {
      if (!Array.isArray(v.images)) continue;
      let changed = false;
      const next = v.images.map((im) => {
        const url = im?.url;
        if (typeof url !== 'string' || !/^https?:\/\//.test(url)) return im;
        if (base && url.startsWith(base + '/')) { alreadyR2++; return im; }
        const ref = byHash.get(imageRef(url).urlHash);
        if (!ref) { notInPlan++; return im; }
        if (!uploaded.has(ref.r2Key)) { notUploaded++; return im; }
        if (!base) { report.push(['db', v.code, 'SKIPPED', 'R2_PUBLIC_BASE_URL not set']); return im; }
        changed = true;
        return { ...im, sourceUrl: im.sourceUrl ?? url, url: `${base}/${ref.r2Key}` };
      });
      if (changed) {
        touched++;
        report.push(['db', v.code, APPLY ? 'UPDATED' : 'WOULD_UPDATE', '']);
        if (APPLY) await prisma.catalogMedicineVariant.update({ where: { id: v.id }, data: { images: next } });
      }
    }
    log(`DB variants: ${touched} ${APPLY ? 'updated' : 'would be updated'}, already on R2: ${alreadyR2}, not in plan: ${notInPlan}, not uploaded yet: ${notUploaded}`);
  } finally {
    await close();
  }
}

const esc = (v) => `"${String(v).replace(/"/g, '""')}"`;
writeFileSync(resolve(IMAGE_DIR, 'publish-report.csv'), '﻿' + report.map((r) => r.map(esc).join(',')).join('\n'), 'utf8');
log(`report: data/product-images/publish-report.csv`);
if (!APPLY) log('Dry run finished. Re-run with --apply when the numbers look right.');
