import { randomUUID } from 'node:crypto';

import { MediaError } from '../core/media.errors.js';
import { originalKey, sanitizeDisplayName } from '../core/media.keys.js';
import { expectedPartSize, planMultipart, validateCompletedParts } from '../core/media.multipart.js';
import type { CompletedPart, MultipartPlan } from '../core/media.multipart.js';
import { kindForMime, needsMultipart, validateUpload } from '../core/media.policy.js';
import type { MediaKind, MediaPolicy } from '../core/media.policy.js';
import type { MultipartCapableStorage } from '../storage/interfaces/multipart-storage.interface.js';

export type UploadState = 'INITIATED' | 'UPLOADING' | 'COMPLETED' | 'ABORTED' | 'EXPIRED' | 'FAILED';

export interface UploadRecord {
  id: string;
  mediaId: string;
  ownerUserId: string;
  idempotencyKey: string | null;
  mode: 'SINGLE' | 'MULTIPART';
  state: UploadState;
  purpose: string;
  displayName: string;
  declaredMime: string;
  expectedKind: MediaKind;
  sizeBytes: number;
  objectKey: string;
  storageUploadId: string | null;
  partSizeBytes: number | null;
  partCount: number | null;
  expiresAt: Date;
  completedAt: Date | null;
}

export interface CompletedAsset {
  mediaId: string;
  uploadedFileId: string | null;
  kind: MediaKind;
  mime: string;
  sizeBytes: number;
  sha256: string;
  needsProcessing: boolean;
}

/** Persistence port; implemented by the Prisma repository and by an in-memory fake in tests. */
export interface MediaUploadStore {
  findUploadByIdempotency(ownerUserId: string, key: string): Promise<UploadRecord | null>;
  createUpload(rec: UploadRecord): Promise<void>;
  getUpload(id: string): Promise<UploadRecord | null>;
  updateUpload(id: string, patch: Partial<UploadRecord>): Promise<void>;
  /** One transaction: UploadedFile row, asset -> UPLOADED, upload -> COMPLETED. Idempotent per upload. */
  finalizeUpload(
    rec: UploadRecord,
    result: { kind: MediaKind; mime: string; ext: string; sha256: string; sizeBytes: number },
  ): Promise<CompletedAsset>;
  markAssetFailed(mediaId: string, reason: string): Promise<void>;
}

export interface InitUploadInput {
  ownerUserId: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  purpose: string;
  idempotencyKey?: string | undefined;
  allowedKinds?: readonly MediaKind[] | undefined;
}

export interface InitUploadResult {
  uploadId: string;
  mediaId: string;
  mode: 'SINGLE' | 'MULTIPART';
  expiresAt: Date;
  partSizeBytes?: number;
  partCount?: number;
  /** SINGLE mode only. */
  uploadUrl?: string;
}

export interface Clock {
  now(): Date;
}

function safeExt(fileName: string): string {
  const m = /\.([A-Za-z0-9]{1,8})$/.exec(fileName);
  return m?.[1] ? m[1].toLowerCase() : 'bin';
}

export class MediaUploadService {
  constructor(
    private readonly store: MediaUploadStore,
    private readonly storage: MultipartCapableStorage,
    private readonly policy: MediaPolicy,
    private readonly clock: Clock = { now: () => new Date() },
    private readonly newId: () => string = randomUUID,
  ) {}

  private plan(rec: UploadRecord): MultipartPlan {
    return {
      partSizeBytes: rec.partSizeBytes ?? rec.sizeBytes,
      partCount: rec.partCount ?? 1,
      totalBytes: rec.sizeBytes,
    };
  }

  private async mustOwn(uploadId: string, ownerUserId: string): Promise<UploadRecord> {
    const rec = await this.store.getUpload(uploadId);
    // Same error for missing and foreign uploads so ids cannot be probed.
    if (!rec || rec.ownerUserId !== ownerUserId) throw new MediaError('MEDIA_NOT_FOUND', 'Upload not found');
    return rec;
  }

