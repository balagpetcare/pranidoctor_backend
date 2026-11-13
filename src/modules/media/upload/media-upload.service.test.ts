import { Readable } from 'node:stream';

import { describe, expect, it } from 'vitest';

import { MediaError } from '../core/media.errors.js';
import { loadMediaPolicy } from '../core/media.policy.js';

import { MediaUploadService } from './media-upload.service.js';
import type { CompletedAsset, MediaUploadStore, UploadRecord } from './media-upload.service.js';

const MIB = 1024 * 1024;
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);

class FakeStore implements MediaUploadStore {
  uploads = new Map<string, UploadRecord>();
  failed: string[] = [];
  finalized = 0;
  async findUploadByIdempotency(o: string, k: string) {
    return [...this.uploads.values()].find((u) => u.ownerUserId === o && u.idempotencyKey === k) ?? null;
  }
  async createUpload(r: UploadRecord) { this.uploads.set(r.id, { ...r }); }
  async getUpload(id: string) { const r = this.uploads.get(id); return r ? { ...r } : null; }
  async updateUpload(id: string, p: Partial<UploadRecord>) { Object.assign(this.uploads.get(id)!, p); }
  async finalizeUpload(rec: UploadRecord, r: { kind: 'IMAGE'|'VIDEO'|'AUDIO'|'DOCUMENT'; mime: string; sha256: string; sizeBytes: number }): Promise<CompletedAsset> {
    if (this.uploads.get(rec.id)!.state !== 'COMPLETED') this.finalized++;
    this.uploads.get(rec.id)!.state = 'COMPLETED';
    return { mediaId: rec.mediaId, uploadedFileId: 'uf-' + rec.mediaId, kind: r.kind, mime: r.mime, sizeBytes: r.sizeBytes, sha256: r.sha256, needsProcessing: r.kind !== 'DOCUMENT' };
  }
  async markAssetFailed(m: string) { this.failed.push(m); }
}

class FakeStorage {
  objects = new Map<string, Buffer>();
  parts = new Map<string, Map<number, { etag: string; sizeBytes: number }>>();
  aborted: string[] = [];
  deleted: string[] = [];
  put(key: string, b: Buffer) { this.objects.set(key, b); }
  async createMultipartUpload() { return { uploadId: 'up-1' }; }
  async signUploadPart(i: { partNumber: number }) { return `https://s3.test/part/${i.partNumber}?sig=x`; }
  async getSignedPutUrl(i: { key: string }) { return `https://s3.test/${i.key}?sig=x`; }
  async listParts(i: { uploadId: string }) {
    return [...(this.parts.get(i.uploadId) ?? new Map()).entries()].map(([partNumber, v]) => ({ partNumber, ...v }));
  }
  async completeMultipartUpload() { return {}; }
  async abortMultipartUpload(i: { uploadId: string }) { this.aborted.push(i.uploadId); }
  async headObject(k: string) { const o = this.objects.get(k); return o ? { sizeBytes: o.length } : null; }
  async getObjectRange(k: string, s: number, e: number) { return this.objects.get(k)!.subarray(s, e + 1); }
  async getObjectStream(k: string) { return Readable.from([this.objects.get(k)!]); }
  async deleteObjects(keys: string[]) { this.deleted.push(...keys); keys.forEach((k) => this.objects.delete(k)); return keys.length; }
}

function setup() {
  const store = new FakeStore();
  const storage = new FakeStorage();
  let n = 0;
  const svc = new MediaUploadService(store, storage as never, loadMediaPolicy({}), { now: () => new Date('2026-01-01T00:00:00Z') }, () => `id-test-${String(++n).padStart(4, "0")}`);
  return { store, storage, svc };
}

