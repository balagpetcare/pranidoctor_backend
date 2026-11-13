import type { PrismaClient } from '../../generated/prisma/index.js';
import {
  MediaAssetStatus,
  MediaKind as PrismaMediaKind,
  MediaUploadMode,
  MediaUploadStatus,
  MobileUploadPurpose,
} from '../../generated/prisma/index.js';

import { MediaError } from './core/media.errors.js';
import type { MediaKind } from './core/media.policy.js';
import type {
  CompletedAsset,
  MediaUploadStore,
  UploadRecord,
  UploadState,
} from './upload/media-upload.service.js';

/** UploadedFile.sizeBytes is Int; legacy-linked assets are capped at 2^31-1 (see plan). */
const LEGACY_LINK_MAX_BYTES = 2_147_483_647;

type UploadWithAsset = Awaited<ReturnType<PrismaClient['mediaUpload']['findUnique']>> & {
  asset: { id: string; ownerUserId: string; kind: PrismaMediaKind; displayName: string; purpose: MobileUploadPurpose; mimeType: string; uploadedFileId: string | null };
};

function toRecord(u: NonNullable<UploadWithAsset>): UploadRecord {
  return {
    id: u.id,
    mediaId: u.assetId,
    ownerUserId: u.ownerUserId,
    idempotencyKey: u.idempotencyKey,
    mode: u.mode,
    state: u.status as UploadState,
    purpose: u.asset.purpose,
    displayName: u.asset.displayName,
    declaredMime: u.declaredMime ?? u.asset.mimeType,
    expectedKind: u.asset.kind as MediaKind,
    sizeBytes: Number(u.sizeBytes),
    objectKey: u.storageKey,
    storageUploadId: u.storageUploadId,
    partSizeBytes: u.partSizeBytes,
    partCount: u.partCount,
    expiresAt: u.expiresAt,
    completedAt: u.completedAt,
  };
}

/**
 * Prisma-backed persistence for the upload service.
 * One upload = one MediaAsset (the logical file) + one MediaUpload (the transfer session).
 */
export class PrismaMediaUploadStore implements MediaUploadStore {
  constructor(
    private readonly db: PrismaClient,
    private readonly bucket: string,
  ) {}

  private include = { asset: true } as const;

  async findUploadByIdempotency(ownerUserId: string, key: string): Promise<UploadRecord | null> {
    const u = await this.db.mediaUpload.findUnique({
      where: { ownerUserId_idempotencyKey: { ownerUserId, idempotencyKey: key } },
      include: this.include,
    });
    return u ? toRecord(u as NonNullable<UploadWithAsset>) : null;
  }

  async createUpload(rec: UploadRecord): Promise<void> {
    await this.db.$transaction([
      this.db.mediaAsset.create({
        data: {
          id: rec.mediaId,
          kind: rec.expectedKind,
          status: MediaAssetStatus.UPLOADING,
          purpose: rec.purpose as MobileUploadPurpose,
          ownerUserId: rec.ownerUserId,
          uploadedByUserId: rec.ownerUserId,
          displayName: rec.displayName,
          mimeType: rec.declaredMime,
          sizeBytes: BigInt(rec.sizeBytes),
          originalKey: rec.objectKey,
        },
      }),
      this.db.mediaUpload.create({
        data: {
          id: rec.id,
          assetId: rec.mediaId,
          ownerUserId: rec.ownerUserId,
          mode: rec.mode === 'MULTIPART' ? MediaUploadMode.MULTIPART : MediaUploadMode.SINGLE,
          status: MediaUploadStatus.INITIATED,
          storageKey: rec.objectKey,
          storageUploadId: rec.storageUploadId,
          declaredMime: rec.declaredMime,
          sizeBytes: BigInt(rec.sizeBytes),
          partSizeBytes: rec.partSizeBytes,
          partCount: rec.partCount,
          idempotencyKey: rec.idempotencyKey,
          expiresAt: rec.expiresAt,
        },
      }),
    ]);
  }

  async getUpload(id: string): Promise<UploadRecord | null> {
    const u = await this.db.mediaUpload.findUnique({ where: { id }, include: this.include });
    return u ? toRecord(u as NonNullable<UploadWithAsset>) : null;
  }

  async updateUpload(id: string, patch: Partial<UploadRecord>): Promise<void> {
    const data: Record<string, unknown> = {};
    if (patch.state !== undefined) data['status'] = patch.state as MediaUploadStatus;
    if (patch.state === 'ABORTED') data['abortedAt'] = new Date();
    if (patch.state === 'FAILED') data['failureReason'] = 'FAILED';
    if (Object.keys(data).length === 0) return;
    await this.db.mediaUpload.update({ where: { id }, data });
  }

  /**
   * Single transaction: create the UploadedFile row, link it to the asset, mark the asset
   * UPLOADED and the upload COMPLETED. Re-running for a completed upload returns the stored
   * result instead of creating a second UploadedFile.
   */
  async finalizeUpload(
    rec: UploadRecord,
    result: { kind: MediaKind; mime: string; ext: string; sha256: string; sizeBytes: number },
  ): Promise<CompletedAsset> {
    if (result.sizeBytes > LEGACY_LINK_MAX_BYTES) {
      throw new MediaError('MEDIA_TOO_LARGE', 'File exceeds the supported size for stored records');
    }
    return this.db.$transaction(async (tx) => {
      const asset = await tx.mediaAsset.findUniqueOrThrow({ where: { id: rec.mediaId } });
      if (asset.uploadedFileId) {
        return {
          mediaId: asset.id,
          uploadedFileId: asset.uploadedFileId,
          kind: asset.kind as MediaKind,
          mime: asset.mimeType,
          sizeBytes: Number(asset.sizeBytes),
          sha256: asset.sha256 ?? result.sha256,
          needsProcessing: asset.kind === 'VIDEO' || asset.kind === 'AUDIO' || asset.kind === 'IMAGE',
        } satisfies CompletedAsset;
      }

      const file = await tx.uploadedFile.create({
        data: {
          ownerUserId: rec.ownerUserId,
          bucket: this.bucket,
          storageKey: rec.objectKey,
          originalName: rec.displayName,
          mimeType: result.mime,
          sizeBytes: result.sizeBytes,
          fileCategory: rec.purpose as MobileUploadPurpose,
          checksum: result.sha256,
          status: 'ACTIVE',
        },
      });
      await tx.mediaAsset.update({
        where: { id: asset.id },
        data: {
          uploadedFileId: file.id,
          status: MediaAssetStatus.UPLOADED,
          kind: result.kind,
          mimeType: result.mime,
          sizeBytes: BigInt(result.sizeBytes),
          sha256: result.sha256,
          displayName: rec.displayName,
        },
      });
      await tx.mediaUpload.update({
        where: { id: rec.id },
        data: { status: MediaUploadStatus.COMPLETED, completedAt: new Date() },
      });
      return {
        mediaId: asset.id,
        uploadedFileId: file.id,
        kind: result.kind,
        mime: result.mime,
        sizeBytes: result.sizeBytes,
        sha256: result.sha256,
        needsProcessing: result.kind !== 'DOCUMENT',
      } satisfies CompletedAsset;
    });
  }

  async markAssetFailed(mediaId: string, reason: string): Promise<void> {
    await this.db.mediaAsset.updateMany({
      where: { id: mediaId, status: { in: [MediaAssetStatus.UPLOADING, MediaAssetStatus.UPLOADED] } },
      data: { status: MediaAssetStatus.FAILED, processingError: reason.slice(0, 500) },
    });
  }
}
