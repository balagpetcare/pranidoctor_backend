import { createHmac, timingSafeEqual } from 'node:crypto';

import { db, invalid, notFound } from './community.shared.js';
import type { CommunityMediaAsset } from '../../generated/prisma/index.js';
import { getUploadedFileBytes } from '../../legacy/web/lib/storage/upload-download.js';
import { compressImage } from '../media/media.image.processor.js';
import { getMediaService } from '../media/media.module.js';
import { decodePlaybackToken, encodePlaybackToken } from '../partner-auth/service-catalog.rules.js';


/**
 * Community media reuses what the platform already has: photos come from `/api/mobile/upload`
 * (`UploadedFile`), videos from `/api/media/uploads` (`MediaAsset`, transcoded to HLS by the media worker).
 * `community_media_assets` shares the id of that file and only adds ownership, tier and counters.
 */
const MAX_FEED_VIDEO_SEC = 90;
const MAX_LESSON_VIDEO_SEC = 60 * 60;

function secret(): string {
  const value = [process.env['MEDIA_PLAYBACK_SECRET'], process.env['MOBILE_JWT_SECRET'], process.env['AUTH_SECRET'], process.env['JWT_SECRET']]
    .map((v) => v?.trim())
    .find(Boolean);
  if (value) return value;
  if (process.env['NODE_ENV'] === 'production') throw new Error('MEDIA_PLAYBACK_SECRET is not configured');
  return 'dev-only-community-secret';
}
const sign = (payload: string): string => createHmac('sha256', secret()).update(`community-media:${payload}`).digest('base64url');
const same = (a: string, b: string): boolean => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};
export function mediaToken(assetId: string, expiresAtSec: number): string {
  return encodePlaybackToken({ a: assetId, exp: expiresAtSec }, sign);
}
export function verifyMediaToken(token: unknown, assetId: string): boolean {
  if (typeof token !== 'string' || !token) return false;
  return decodePlaybackToken(token, sign, Math.floor(Date.now() / 1000), same)?.a === assetId;
}

/** clamp(duration x 1.5, 15 minutes, 6 hours) */
export const playbackTtlSeconds = (durationSec: number): number =>
  Math.min(6 * 3600, Math.max(15 * 60, Math.round(durationSec * 1.5)));

const BASE = '/api/mobile/community/media';
/** Photo links stay the same for a day so the phone can cache them. */
export function imageUrl(assetId: string): string {
  const day = 86_400;
  const exp = (Math.floor(Date.now() / 1000 / day) + 2) * day;
  return `${BASE}/${assetId}/image?pt=${encodeURIComponent(mediaToken(assetId, exp))}`;
}
export function videoUrls(assetId: string, durationSec: number): { url: string; posterUrl: string; expiresAt: string } {
  const exp = Math.floor(Date.now() / 1000) + playbackTtlSeconds(durationSec);
  const pt = encodeURIComponent(mediaToken(assetId, exp));
  return {
    url: `${BASE}/${assetId}/master.m3u8?pt=${pt}`,
    posterUrl: `${BASE}/${assetId}/poster?pt=${pt}`,
    expiresAt: new Date(exp * 1000).toISOString(),
  };
}

export interface MediaView {
  id: string;
  mediaAssetId: string;
  kind: 'IMAGE' | 'VIDEO';
  sortOrder: number;
  status: string;
  url: string | null;
  posterUrl: string | null;
  durationSec: number | null;
}
export function mediaView(row: { id: string; sortOrder: number; mediaAsset: CommunityMediaAsset }): MediaView {
  const a = row.mediaAsset;
  const durationSec = a.durationMs === null ? null : Math.round(a.durationMs / 1000);
  const video = a.kind === 'VIDEO' && a.status === 'READY' ? videoUrls(a.id, durationSec ?? 0) : null;
  return {
    id: row.id,
    mediaAssetId: a.id,
    kind: a.kind,
    sortOrder: row.sortOrder,
    status: a.status,
    url: a.kind === 'IMAGE' ? imageUrl(a.id) : video?.url ?? null,
    posterUrl: video?.posterUrl ?? null,
    durationSec,
  };
}

const videoStatus = (status: string): 'PROCESSING' | 'READY' | 'FAILED' =>
  status === 'READY' ? 'READY' : status === 'FAILED' || status === 'DELETED' ? 'FAILED' : 'PROCESSING';