  async init(input: InitUploadInput): Promise<InitUploadResult> {
    if (input.idempotencyKey) {
      const existing = await this.store.findUploadByIdempotency(input.ownerUserId, input.idempotencyKey);
      if (existing && (existing.state === 'INITIATED' || existing.state === 'UPLOADING')) {
        if (existing.sizeBytes !== input.sizeBytes || existing.displayName !== sanitizeDisplayName(input.fileName)) {
          throw new MediaError('MEDIA_STATE_CONFLICT', 'Idempotency key was used for a different file');
        }
        return this.describe(existing);
      }
    }

    // Pre-flight on declared metadata only; the real content is verified at completion.
    const declared = input.mimeType.trim().toLowerCase();
    const kind = kindForMime(declared);
    if (!kind || !this.policy.allowed.has(declared)) {
      throw new MediaError('MEDIA_TYPE_NOT_ALLOWED', `File type not allowed: ${declared || 'unknown'}`);
    }
    if (input.allowedKinds && !input.allowedKinds.includes(kind)) {
      throw new MediaError('MEDIA_TYPE_NOT_ALLOWED', `${kind} files are not accepted here`);
    }
    if (!Number.isFinite(input.sizeBytes) || input.sizeBytes <= 0) {
      throw new MediaError('MEDIA_EMPTY', 'File is empty');
    }
    if (input.sizeBytes > this.policy.limits[kind]) {
      throw new MediaError('MEDIA_TOO_LARGE', `${kind} exceeds the size limit`, {
        limitBytes: this.policy.limits[kind],
      });
    }

    const mediaId = this.newId();
    const key = originalKey(mediaId, safeExt(input.fileName));
    const multipart = needsMultipart(this.policy, input.sizeBytes);
    const now = this.clock.now();
    const expiresAt = new Date(now.getTime() + this.policy.sessionTtlSeconds * 1000);

    const rec: UploadRecord = {
      id: this.newId(),
      mediaId,
      ownerUserId: input.ownerUserId,
      idempotencyKey: input.idempotencyKey ?? null,
      mode: multipart ? 'MULTIPART' : 'SINGLE',
      state: 'INITIATED',
      purpose: input.purpose,
      displayName: sanitizeDisplayName(input.fileName),
      declaredMime: declared,
      expectedKind: kind,
      sizeBytes: input.sizeBytes,
      objectKey: key,
      storageUploadId: null,
      partSizeBytes: null,
      partCount: null,
      expiresAt,
      completedAt: null,
    };

    if (multipart) {
      const plan = planMultipart(input.sizeBytes, this.policy.partSizeBytes);
      const { uploadId } = await this.storage.createMultipartUpload({
        key,
        contentType: declared,
        metadata: { mediaid: mediaId },
      });
      rec.storageUploadId = uploadId;
      rec.partSizeBytes = plan.partSizeBytes;
      rec.partCount = plan.partCount;
    }
    await this.store.createUpload(rec);
    return this.describe(rec, true);
  }

  private async describe(rec: UploadRecord, fresh = false): Promise<InitUploadResult> {
    const out: InitUploadResult = {
      uploadId: rec.id,
      mediaId: rec.mediaId,
      mode: rec.mode,
      expiresAt: rec.expiresAt,
    };
    if (rec.mode === 'MULTIPART') {
      out.partSizeBytes = rec.partSizeBytes ?? 0;
      out.partCount = rec.partCount ?? 0;
    } else if (fresh || rec.state !== 'COMPLETED') {
      out.uploadUrl = await this.storage.getSignedPutUrl({
        key: rec.objectKey,
        expiresIn: this.policy.uploadUrlTtlSeconds,
        method: 'PUT',
      });
    }
    return out;
  }

  /** Presign part URLs (resumable: the client can ask again for any part). */
  async signParts(
    uploadId: string,
    ownerUserId: string,
    partNumbers: readonly number[],
  ): Promise<Array<{ partNumber: number; url: string; sizeBytes: number }>> {
    const rec = await this.mustOwn(uploadId, ownerUserId);
    this.assertOpen(rec);
    if (rec.mode !== 'MULTIPART' || !rec.storageUploadId) {
      throw new MediaError('MEDIA_STATE_CONFLICT', 'Upload is not multipart');
    }
    if (partNumbers.length === 0 || partNumbers.length > 100) {
      throw new MediaError('MEDIA_INVALID_PARTS', 'Request between 1 and 100 parts at a time');
    }
    const plan = this.plan(rec);
    const out = [];
    for (const n of new Set(partNumbers)) {
      const sizeBytes = expectedPartSize(plan, n);
      const url = await this.storage.signUploadPart({
        key: rec.objectKey,
        uploadId: rec.storageUploadId,
        partNumber: n,
        expiresIn: this.policy.uploadUrlTtlSeconds,
      });
      out.push({ partNumber: n, url, sizeBytes });
    }
    if (rec.state === 'INITIATED') await this.store.updateUpload(rec.id, { state: 'UPLOADING' });
    return out;
  }

  /** What storage already holds - lets a client resume after an app restart. */
  async listUploadedParts(uploadId: string, ownerUserId: string) {
    const rec = await this.mustOwn(uploadId, ownerUserId);
    this.assertOpen(rec);
    if (rec.mode !== 'MULTIPART' || !rec.storageUploadId) return [];
    return this.storage.listParts({ key: rec.objectKey, uploadId: rec.storageUploadId });
  }

