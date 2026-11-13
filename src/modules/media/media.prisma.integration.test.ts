import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import { Readable } from 'node:stream';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { PrismaClient } from '../../generated/prisma/index.js';
import { loadMediaPolicy } from './core/media.policy.js';
import { PrismaMediaReadStore } from './media.read.store.js';
import { PrismaMediaUploadStore } from './media.prisma.store.js';
import { MediaService } from './media.service.js';
import type { MultipartCapableStorage } from './storage/interfaces/multipart-storage.interface.js';
import { processVideoAsset } from './video/video.processor.js';

/**
 * Runs against a DISPOSABLE database only. Set MEDIA_TEST_DATABASE_URL to a throwaway database
 * on which the baseline stub tables and the media migration have been applied.
 * Skipped when the variable is not set, so the normal unit run stays hermetic.
 */
const url = process.env['MEDIA_TEST_DATABASE_URL'];
const d = url ? describe : describe.skip;

const hasFfmpeg = (() => {
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' });
    execFileSync('ffprobe', ['-version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 7)]);

class MemStorage {
  objects = new Map<string, Buffer>();
  async createMultipartUpload() { return { uploadId: 'mp' }; }
  async signUploadPart() { return 'x'; }
  async listParts() { return []; }
  async completeMultipartUpload() { return {}; }
  async abortMultipartUpload() {}
  async listIncompleteUploads() { return []; }
  async getSignedPutUrl(i: { key: string }) { return `https://storage.test/${i.key}?sig=1`; }
  async getSignedGetUrl(i: { key: string; expiresIn?: number }) { return `https://storage.test/${i.key}?sig=2&exp=${i.expiresIn}`; }
  async headObject(k: string) { const o = this.objects.get(k); return o ? { sizeBytes: o.length } : null; }
  async getObjectRange(k: string, s: number, e: number) { return this.objects.get(k)!.subarray(s, e + 1); }
  async getObjectStream(k: string) { return Readable.from([this.objects.get(k)!]); }
  async putObjectStream(i: { key: string; body: Buffer | Readable }) {
    const b = Buffer.isBuffer(i.body) ? i.body : Buffer.concat(await collect(i.body));
    this.objects.set(i.key, b);
  }
  async deleteObjects(keys: readonly string[]) { keys.forEach((k) => this.objects.delete(k)); return keys.length; }
  async listKeys(prefix: string) { return [...this.objects.keys()].filter((k) => k.startsWith(prefix)); }
  async checkHealth() { return { healthy: true }; }
  async objectExists(k: string) { return this.objects.has(k); }
}

async function collect(r: Readable): Promise<Buffer[]> {
  const out: Buffer[] = [];
  for await (const c of r) out.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
  return out;
}

d('media Prisma stores (disposable database)', () => {
  let pool: Pool;
  let db: PrismaClient;
  let storage: MemStorage;
  let service: MediaService;
  let reads: PrismaMediaReadStore;

  beforeAll(async () => {
    // These tests TRUNCATE tables: refuse to run against anything that is not obviously a test database.
    if (!/test/i.test(new URL(url!).pathname)) {
      throw new Error('MEDIA_TEST_DATABASE_URL must point at a database whose name contains "test"');
    }
    pool = new Pool({ connectionString: url!, max: 4 });
    db = new PrismaClient({ adapter: new PrismaPg(pool) });
    storage = new MemStorage();
    reads = new PrismaMediaReadStore(db);
    const uploads = new PrismaMediaUploadStore(db, 'test-bucket');
    service = new MediaService(uploads, reads, storage as unknown as MultipartCapableStorage, loadMediaPolicy({}), {
      apiBaseUrl: 'https://api.test',
      downloadTtlSeconds: 900,
      listLimit: 50,
    });
    await db.$executeRawUnsafe(`TRUNCATE "MediaAuditLog","MediaAccessPermission","MediaProcessingJob","MediaVariant","MediaUpload","MediaAsset" CASCADE`);
    await db.$executeRawUnsafe(`TRUNCATE "UploadedFile","User" CASCADE`);
    await db.$executeRawUnsafe(`INSERT INTO "User"(id,email,"passwordHash",role,"updatedAt") VALUES ('owner-user-1','owner1@media.test','x','CUSTOMER',now()), ('other-user-2','other2@media.test','x','CUSTOMER',now()) ON CONFLICT DO NOTHING`);
  });

  afterAll(async () => {
    await db?.$disconnect();
    await pool?.end();
  });

  it('single image: init -> complete creates exactly one UploadedFile and a linked asset', async () => {
    const actor = { userId: 'owner-user-1', isAdmin: false };
    const init = await service.init({
      ownerUserId: actor.userId,
      fileName: 'photo.png',
      mimeType: 'image/png',
      sizeBytes: PNG.length,
      purpose: 'AI_TECHNICIAN_COVER_IMAGE',
      idempotencyKey: 'idem-photo-0001',
    });
    expect(init.mode).toBe('SINGLE');
    const row = await db.mediaUpload.findUniqueOrThrow({ where: { id: init.uploadId } });
    storage.objects.set(row.storageKey, PNG);

    const done = await service.complete(init.uploadId, actor);
    expect(done.kind).toBe('IMAGE');
    expect(done.uploadedFileId).toBeTruthy();
    expect(done.sha256).toMatch(/^[0-9a-f]{64}$/);

    // retry is idempotent: no second UploadedFile
    const again = await service.complete(init.uploadId, actor);
    expect(again.uploadedFileId).toBe(done.uploadedFileId);
    expect(await db.uploadedFile.count({ where: { ownerUserId: actor.userId } })).toBe(1);

    const asset = await db.mediaAsset.findUniqueOrThrow({ where: { id: done.mediaId } });
    expect(asset.status).toBe('UPLOADED');
    expect(asset.uploadedFileId).toBe(done.uploadedFileId);
    expect(Number(asset.sizeBytes)).toBe(PNG.length);
  });

  it('idempotency key returns the same upload; a different file under the same key conflicts', async () => {
    const actor = { userId: 'owner-user-1', isAdmin: false };
    const a = await service.init({ ownerUserId: actor.userId, fileName: 'x.png', mimeType: 'image/png', sizeBytes: 100, purpose: 'GENERAL_MEDIA', idempotencyKey: 'idem-same-0002' });
    const b = await service.init({ ownerUserId: actor.userId, fileName: 'x.png', mimeType: 'image/png', sizeBytes: 100, purpose: 'GENERAL_MEDIA', idempotencyKey: 'idem-same-0002' });
    expect(b.uploadId).toBe(a.uploadId);
    await expect(service.init({ ownerUserId: actor.userId, fileName: 'y.png', mimeType: 'image/png', sizeBytes: 999, purpose: 'GENERAL_MEDIA', idempotencyKey: 'idem-same-0002' })).rejects.toMatchObject({ code: 'MEDIA_STATE_CONFLICT' });
  });

  it('another user cannot read or complete an asset or upload', async () => {
    const owner = { userId: 'owner-user-1', isAdmin: false };
    const other = { userId: 'other-user-2', isAdmin: false };
    const init = await service.init({ ownerUserId: owner.userId, fileName: 'p.png', mimeType: 'image/png', sizeBytes: 100, purpose: 'GENERAL_MEDIA' });
    await expect(service.complete(init.uploadId, other)).rejects.toMatchObject({ code: 'MEDIA_NOT_FOUND' });
    await expect(service.get(init.mediaId, other)).rejects.toMatchObject({ code: 'MEDIA_NOT_FOUND' });
  });

  it('a wrong-content upload is marked FAILED and its object removed', async () => {
    const actor = { userId: 'owner-user-1', isAdmin: false };
    const exe = Buffer.concat([Buffer.from('MZ'), Buffer.alloc(120)]);
    const init = await service.init({ ownerUserId: actor.userId, fileName: 'bad.png', mimeType: 'image/png', sizeBytes: exe.length, purpose: 'GENERAL_MEDIA' });
    const row = await db.mediaUpload.findUniqueOrThrow({ where: { id: init.uploadId } });
    storage.objects.set(row.storageKey, exe);
    await expect(service.complete(init.uploadId, actor)).rejects.toMatchObject({ code: 'MEDIA_DANGEROUS_CONTENT' });
    expect(storage.objects.has(row.storageKey)).toBe(false);
    expect((await db.mediaAsset.findUniqueOrThrow({ where: { id: init.mediaId } })).status).toBe('FAILED');
  });

  it('video processing queue is idempotent per asset and READY enables playback', async () => {
    const actor = { userId: 'owner-user-1', isAdmin: false };
    const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypisom'), Buffer.alloc(1984, 3)]);
    const init = await service.init({ ownerUserId: actor.userId, fileName: 'v.mp4', mimeType: 'video/mp4', sizeBytes: mp4.length, purpose: 'EDUCATIONAL_CONTENT' });
    const row = await db.mediaUpload.findUniqueOrThrow({ where: { id: init.uploadId } });
    storage.objects.set(row.storageKey, mp4);
    await service.complete(init.uploadId, actor);

    const j1 = await reads.createVideoJob(init.mediaId, `video:${init.mediaId}`);
    const j2 = await reads.createVideoJob(init.mediaId, `video:${init.mediaId}`);
    expect(j1.created).toBe(true);
    expect(j2.created).toBe(false);

    await reads.upsertVariant(init.mediaId, { kind: 'HLS_RENDITION', label: '240p', key: 'k1', width: 426, height: 240 });
    await reads.upsertVariant(init.mediaId, { kind: 'HLS_RENDITION', label: '240p', key: 'k1', width: 426, height: 240, bitrateKbps: 400 });
    expect(await reads.listVariants(init.mediaId)).toHaveLength(1);

    // not ready yet
    await expect(service.playbackMaster(init.mediaId, actor)).rejects.toMatchObject({ code: 'MEDIA_STATE_CONFLICT' });

    const masterKey = `media/${init.mediaId}/hls/master.m3u8`;
    storage.objects.set(masterKey, Buffer.from('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\n240p/index.m3u8\n'));
    await reads.setProcessing(init.mediaId, 'READY', { hlsMasterKey: masterKey, durationMs: 9000, width: 426, height: 240 });
    const pl = await service.playbackMaster(init.mediaId, actor);
    expect(pl.body).toContain(`https://api.test/api/media/assets/${init.mediaId}/hls/240p/index.m3u8`);
    expect(pl.ttlSeconds).toBeGreaterThanOrEqual(15 * 60);

    // other users are refused
    await expect(service.playbackMaster(init.mediaId, { userId: 'other-user-2', isAdmin: false })).rejects.toMatchObject({ code: 'MEDIA_NOT_FOUND' });
  });

  it('delete is soft; purge removes objects after the grace period', async () => {
    const actor = { userId: 'owner-user-1', isAdmin: false };
    const init = await service.init({ ownerUserId: actor.userId, fileName: 'd.png', mimeType: 'image/png', sizeBytes: PNG.length, purpose: 'GENERAL_MEDIA' });
    const row = await db.mediaUpload.findUniqueOrThrow({ where: { id: init.uploadId } });
    storage.objects.set(row.storageKey, PNG);
    const done = await service.complete(init.uploadId, actor);
    await service.deleteAsset(done.mediaId, actor);
    await expect(service.get(done.mediaId, actor)).rejects.toMatchObject({ code: 'MEDIA_NOT_FOUND' });
    const purged = await service.purgeDeleted(new Date(Date.now() + 1000), 50);
    expect(purged).toBeGreaterThanOrEqual(1);
    expect(storage.objects.has(row.storageKey)).toBe(false);
  });

  it.skipIf(!hasFfmpeg)('real transcode: 320x240 mp4 -> HLS 240p, master rewritten, READY', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'vt-'));
    try {
      const src = join(dir, 'in.mp4');
      execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=320x240:rate=25', '-t', '3', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', src]);
      const mp4 = readFileSync(src);
      const actor = { userId: 'owner-user-1', isAdmin: false };
      const init = await service.init({ ownerUserId: actor.userId, fileName: 'v.mp4', mimeType: 'video/mp4', sizeBytes: mp4.length, purpose: 'EDUCATIONAL_CONTENT' });
      const row = await db.mediaUpload.findUniqueOrThrow({ where: { id: init.uploadId } });
      storage.objects.set(row.storageKey, mp4);
      await service.complete(init.uploadId, actor);

      await processVideoAsset({ assetId: init.mediaId, final: true }, {
        storage: storage as unknown as MultipartCapableStorage,
        reads,
        ffmpegPath: 'ffmpeg',
        ffprobePath: 'ffprobe',
        ffmpegTimeoutMs: 120_000,
        workRoot: dir,
      });

      const asset = await reads.getAsset(init.mediaId);
      expect(asset?.status).toBe('READY');
      expect(asset?.hlsMasterKey).toBe(`media/${init.mediaId}/hls/master.m3u8`);
      expect(asset?.width).toBe(320);
      expect(storage.objects.has(`media/${init.mediaId}/hls/240p/index.m3u8`)).toBe(true);
      expect(await reads.listVariants(init.mediaId)).toHaveLength(2); // 240p rendition + poster

      const master = await service.playbackMaster(init.mediaId, actor);
      expect(master.body).toContain(`https://api.test/api/media/assets/${init.mediaId}/hls/240p/index.m3u8`);
      const child = await service.playbackChild(init.mediaId, actor, '240p/index.m3u8');
      expect(child.body).toMatch(/https:\/\/storage\.test\/media\/.*\/seg_00000\.ts\?sig=2/);
      expect(child.body).not.toMatch(/\n(?!#)[^h\s][^\n]*\.ts\n/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 180_000);
});
