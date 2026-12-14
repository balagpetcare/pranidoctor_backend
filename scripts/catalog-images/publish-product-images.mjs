// Server step for PRODUCT images: uploads locally downloaded images to Cloudflare R2 and writes the
// R2 URL back to each CatalogProductImage row (storageStatus SOURCE_ONLY -> UPLOADED).
//
//   npx tsx scripts/catalog-images/publish-product-images.mjs            # DRY RUN: nothing written
//   npx tsx scripts/catalog-images/publish-product-images.mjs --apply    # uploads to R2 and updates the DB
//   npx tsx scripts/catalog-images/publish-product-images.mjs --apply --limit 50
//
// Needs in .env: R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET, R2_PUBLIC_BASE_URL
// Needs locally: data/product-images/files/<hash>.<ext> (from download-images.mjs)
// Safe to re-run: existing R2 objects are skipped; rows already UPLOADED are skipped.
// sourceUrl is never changed, so every link can be reverted.
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { S3Client, HeadObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { IMAGE_DIR, imageRef } from './image-lib.mjs';

const args = process.argv.slice(2);
const APPLY = args.includes('--apply');
const limIdx = args.indexOf('--limit');
const LIMIT = limIdx >= 0 ? Number(args[limIdx + 1]) : Infinity;
const CONCURRENCY = 4;
const CT = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', avif: 'image/avif' };
const log = (...m) => console.log(...m);

log(APPLY ? '== APPLY: writes to R2 and the database ==' : '== DRY RUN: nothing will be written (add --apply) ==');

const need = ['R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET', 'R2_PUBLIC_BASE_URL'];
const miss = need.filter((k) => !process.env[k]);
if (miss.length) { log(`Missing in .env: ${miss.join(', ')}`); process.exit(1); }
const base = process.env.R2_PUBLIC_BASE_URL.replace(/\/+$/, '');
const bucket = process.env.R2_BUCKET;

const { openDb } = await import('../catalog-medicine/db.js');
const { prisma, close } = await openDb();
const report = [['image_id', 'r2_key', 'status', 'detail']];
const esc = (v) => `"${String(v).replace(/"/g, '""')}"`;

try {
  const rows = await prisma.catalogProductImage.findMany({
    where: { storageStatus: { not: 'UPLOADED' } },
    select: { id: true, sourceUrl: true },
    orderBy: { createdAt: 'asc' },
    take: Number.isFinite(LIMIT) ? LIMIT : undefined,
  });
  log(`rows to process: ${rows.length}`);

  const s3 = new S3Client({
    region: 'auto',
    endpoint: `https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId: process.env.R2_ACCESS_KEY_ID, secretAccessKey: process.env.R2_SECRET_ACCESS_KEY },
  });

  let next = 0, up = 0, have = 0, noLocal = 0, failed = 0, dbUpdated = 0;
  const worker = async () => {
    while (next < rows.length) {
      const row = rows[next++];
      const ref = imageRef(row.sourceUrl);
      const local = resolve(IMAGE_DIR, ref.localPath);
      if (!existsSync(local) || statSync(local).size === 0) {
        noLocal++; report.push([row.id, ref.r2Key, 'NO_LOCAL_FILE', ref.localPath]); continue;
      }
      let exists = false;
      try { await s3.send(new HeadObjectCommand({ Bucket: bucket, Key: ref.r2Key })); exists = true; } catch { /* not there */ }
      if (exists) have++;
      else if (!APPLY) { report.push([row.id, ref.r2Key, 'WOULD_UPLOAD', '']); continue; }
      else {
        try {
          await s3.send(new PutObjectCommand({
            Bucket: bucket, Key: ref.r2Key, Body: readFileSync(local),
            ContentType: CT[ref.ext] ?? 'application/octet-stream',
            CacheControl: 'public, max-age=31536000, immutable',
          }));
          up++;
        } catch (e) { failed++; report.push([row.id, ref.r2Key, 'UPLOAD_FAILED', String(e?.message ?? e)]); continue; }
      }
      if (APPLY) {
        await prisma.catalogProductImage.update({
          where: { id: row.id },
          data: { storageStatus: 'UPLOADED', r2Key: ref.r2Key, publicUrl: `${base}/${ref.r2Key}` },
        });
        dbUpdated++;
        report.push([row.id, ref.r2Key, 'LINKED', `${base}/${ref.r2Key}`]);
      } else {
        report.push([row.id, ref.r2Key, 'EXISTS', '']);
      }
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  log(`R2 uploaded ${up}, already there ${have}, no local file ${noLocal}, failed ${failed}`);
  log(`DB rows ${APPLY ? 'linked' : 'that would be linked'}: ${APPLY ? dbUpdated : rows.length - noLocal - failed}`);
} finally {
  await close();
}

writeFileSync(resolve(IMAGE_DIR, 'publish-product-images-report.csv'), '﻿' + report.map((r) => r.map(esc).join(',')).join('\n'), 'utf8');
log('report: data/product-images/publish-product-images-report.csv');
if (!APPLY) log('Dry run finished. Re-run with --apply when the numbers look right.');
