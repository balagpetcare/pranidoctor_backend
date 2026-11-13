import type { PrismaClient } from '../../generated/prisma/index.js';
import { MediaAssetStatus, MediaJobStatus, MediaJobType } from '../../generated/prisma/index.js';

import type { MediaKind } from './core/media.policy.js';

export interface AssetView {
  id: string;
  ownerUserId: string;
  kind: MediaKind;
  status: string;
  purpose: string;
  displayName: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string | null;
  durationMs: number | null;
  width: number | null;
  height: number | null;
  hlsMasterKey: string | null;
  posterKey: string | null;
  originalKey: string;
  processingProgress: number;
  processingError: string | null;
  relatedType: string | null;
  relatedId: string | null;
  uploadedFileId: string | null;
  createdAt: Date;
  deletedAt: Date | null;
}

export interface MediaReadStore {
  getAsset(id: string): Promise<AssetView | null>;
  listOwnAssets(ownerUserId: string, limit: number): Promise<AssetView[]>;
  markDeleted(id: string): Promise<void>;
  setProcessing(id: string, status: 'PROCESSING' | 'READY' | 'FAILED', patch: {
    progress?: number;
    error?: string | null;
    hlsMasterKey?: string | null;
    posterKey?: string | null;
    durationMs?: number | null;
    width?: number | null;
    height?: number | null;
  }): Promise<void>;
  recordAudit(entry: { assetId?: string | null; actorUserId?: string | null; action: string; detail?: unknown }): Promise<void>;
  createVideoJob(assetId: string, idempotencyKey: string): Promise<{ id: string; created: boolean }>;
  markJob(idempotencyKey: string, status: 'ACTIVE' | 'COMPLETED' | 'FAILED', attempt: number, error?: string): Promise<void>;
  upsertVariant(assetId: string, v: {
    kind: 'HLS_RENDITION' | 'POSTER' | 'THUMBNAIL' | 'OPTIMIZED_IMAGE' | 'AUDIO_PLAYBACK';
    label: string;
    key: string;
    width?: number | null;
    height?: number | null;
    bitrateKbps?: number | null;
    sizeBytes?: number | null;
    segmentCount?: number | null;
    durationMs?: number | null;
  }): Promise<void>;
  listVariants(assetId: string): Promise<Array<{ kind: string; label: string; key: string; width: number | null; height: number | null; bitrateKbps: number | null }>>;
  /** Assets soft-deleted at least `graceMs` ago whose storage prefix still needs removing. */
  listDeletedAssetIds(olderThan: Date, limit: number): Promise<string[]>;
  markPurged(id: string): Promise<void>;
}

function toView(a: {
  id: string; ownerUserId: string; kind: string; status: string; purpose: string; displayName: string;
  mimeType: string; sizeBytes: bigint; sha256: string | null; durationMs: number | null; width: number | null;
  height: number | null; hlsMasterKey: string | null; posterKey: string | null; originalKey: string;
  processingProgress: number; processingError: string | null; relatedType: string | null; relatedId: string | null;
  uploadedFileId: string | null; createdAt: Date; deletedAt: Date | null;
}): AssetView {
  return { ...a, kind: a.kind as MediaKind, sizeBytes: Number(a.sizeBytes) };
}

export class PrismaMediaReadStore implements MediaReadStore {
  constructor(private readonly db: PrismaClient) {}

  async getAsset(id: string): Promise<AssetView | null> {
    const a = await this.db.mediaAsset.findUnique({ where: { id } });
    return a ? toView(a) : null;
  }

  async listOwnAssets(ownerUserId: string, limit: number): Promise<AssetView[]> {
    const rows = await this.db.mediaAsset.findMany({
      where: { ownerUserId, deletedAt: null },
      orderBy: { createdAt: 'desc' },
      take: Math.min(Math.max(limit, 1), 100),
    });
    return rows.map(toView);
  }

  async markDeleted(id: string): Promise<void> {
    await this.db.mediaAsset.update({
      where: { id },
      data: { status: MediaAssetStatus.DELETED, deletedAt: new Date() },
    });
  }