describe('MediaUploadService', () => {
  it('rejects disallowed type, oversize and empty at init', async () => {
    const { svc } = setup();
    const base = { ownerUserId: 'u1', fileName: 'a.png', purpose: 'GENERAL_MEDIA' };
    await expect(svc.init({ ...base, mimeType: 'application/x-msdownload', sizeBytes: 10 })).rejects.toMatchObject({ code: 'MEDIA_TYPE_NOT_ALLOWED' });
    await expect(svc.init({ ...base, mimeType: 'image/png', sizeBytes: 50 * MIB })).rejects.toMatchObject({ code: 'MEDIA_TOO_LARGE' });
    await expect(svc.init({ ...base, mimeType: 'image/png', sizeBytes: 0 })).rejects.toMatchObject({ code: 'MEDIA_EMPTY' });
  });

  it('small file: single presigned PUT, then complete verifies magic bytes and finalizes once', async () => {
    const { svc, storage, store } = setup();
    const init = await svc.init({ ownerUserId: 'u1', fileName: 'x.png', mimeType: 'image/png', sizeBytes: PNG.length, purpose: 'GENERAL_MEDIA' });
    expect(init.mode).toBe('SINGLE');
    expect(init.uploadUrl).toContain('media/');
    storage.put([...store.uploads.values()][0]!.objectKey, PNG);
    const done = await svc.complete(init.uploadId, 'u1', undefined);
    expect(done.mime).toBe('image/png');
    expect(done.sha256).toMatch(/^[0-9a-f]{64}$/);
    await svc.complete(init.uploadId, 'u1', undefined); // idempotent retry
    expect(store.finalized).toBe(1);
  });

  it('content that is not the declared type is deleted and marked failed', async () => {
    const { svc, storage, store } = setup();
    const exe = Buffer.concat([Buffer.from('MZ'), Buffer.alloc(100)]);
    const init = await svc.init({ ownerUserId: 'u1', fileName: 'x.png', mimeType: 'image/png', sizeBytes: exe.length, purpose: 'GENERAL_MEDIA' });
    const key = [...store.uploads.values()][0]!.objectKey;
    storage.put(key, exe);
    await expect(svc.complete(init.uploadId, 'u1', undefined)).rejects.toBeInstanceOf(MediaError);
    expect(storage.deleted).toContain(key);
    expect(store.failed.length).toBe(1);
  });

  it('size mismatch is an integrity failure', async () => {
    const { svc, storage, store } = setup();
    const init = await svc.init({ ownerUserId: 'u1', fileName: 'x.png', mimeType: 'image/png', sizeBytes: PNG.length + 5, purpose: 'GENERAL_MEDIA' });
    storage.put([...store.uploads.values()][0]!.objectKey, PNG);
    await expect(svc.complete(init.uploadId, 'u1', undefined)).rejects.toMatchObject({ code: 'MEDIA_INTEGRITY_FAILED' });
  });

  it('other users cannot see or complete an upload', async () => {
    const { svc } = setup();
    const init = await svc.init({ ownerUserId: 'u1', fileName: 'x.png', mimeType: 'image/png', sizeBytes: 100, purpose: 'GENERAL_MEDIA' });
    await expect(svc.complete(init.uploadId, 'u2', undefined)).rejects.toMatchObject({ code: 'MEDIA_NOT_FOUND' });
    await expect(svc.abort(init.uploadId, 'u2')).rejects.toMatchObject({ code: 'MEDIA_NOT_FOUND' });
  });

  it('idempotency key returns the same session and rejects a different file', async () => {
    const { svc } = setup();
    const a = await svc.init({ ownerUserId: 'u1', fileName: 'x.png', mimeType: 'image/png', sizeBytes: 100, purpose: 'GENERAL_MEDIA', idempotencyKey: 'k1' });
    const b = await svc.init({ ownerUserId: 'u1', fileName: 'x.png', mimeType: 'image/png', sizeBytes: 100, purpose: 'GENERAL_MEDIA', idempotencyKey: 'k1' });
    expect(b.uploadId).toBe(a.uploadId);
    await expect(svc.init({ ownerUserId: 'u1', fileName: 'y.png', mimeType: 'image/png', sizeBytes: 200, purpose: 'GENERAL_MEDIA', idempotencyKey: 'k1' })).rejects.toMatchObject({ code: 'MEDIA_STATE_CONFLICT' });
  });

  it('large video uses multipart: sign parts, list for resume, validate parts, abort', async () => {
    const { svc, storage } = setup();
    const size = 100 * MIB;
    const init = await svc.init({ ownerUserId: 'u1', fileName: 'v.mp4', mimeType: 'video/mp4', sizeBytes: size, purpose: 'EDUCATIONAL_CONTENT' });
    expect(init.mode).toBe('MULTIPART');
    expect(init.partCount).toBe(Math.ceil(size / init.partSizeBytes!));
    const signed = await svc.signParts(init.uploadId, 'u1', [1, 2, 2]);
    expect(signed.map((s) => s.partNumber)).toEqual([1, 2]);
    expect(signed[0]!.sizeBytes).toBe(init.partSizeBytes);
    await expect(svc.signParts(init.uploadId, 'u1', [999])).rejects.toMatchObject({ code: 'MEDIA_INVALID_PARTS' });
    storage.parts.set('up-1', new Map([[1, { etag: 'e1', sizeBytes: init.partSizeBytes! }]]));
    expect((await svc.listUploadedParts(init.uploadId, 'u1')).length).toBe(1);
    await expect(svc.complete(init.uploadId, 'u1', [{ partNumber: 1, etag: 'e1' }])).rejects.toMatchObject({ code: 'MEDIA_INVALID_PARTS' });
    await svc.abort(init.uploadId, 'u1');
    expect(storage.aborted).toEqual(['up-1']);
    await expect(svc.signParts(init.uploadId, 'u1', [1])).rejects.toMatchObject({ code: 'MEDIA_STATE_CONFLICT' });
  });

  it('rejects a part whose ETag differs from what storage holds', async () => {
    const { svc, storage } = setup();
    const size = 40 * MIB;
    const init = await svc.init({ ownerUserId: 'u1', fileName: 'v.mp4', mimeType: 'video/mp4', sizeBytes: size, purpose: 'EDUCATIONAL_CONTENT' });
    const m = new Map<number, { etag: string; sizeBytes: number }>();
    for (let i = 1; i <= init.partCount!; i++) m.set(i, { etag: 'real' + i, sizeBytes: i < init.partCount! ? init.partSizeBytes! : size - init.partSizeBytes! * (init.partCount! - 1) });
    storage.parts.set('up-1', m);
    const forged = [...m.keys()].map((n) => ({ partNumber: n, etag: 'forged' }));
    await expect(svc.complete(init.uploadId, 'u1', forged)).rejects.toMatchObject({ code: 'MEDIA_INVALID_PARTS' });
  });
});
