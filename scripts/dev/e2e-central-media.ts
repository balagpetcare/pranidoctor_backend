/**
 * HTTP end-to-end of the CENTRAL Media System with a partner service image:
 * init -> PUT to presigned URL -> complete -> link to service -> retrieve -> authorization -> delete.
 *   BASE_URL=http://127.0.0.1:3012 npx tsx scripts/dev/e2e-central-media.ts
 */
import { HeadObjectCommand } from '@aws-sdk/client-s3';
import sharp from 'sharp';

import { prisma } from '../../src/legacy/web/lib/prisma.js';
import { getS3Client } from '../../src/legacy/web/lib/storage/s3-client.js';
import { getStorageEnv } from '../../src/legacy/web/lib/storage/storage-env.js';
import { signMobileCustomerToken } from '../../src/modules/auth/tokens/mobile-jwt.js';

const BASE = process.env.BASE_URL ?? 'http://127.0.0.1:3012';
let failures = 0;
const check = (n: string, ok: boolean, extra?: unknown) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${ok || extra === undefined ? '' : '  -> ' + JSON.stringify(extra).slice(0, 300)}`);
  if (!ok) failures++;
};
const J = (t: string) => ({ authorization: `Bearer ${t}`, 'content-type': 'application/json' });

const env = getStorageEnv();
const owner = await prisma.user.findUniqueOrThrow({ where: { email: 'e2e-partner@example.test' } });
const other = await prisma.user.findUniqueOrThrow({ where: { email: 'e2e-other@example.test' } });
const doc = await prisma.doctorProfile.findUniqueOrThrow({ where: { userId: owner.id } });
const off = await prisma.providerServiceOffering.findFirstOrThrow({ where: { providerId: doc.id, title: 'E2E checkup' }, orderBy: { createdAt: 'desc' } });
// The same mobile JWT the Flutter apps use (no Redis session) must work against /api/media.
const tO = await signMobileCustomerToken(owner.id);
const tX = await signMobileCustomerToken(other.id);
await prisma.providerServiceImage.deleteMany({ where: { offeringId: off.id } });

const img = await sharp({ create: { width: 900, height: 700, channels: 3, background: { r: 10, g: 150, b: 90 } } }).png().toBuffer();

const init = await fetch(`${BASE}/api/media/uploads`, {
  method: 'POST', headers: J(tO),
  body: JSON.stringify({ fileName: 'central.png', mimeType: 'image/png', sizeBytes: img.length, purpose: 'SERVICE_OFFERING_IMAGE' }),
});
const ij = (await init.json()) as { data?: Record<string, any> };
check('central init -> 201', init.status === 201, { s: init.status, ij });
const d = ij.data ?? {};
const uploadUrl: string | undefined = d.uploadUrl ?? d.url ?? d.putUrl;
check('init returns a presigned upload target', !!uploadUrl && d.mode === 'SINGLE', Object.keys(d));

if (uploadUrl) {
  const put = await fetch(uploadUrl, { method: 'PUT', headers: { 'content-type': 'image/png' }, body: new Uint8Array(img) });
  check('direct PUT to storage succeeds', put.ok, put.status);
}
const done = await fetch(`${BASE}/api/media/uploads/${d.uploadId}/complete`, { method: 'POST', headers: J(tO), body: '{}' });
const dj = (await done.json()) as { data?: Record<string, any> };
check('complete -> 200 with uploadedFileId', done.status === 200 && !!dj.data?.uploadedFileId, { s: done.status, dj });
const fileId: string = dj.data?.uploadedFileId;

if (fileId) {
  const row = await prisma.uploadedFile.findUnique({ where: { id: fileId } });
  const head = row ? await getS3Client(env).send(new HeadObjectCommand({ Bucket: row.bucket, Key: row.storageKey })).catch(() => null) : null;
  check('object physically in bucket with matching size', !!head && head.ContentLength === row?.sizeBytes, head?.ContentLength);

  const path = `${BASE}/api/mobile/partner/services/${off.id}/images`;
  const stranger = await fetch(path, { method: 'POST', headers: J(tX), body: JSON.stringify({ uploadedFileId: fileId }) });
  check('other user cannot link my file', stranger.status >= 400 && stranger.status < 500, stranger.status);
  const link = await fetch(path, { method: 'POST', headers: J(tO), body: JSON.stringify({ uploadedFileId: fileId }) });
  const lj = (await link.json()) as { data?: { images: { id: string; url: string; isCover: boolean }[] } };
  check('link central-media file to service -> 201 (cover)', link.status === 201 && lj.data?.images?.[0]?.isCover === true, { s: link.status, lj });
  const again = await fetch(path, { method: 'POST', headers: J(tO), body: JSON.stringify({ uploadedFileId: fileId }) });
  check('linking the same file twice -> 409', again.status === 409, again.status);
  const bogus = await fetch(path, { method: 'POST', headers: J(tO), body: JSON.stringify({ uploadedFileId: 'nope' }) });
  check('unknown file id -> 404', bogus.status === 404, bogus.status);

  const dl = await fetch(`${BASE}/api/mobile/uploads/${fileId}`, { redirect: 'manual' });
  const loc = dl.headers.get('location');
  const bytes = loc ? await fetch(loc) : null;
  const meta = bytes?.ok ? await sharp(Buffer.from(await bytes.arrayBuffer())).metadata() : null;
  check('stored image is retrievable and decodable', dl.status === 302 && meta?.width === 900, { s: dl.status, w: meta?.width });
}

if (d.mediaId ?? dj.data?.mediaId) {
  const mid = dj.data?.mediaId ?? d.mediaId;
  const mine = await fetch(`${BASE}/api/media/assets/${mid}`, { headers: J(tO) });
  check('owner can read asset', mine.status === 200, mine.status);
  const theirs = await fetch(`${BASE}/api/media/assets/${mid}`, { headers: J(tX) });
  check('other user cannot read asset', theirs.status === 403 || theirs.status === 404, theirs.status);
  const dlu = await fetch(`${BASE}/api/media/assets/${mid}/download`, { headers: J(tX) });
  check('other user cannot get a download URL', dlu.status === 403 || dlu.status === 404, dlu.status);
  const rm = await fetch(`${BASE}/api/media/assets/${mid}`, { method: 'DELETE', headers: J(tO) });
  check('owner delete -> 2xx', rm.status >= 200 && rm.status < 300, rm.status);
}
console.log(failures ? `${failures} FAILED` : 'ALL PASSED');
await prisma.$disconnect?.();
process.exit(failures ? 1 : 0);