/** Checks that the files belong to this user and are the right kind, and registers them with the community. */
export async function claimMedia(ownerId: string, ids: string[], use: 'POST' | 'LESSON' | 'COVER'): Promise<{ id: string; kind: 'IMAGE' | 'VIDEO' }[]> {
  if (!ids.length) return [];
  // The partner app sends photos through `/api/media/uploads`, which hands back a MediaAsset id; the photo itself is its UploadedFile.
  const linked = await db().mediaAsset.findMany({
    where: { id: { in: ids }, ownerUserId: ownerId, kind: 'IMAGE', deletedAt: null, uploadedFileId: { not: null } }, select: { id: true, uploadedFileId: true },
  });
  const fileOf = new Map(linked.map((m) => [m.id, m.uploadedFileId]));
  const unique = [...new Set(ids.map((id) => fileOf.get(id) ?? id))];
  const [images, videos] = await Promise.all([
    db().uploadedFile.findMany({
      where: { id: { in: unique }, ownerUserId: ownerId, status: 'ACTIVE', mimeType: { in: ['image/jpeg', 'image/png', 'image/webp'] } },
    }),
    db().mediaAsset.findMany({ where: { id: { in: unique }, ownerUserId: ownerId, kind: 'VIDEO', deletedAt: null, status: { not: 'UPLOADING' } } }),
  ]);
  if (images.length + videos.length !== unique.length) throw invalid('ছবি বা ভিডিও পাওয়া যায়নি। আবার আপলোড করুন।');
  if (use === 'LESSON' && (images.length || videos.length !== 1)) throw invalid('প্রতিটি পাঠে একটি ভিডিও দিন।');
  if (use === 'COVER' && videos.length) throw invalid('কভারে শুধু ছবি দেওয়া যায়।');
  if (use === 'POST' && videos.length && unique.length > 1) throw invalid('একটি পোস্টে একটি ভিডিও, অথবা সর্বোচ্চ ১০টি ছবি দেওয়া যায়।');
  if (use === 'POST' && images.length > 10) throw invalid('একটি পোস্টে সর্বোচ্চ ১০টি ছবি দেওয়া যায়।');
  const maxSec = use === 'POST' ? MAX_FEED_VIDEO_SEC : MAX_LESSON_VIDEO_SEC;
  for (const v of videos) {
    if (v.status === 'FAILED') throw invalid('ভিডিওটি প্রস্তুত করা যায়নি। আবার আপলোড করুন।');
    if (v.durationMs && v.durationMs / 1000 > maxSec + 1) {
      throw invalid(use === 'POST' ? 'পোস্টের ভিডিও সর্বোচ্চ ৯০ সেকেন্ডের হতে পারে।' : 'পাঠের ভিডিও সর্বোচ্চ ৬০ মিনিটের হতে পারে।');
    }
  }
  for (const f of images) {
    await db().communityMediaAsset.upsert({
      where: { id: f.id },
      create: { id: f.id, ownerId, kind: 'IMAGE', status: 'READY', storagePrefix: f.storageKey, width: f.width, height: f.height, bytes: BigInt(f.sizeBytes), processedAt: new Date() },
      update: {},
    });
  }
  for (const v of videos) {
    const state = { status: videoStatus(v.status), durationMs: v.durationMs, width: v.width, height: v.height, processedAt: v.processedAt };
    await db().communityMediaAsset.upsert({
      where: { id: v.id },
      create: { id: v.id, ownerId, kind: 'VIDEO', storagePrefix: `media/${v.id}/`, bytes: v.sizeBytes, ...state },
      update: state,
    });
  }
  const kinds = new Map<string, 'IMAGE' | 'VIDEO'>([...images.map((f) => [f.id, 'IMAGE'] as const), ...videos.map((v) => [v.id, 'VIDEO'] as const)]);
  return unique.map((id) => ({ id, kind: kinds.get(id)! }));
}

/** Copies the media worker's progress into the community rows. Runs from the sweeper. */
export async function syncVideoStatus(limit = 200): Promise<number> {
  const waiting = await db().communityMediaAsset.findMany({ where: { kind: 'VIDEO', status: 'PROCESSING' }, take: limit, orderBy: { createdAt: 'asc' }, select: { id: true } });
  if (!waiting.length) return 0;
  const assets = await db().mediaAsset.findMany({ where: { id: { in: waiting.map((w) => w.id) } } });
  let changed = 0;
  for (const a of assets) {
    const status = a.deletedAt ? 'FAILED' : videoStatus(a.status);
    if (status === 'PROCESSING') continue;
    await db().communityMediaAsset.update({
      where: { id: a.id },
      data: { status, durationMs: a.durationMs, width: a.width, height: a.height, processedAt: a.processedAt ?? new Date() },
    });
    changed += 1;
  }
  return changed;
}

/** Bytes for a photo: re-encoded, so camera location (EXIF) never reaches another user. */
export async function readImage(assetId: string): Promise<{ body: Buffer; contentType: string }> {
  const asset = await db().communityMediaAsset.findFirst({ where: { id: assetId, kind: 'IMAGE' }, select: { id: true } });
  const file = asset ? await getUploadedFileBytes(assetId) : 'NOT_FOUND';
  if (typeof file === 'string') throw notFound('ছবিটি পাওয়া যায়নি।');
  const image = await compressImage(file.body, file.contentType);
  return { body: image.buffer, contentType: image.mimeType };
}
export async function readMaster(assetId: string, token: string): Promise<string> {
  const pt = encodeURIComponent(token);
  const body = await getMediaService().playbackMasterTrusted(assetId, (ref) => `${ref}?pt=${pt}`);
  await countView(assetId);
  return body;
}
export const readChild = (assetId: string, ref: string): Promise<string> => getMediaService().playbackChildTrusted(assetId, ref);
export const posterRedirect = (assetId: string): Promise<string | null> => getMediaService().posterUrlTrusted(assetId, 900);

export async function countView(assetId: string): Promise<void> {
  const day = new Date(new Date().toISOString().slice(0, 10));
  await db().communityMediaView.upsert({
    where: { mediaAssetId_day: { mediaAssetId: assetId, day } },
    create: { mediaAssetId: assetId, day, views: 1 },
    update: { views: { increment: 1 } },
  });
}
export async function adminVideoPreview(assetId: string): Promise<{ url: string; posterUrl: string | null }> {
  const asset = await db().communityMediaAsset.findFirst({ where: { id: assetId, kind: 'VIDEO' }, select: { sourceDeletedAt: true } });
  if (!asset) throw notFound('ভিডিওটি পাওয়া যায়নি।');
  const url = asset.sourceDeletedAt ? null : await getMediaService().originalUrlTrusted(assetId, 900);
  if (!url) throw notFound('মূল ভিডিওটি আর রাখা নেই। অ্যাপ থেকে দেখুন।');
  return { url, posterUrl: await getMediaService().posterUrlTrusted(assetId, 900) };
}