  private assertOpen(rec: UploadRecord): void {
    if (rec.state === 'ABORTED' || rec.state === 'FAILED' || rec.state === 'EXPIRED') {
      throw new MediaError('MEDIA_STATE_CONFLICT', `Upload is ${rec.state.toLowerCase()}`);
    }
    if (rec.state !== 'COMPLETED' && rec.expiresAt.getTime() <= this.clock.now().getTime()) {
      throw new MediaError('MEDIA_STATE_CONFLICT', 'Upload session expired');
    }
  }

  async complete(
    uploadId: string,
    ownerUserId: string,
    parts: readonly CompletedPart[] | undefined,
  ): Promise<CompletedAsset> {
    const rec = await this.mustOwn(uploadId, ownerUserId);
    if (rec.state === 'COMPLETED') {
      // Idempotent retry: finalizeUpload returns the stored result.
      return this.store.finalizeUpload(rec, await this.verify(rec));
    }
    this.assertOpen(rec);

    if (rec.mode === 'MULTIPART') {
      if (!rec.storageUploadId) throw new MediaError('MEDIA_STATE_CONFLICT', 'Missing storage session');
      const plan = this.plan(rec);
      const held = await this.storage.listParts({ key: rec.objectKey, uploadId: rec.storageUploadId });
      const reported = validateCompletedParts(plan, parts ?? held.map((p) => ({ partNumber: p.partNumber, etag: p.etag })));
      // Trust storage over the client: sizes and ETags must match what S3 actually holds.
      for (const p of reported) {
        const h = held.find((x) => x.partNumber === p.partNumber);
        if (!h || h.etag !== p.etag || h.sizeBytes !== expectedPartSize(plan, p.partNumber)) {
          throw new MediaError('MEDIA_INVALID_PARTS', `Part ${p.partNumber} does not match stored data`);
        }
      }
      await this.storage.completeMultipartUpload({
        key: rec.objectKey,
        uploadId: rec.storageUploadId,
        parts: reported.map((p) => ({ partNumber: p.partNumber, etag: p.etag })),
      });
    }

    let verified;
    try {
      verified = await this.verify(rec);
    } catch (e) {
      // Never leave unverified bytes behind.
      await this.storage.deleteObjects([rec.objectKey]).catch(() => undefined);
      await this.store.updateUpload(rec.id, { state: 'FAILED' });
      await this.store.markAssetFailed(rec.mediaId, e instanceof MediaError ? e.code : 'VERIFY_FAILED');
      throw e;
    }
    return this.store.finalizeUpload(rec, verified);
  }

  /** HEAD for size, ranged GET for magic bytes, streamed SHA-256 for integrity. */
  private async verify(rec: UploadRecord) {
    const head = await this.storage.headObject(rec.objectKey);
    if (!head) throw new MediaError('MEDIA_NOT_FOUND', 'Uploaded object not found');
    if (head.sizeBytes !== rec.sizeBytes) {
      throw new MediaError('MEDIA_INTEGRITY_FAILED', 'Uploaded size does not match', {
        expected: rec.sizeBytes,
        actual: head.sizeBytes,
      });
    }
    const buf = await this.storage.getObjectRange(rec.objectKey, 0, Math.min(this.policy.sniffBytes, head.sizeBytes) - 1);
    const v = validateUpload(this.policy, {
      declaredMime: rec.declaredMime,
      fileName: rec.displayName,
      sizeBytes: head.sizeBytes,
      head: buf,
      allowedKinds: [rec.expectedKind],
    });
    const { createHash } = await import('node:crypto');
    const hash = createHash('sha256');
    const stream = await this.storage.getObjectStream(rec.objectKey);
    for await (const chunk of stream) hash.update(chunk as Buffer);
    return { kind: v.kind, mime: v.mime, ext: v.ext, sha256: hash.digest('hex'), sizeBytes: v.sizeBytes };
  }

  async abort(uploadId: string, ownerUserId: string): Promise<void> {
    const rec = await this.mustOwn(uploadId, ownerUserId);
    if (rec.state === 'COMPLETED') throw new MediaError('MEDIA_STATE_CONFLICT', 'Upload already completed');
    if (rec.state === 'ABORTED') return;
    if (rec.mode === 'MULTIPART' && rec.storageUploadId) {
      await this.storage.abortMultipartUpload({ key: rec.objectKey, uploadId: rec.storageUploadId });
    } else {
      await this.storage.deleteObjects([rec.objectKey]).catch(() => undefined);
    }
    await this.store.updateUpload(rec.id, { state: 'ABORTED' });
    await this.store.markAssetFailed(rec.mediaId, 'ABORTED');
  }
}
