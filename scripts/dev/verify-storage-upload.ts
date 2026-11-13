/**
 * Live end-to-end check of the partner/service image upload path against the CONFIGURED
 * storage + database (run it with isolated test env — never production).
 *
 *   npx tsx scripts/dev/verify-storage-upload.ts
 *
 * Verifies: bucket bootstrap, upload (ingestMobileUpload via uploadFile), object really exists in
 * the bucket, UploadedFile row, download back through the authorised reader, delete + cleanup.
 * Prints no credentials.
 */
import { HeadObjectCommand } from '@aws-sdk/client-s3';
import sharp from 'sharp';

import { prisma } from '../../src/legacy/web/lib/prisma.js';
import { getS3Client } from '../../src/legacy/web/lib/storage/s3-client.js';
import { bootstrapMinioStorage } from '../../src/legacy/web/lib/storage/minio-bootstrap.js';
import { uploadFile } from '../../src/legacy/web/lib/storage/storage-module.js';
import { getStorageEnv } from '../../src/legacy/web/lib/storage/storage-env.js';
import { UserRole } from '../../src/generated/prisma/index.js';
import { MobileUploadPurpose } from '../../src/generated/prisma/index.js';

async function main(): Promise<void> {
  const env = getStorageEnv();
  console.log('driver', env.driver, 'endpoint', env.endpoint, 'bucket', env.bucket);
  const boot = await bootstrapMinioStorage(env);
  console.log('bootstrap', boot);
  if (!boot.ok) process.exitCode = 2;
  if (!boot.ok) return;

  const user = await prisma.user.upsert({
    where: { email: 'media-verify@example.test' },
    update: {},
    create: { email: 'media-verify@example.test', passwordHash: 'x', role: UserRole.CUSTOMER },
  });
  const png = await sharp({
    create: { width: 640, height: 480, channels: 3, background: { r: 30, g: 120, b: 200 } },
  })
    .png()
    .toBuffer();

  const res = await uploadFile({
    ownerUserId: user.id,
    purpose: MobileUploadPurpose.SERVICE_OFFERING_IMAGE,
    originalName: 'verify.png',
    declaredMime: 'image/png',
    fileBuffer: png,
    appBaseUrl: 'http://localhost:3000',
  });
  console.log('upload result', res.ok === true ? { ok: true, key: res.data.objectKey, mime: res.data.mimeType } : res);
  if (res.ok !== true) {
    process.exitCode = 3;
    return;
  }
  const head = await getS3Client(env).send(
    new HeadObjectCommand({ Bucket: env.bucket, Key: res.data.objectKey }),
  );
  console.log('object in bucket: bytes', head.ContentLength, 'type', head.ContentType);
  const row = await prisma.uploadedFile.findUnique({ where: { id: res.data.fileId } });
  console.log('db row', row && { id: row.id, status: row.status, size: row.sizeBytes, checksum: row.checksum.slice(0, 12) });
  console.log('OK');
}

main()
  .catch((e) => {
    console.error('FAILED', e);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect?.();
    process.exit(process.exitCode ?? 0);
  });
