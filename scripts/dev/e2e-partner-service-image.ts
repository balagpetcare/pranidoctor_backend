/**
 * HTTP-level end-to-end test of the partner service image workflow. Needs the API running
 * (BASE_URL, default http://127.0.0.1:3010) against ISOLATED test DB + storage. Prints no secrets.
 *
 *   npx tsx scripts/dev/e2e-partner-service-image.ts
 */
import { HeadObjectCommand } from '@aws-sdk/client-s3';
import sharp from 'sharp';

import { UserRole, ProviderKind, ProviderServiceMode, ProviderStatus, MobileUploadPurpose } from '../../src/generated/prisma/index.js';
import { prisma } from '../../src/legacy/web/lib/prisma.js';
import { getS3Client } from '../../src/legacy/web/lib/storage/s3-client.js';
import { getStorageEnv } from '../../src/legacy/web/lib/storage/storage-env.js';
import { signMobileCustomerToken } from '../../src/modules/auth/tokens/mobile-jwt.js';

const BASE = process.env.BASE_URL ?? 'http://127.0.0.1:3010';
let failures = 0;
function check(name: string, ok: boolean, extra?: unknown): void {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || extra === undefined ? '' : '  → ' + JSON.stringify(extra)}`);
  if (!ok) failures += 1;
}

async function mkUser(email: string, role: UserRole) {
  return prisma.user.upsert({ where: { email }, update: { status: 'ACTIVE', role }, create: { email, passwordHash: 'x', role } });
}
const png = (w: number, h: number, c: { r: number; g: number; b: number }) =>
  sharp({ create: { width: w, height: h, channels: 3, background: c } }).png().toBuffer();

async function upload(path: string, token: string | null, buf: Buffer, name: string, mime: string) {
  const form = new FormData();
  form.append('file', new File([new Uint8Array(buf)], name, { type: mime }));
  return fetch(BASE + path, { method: 'POST', headers: token ? { authorization: `Bearer ${token}` } : {}, body: form });
}

async function main() {
  const env = getStorageEnv();
  const owner = await mkUser('e2e-partner@example.test', UserRole.DOCTOR);
  const other = await mkUser('e2e-other@example.test', UserRole.CUSTOMER);
  const doctor = await prisma.doctorProfile.upsert({
    where: { userId: owner.id },
    update: { providerStatus: ProviderStatus.ACTIVE },
    create: { userId: owner.id, licenseNumber: 'E2E-1', providerStatus: ProviderStatus.ACTIVE },
  });
  const offering = await prisma.providerServiceOffering.create({
    data: { kind: ProviderKind.DOCTOR, providerId: doctor.id, title: 'E2E checkup', mode: ProviderServiceMode.HOME_VISIT, priceBdt: 500 },
  });
  const tOwner = await signMobileCustomerToken(owner.id);
  const tOther = await signMobileCustomerToken(other.id);
  const path = `/api/mobile/partner/services/${offering.id}/images`;

  // 1. auth
  check('no token → 401', (await upload(path, null, await png(64, 64, { r: 1, g: 2, b: 3 }), 'a.png', 'image/png')).status === 401);

  // 2. upload succeeds and is really stored
  const img1 = await png(800, 600, { r: 200, g: 30, b: 30 });
  const r1 = await upload(path, tOwner, img1, 'photo1.png', 'image/png');
  const j1 = (await r1.json()) as { data?: { images: { id: string; url: string; isCover: boolean }[] } };
  check('owner upload → 201', r1.status === 201, { status: r1.status, j1 });
  const first = j1.data?.images?.[0];
  check('response lists the image (cover)', !!first && first.isCover);
  const row = await prisma.providerServiceImage.findFirst({ where: { offeringId: offering.id }, include: { uploadedFile: true } });
  check('DB: ProviderServiceImage + UploadedFile persisted', !!row && row.uploadedFile.status === 'ACTIVE' && row.uploadedFile.fileCategory === MobileUploadPurpose.SERVICE_OFFERING_IMAGE);
  if (row) {
    const head = await getS3Client(env).send(new HeadObjectCommand({ Bucket: env.bucket, Key: row.uploadedFile.storageKey })).catch(() => null);
    check('object physically in bucket', !!head && head.ContentLength === row.uploadedFile.sizeBytes, head?.ContentLength);
  }

  // 3. retrieval (redirect to signed URL → real bytes)
  if (first) {
    const dl = await fetch(first.url.startsWith('http') ? first.url : BASE + first.url, { redirect: 'manual' });
    check('download redirects to signed URL', dl.status === 302, dl.status);
    const loc = dl.headers.get('location');
    const bytes = loc ? await fetch(loc) : null;
    const meta = bytes?.ok ? await sharp(Buffer.from(await bytes.arrayBuffer())).metadata() : null;
    check('signed URL serves a decodable image', !!meta && meta.width === 800, meta?.format);
  }

  // 4. reopen: previously saved media is returned when editing
  const list = await fetch(`${BASE}/api/mobile/partner/services`, { headers: { authorization: `Bearer ${tOwner}` } });
  const listTxt = await list.text();
  check('saved image id visible when reopening services list', list.status === 200 && (first ? listTxt.includes(first.id) || listTxt.includes(row!.uploadedFileId) : false), list.status);

  // 5. second image + replace (delete + upload) + remove
  const r2 = await upload(path, tOwner, await png(500, 500, { r: 20, g: 200, b: 60 }), 'photo2.png', 'image/png');
  check('second image → 201', r2.status === 201);
  const imgs2 = ((await r2.json()) as { data: { images: { id: string; isCover: boolean }[] } }).data.images;
  check('two images in gallery', imgs2.length === 2);
  const del = await fetch(`${BASE}${path}/${imgs2[1]!.id}`, { method: 'DELETE', headers: { authorization: `Bearer ${tOwner}` } });
  check('remove image → 200', del.status === 200, del.status);
  const r3 = await upload(path, tOwner, await png(300, 300, { r: 0, g: 0, b: 200 }), 'replacement.png', 'image/png');
  check('replacement upload → 201', r3.status === 201);
  check('exactly 2 images after replace', (await prisma.providerServiceImage.count({ where: { offeringId: offering.id } })) === 2);

  // 6. validation
  const bad = await upload(path, tOwner, Buffer.from('<?php echo 1;'), 'x.png', 'image/png');
  check('non-image bytes rejected (415)', bad.status === 415, bad.status);
  const big = await upload(path, tOwner, Buffer.concat([await png(100, 100, { r: 1, g: 1, b: 1 }), Buffer.alloc(6 * 1024 * 1024)]), 'big.png', 'image/png');
  check('oversize rejected (413)', big.status === 413, big.status);

  // 7. authorization
  const foreign = await upload(path, tOther, await png(64, 64, { r: 9, g: 9, b: 9 }), 'f.png', 'image/png');
  check('non-owner cannot add image to someone else’s service', foreign.status >= 400 && foreign.status < 500, foreign.status);

  // 8. private identity document: not public, owner/admin only
  const nid = await prisma.uploadedFile.create({
    data: { ownerUserId: owner.id, bucket: env.bucket, storageKey: row!.uploadedFile.storageKey + '.nid', originalName: 'nid.png', mimeType: 'image/webp', sizeBytes: 1, fileCategory: MobileUploadPurpose.AI_TECHNICIAN_NID_FRONT, checksum: 'x' },
  });
  const anon = await fetch(`${BASE}/api/mobile/uploads/${nid.id}`, { redirect: 'manual' });
  check('NID image: anonymous → 401', anon.status === 401, anon.status);
  const stranger = await fetch(`${BASE}/api/mobile/uploads/${nid.id}`, { redirect: 'manual', headers: { authorization: `Bearer ${tOther}` } });
  check('NID image: other user → 404', stranger.status === 404, stranger.status);
  const mine = await fetch(`${BASE}/api/mobile/uploads/${nid.id}`, { redirect: 'manual', headers: { authorization: `Bearer ${tOwner}` } });
  check('NID image: owner gets 302', mine.status === 302, mine.status);

  console.log(failures === 0 ? 'ALL PASSED' : `${failures} FAILED`);
}

main()
  .catch((e) => { console.error('E2E crashed', e); failures += 1; })
  .finally(async () => { await prisma.$disconnect?.(); process.exit(failures ? 1 : 0); });