  async setProcessing(id: string, status: 'PROCESSING' | 'READY' | 'FAILED', patch: Parameters<MediaReadStore['setProcessing']>[2]): Promise<void> {
    await this.db.mediaAsset.update({
      where: { id },
      data: {
        status: status as MediaAssetStatus,
        ...(patch.progress !== undefined ? { processingProgress: patch.progress } : {}),
        ...(patch.error !== undefined ? { processingError: patch.error } : {}),
        ...(patch.hlsMasterKey !== undefined ? { hlsMasterKey: patch.hlsMasterKey } : {}),
        ...(patch.posterKey !== undefined ? { posterKey: patch.posterKey } : {}),
        ...(patch.durationMs !== undefined ? { durationMs: patch.durationMs } : {}),
        ...(patch.width !== undefined ? { width: patch.width } : {}),
        ...(patch.height !== undefined ? { height: patch.height } : {}),
        ...(status === 'READY' ? { processedAt: new Date() } : {}),
      },
    });
  }

  async recordAudit(entry: { assetId?: string | null; actorUserId?: string | null; action: string; detail?: unknown }): Promise<void> {
    await this.db.mediaAuditLog.create({
      data: {
        assetId: entry.assetId ?? null,
        actorUserId: entry.actorUserId ?? null,
        action: entry.action.slice(0, 48),
        detail: (entry.detail ?? undefined) as never,
      },
    });
  }

  async createVideoJob(assetId: string, idempotencyKey: string): Promise<{ id: string; created: boolean }> {
    const existing = await this.db.mediaProcessingJob.findUnique({ where: { idempotencyKey } });
    if (existing) return { id: existing.id, created: false };
    const job = await this.db.mediaProcessingJob.create({
      data: { assetId, type: MediaJobType.VIDEO_HLS, idempotencyKey },
    });
    return { id: job.id, created: true };
  }

  async markJob(idempotencyKey: string, status: 'ACTIVE' | 'COMPLETED' | 'FAILED', attempt: number, error?: string): Promise<void> {
    await this.db.mediaProcessingJob.update({
      where: { idempotencyKey },
      data: {
        status: status as MediaJobStatus,
        attempt,
        ...(status === 'ACTIVE' ? { startedAt: new Date() } : {}),
        ...(status !== 'ACTIVE' ? { finishedAt: new Date() } : {}),
        ...(error !== undefined ? { error: error.slice(0, 1000) } : {}),
      },
    });
  }

  async upsertVariant(assetId: string, v: Parameters<MediaReadStore['upsertVariant']>[1]): Promise<void> {
    const data = {
      assetId,
      kind: v.kind,
      label: v.label.slice(0, 32),
      key: v.key,
      width: v.width ?? null,
      height: v.height ?? null,
      bitrateKbps: v.bitrateKbps ?? null,
      sizeBytes: v.sizeBytes !== undefined && v.sizeBytes !== null ? BigInt(v.sizeBytes) : null,
      segmentCount: v.segmentCount ?? null,
      durationMs: v.durationMs ?? null,
    };
    await this.db.mediaVariant.upsert({
      where: { assetId_kind_label: { assetId, kind: v.kind, label: v.label.slice(0, 32) } },
      create: data,
      update: data,
    });
  }

  async listVariants(assetId: string) {
    return this.db.mediaVariant.findMany({
      where: { assetId },
      select: { kind: true, label: true, key: true, width: true, height: true, bitrateKbps: true },
      orderBy: [{ kind: 'asc' }, { label: 'asc' }],
    });
  }

  async listDeletedAssetIds(olderThan: Date, limit: number): Promise<string[]> {
    const rows = await this.db.mediaAsset.findMany({
      where: { deletedAt: { not: null, lte: olderThan }, status: MediaAssetStatus.DELETED },
      select: { id: true },
      take: limit,
    });
    return rows.map((r) => r.id);
  }

  async markPurged(id: string): Promise<void> {
    await this.db.mediaAsset.update({ where: { id }, data: { processingError: 'PURGED' } });
  }
}
