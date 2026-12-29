import { createHmac, timingSafeEqual } from 'node:crypto';

import { MediaKind, MobileUploadPurpose, OfferingApproval, type ProviderKind } from '../../generated/prisma/index.js';
import { getPrisma } from '../../shared/database/prisma.js';
import { getMediaService } from '../media/media.module.js';
import { notifyProviderServiceSubmission, recordProviderServiceDecision } from './doctor-review-notifications.js';

import { adminFail, ownedOffering, providerNames, type AdminResult } from './service-gallery.service.js';
import { VIDEO_ERROR_BN, decodePlaybackToken, encodePlaybackToken, serviceVideoMaxSeconds } from './service-catalog.rules.js';
import type { ServiceResult } from './partner-services.service.js';

const fail = (httpStatus: number, code: string, message: string): ServiceResult<never> => ({ ok: false, httpStatus, code, message });

// ───────────── view ─────────────

export type VideoView = {
  assetId: string;
  /** UPLOADED | QUEUED | PROCESSING | READY | FAILED */
  status: string;
  /** Bengali, ready to show when status is FAILED. */
  error: string | null;
  progress: number;
  durationSec: number | null;
  approval: OfferingApproval;
  approvalNote: string | null;
};

type AssetLite = { id: string; status: string; processingError: string | null; processingProgress: number; durationMs: number | null };

const toView = (a: AssetLite, approval: OfferingApproval, note: string | null): VideoView => ({
  assetId: a.id,
  status: a.status,
  error: a.processingError ? VIDEO_ERROR_BN[a.processingError] ?? 'ভিডিও প্রসেস করা যায়নি। আবার চেষ্টা করুন।' : null,
  progress: a.processingProgress,
  durationSec: a.durationMs ? Math.round(a.durationMs / 1000) : null,
  approval,
  approvalNote: note,
});

export async function videosForOfferings(offeringIds: string[]): Promise<Map<string, VideoView>> {
  const out = new Map<string, VideoView>();
  if (offeringIds.length === 0) return out;
  const rows = await getPrisma().providerServiceVideo.findMany({
    where: { offeringId: { in: offeringIds } },
    include: { mediaAsset: { select: { id: true, status: true, processingError: true, processingProgress: true, durationMs: true, deletedAt: true } } },
  });
  for (const r of rows) if (!r.mediaAsset.deletedAt) out.set(r.offeringId, toView(r.mediaAsset, r.approval, r.approvalNote));
  return out;
}

// ───────────── provider ─────────────

export async function attachOfferingVideo(input: { userId: string; offeringId: string; mediaAssetId: string }): Promise<ServiceResult<VideoView>> {
  const o = await ownedOffering(input.userId, input.offeringId);
  if ('err' in o) return o.err;
  const prisma = getPrisma();
  const asset = await prisma.mediaAsset.findFirst({
    where: { id: input.mediaAssetId, ownerUserId: input.userId, kind: MediaKind.VIDEO, purpose: MobileUploadPurpose.SERVICE_OFFERING_VIDEO, deletedAt: null },
    select: { id: true, status: true, processingError: true, processingProgress: true, durationMs: true, catalogMedia: { select: { id: true } }, serviceVideo: { select: { id: true } } },
  });
  if (!asset) return fail(404, 'NOT_FOUND', 'ভিডিও পাওয়া যায়নি।');
  if (asset.catalogMedia || asset.serviceVideo) return fail(409, 'ALREADY_LINKED', 'এই ভিডিও আগেই যোগ করা হয়েছে।');
  if (asset.status === 'UPLOADING' || asset.status === 'DELETED') return fail(409, 'NOT_UPLOADED', 'ভিডিও আপলোড শেষ হয়নি।');
  const max = serviceVideoMaxSeconds();
  if (asset.durationMs && asset.durationMs / 1000 > max + 1) return fail(422, 'VIDEO_TOO_LONG', VIDEO_ERROR_BN.VIDEO_TOO_LONG!);

  const old = await prisma.providerServiceVideo.findUnique({ where: { offeringId: o.row.id } });
  const created = await prisma.$transaction(async (tx) => {
    if (old) await tx.providerServiceVideo.delete({ where: { id: old.id } });
    const video = await tx.providerServiceVideo.create({ data: { offeringId: o.row.id, mediaAssetId: asset.id } });
    await notifyProviderServiceSubmission(tx, o.ctx.role, o.row.id, 'media');
    return video;
  });
  if (old) await prisma.mediaAsset.updateMany({ where: { id: old.mediaAssetId, status: { not: 'PROCESSING' } }, data: { status: 'DELETED', deletedAt: new Date() } });
  return { ok: true, data: toView(asset, created.approval, created.approvalNote) };
}

export async function deleteOfferingVideo(userId: string, offeringId: string): Promise<ServiceResult<null>> {
  const o = await ownedOffering(userId, offeringId);
  if ('err' in o) return o.err;
  const prisma = getPrisma();
  const v = await prisma.providerServiceVideo.findUnique({ where: { offeringId: o.row.id } });
  if (!v) return fail(404, 'NOT_FOUND', 'ভিডিও পাওয়া যায়নি।');
  await prisma.providerServiceVideo.delete({ where: { id: v.id } });
  await prisma.mediaAsset.updateMany({ where: { id: v.mediaAssetId, status: { not: 'PROCESSING' } }, data: { status: 'DELETED', deletedAt: new Date() } });
  return { ok: true, data: null };
}

// ───────────── admin ─────────────

export async function adminListPendingVideos(limit: number, offset: number) {
  const prisma = getPrisma();
  const where = { approval: OfferingApproval.PENDING, mediaAsset: { deletedAt: null } };
  const [rows, total] = await Promise.all([
    prisma.providerServiceVideo.findMany({
      where,
      orderBy: { createdAt: 'asc' },
      take: limit,
      skip: offset,
      include: {
        mediaAsset: { select: { id: true, status: true, processingError: true, processingProgress: true, durationMs: true } },
        offering: { select: { title: true, kind: true, providerId: true } },
      },
    }),
    prisma.providerServiceVideo.count({ where }),
  ]);
  const names = await providerNames(rows.map((r) => ({ kind: r.offering.kind as ProviderKind, providerId: r.offering.providerId })));
  return {
    total,
    rows: rows.map((r) => ({
      id: r.id,
      offeringId: r.offeringId,
      serviceTitle: r.offering.title,
      providerName: names.get(r.offering.providerId) ?? '—',
      video: toView(r.mediaAsset, r.approval, r.approvalNote),
      createdAt: r.createdAt.toISOString(),
    })),
  };
}

export async function adminVideoFor(offeringId: string): Promise<(VideoView & { id: string }) | null> {
  const v = await getPrisma().providerServiceVideo.findUnique({
    where: { offeringId },
    include: { mediaAsset: { select: { id: true, status: true, processingError: true, processingProgress: true, durationMs: true, deletedAt: true } } },
  });
  return v && !v.mediaAsset.deletedAt ? { id: v.id, ...toView(v.mediaAsset, v.approval, v.approvalNote) } : null;
}

export async function adminDecideVideo(id: string, action: 'approve' | 'reject', note: string | undefined, reviewerId?: string): Promise<AdminResult> {
  const prisma = getPrisma();
  const v = await prisma.providerServiceVideo.findUnique({ where: { id }, include: { mediaAsset: { select: { status: true } } } });
  if (!v) return adminFail(404, 'NOT_FOUND', 'ভিডিও পাওয়া যায়নি।');
  if (action === 'approve' && v.mediaAsset.status !== 'READY') return adminFail(409, 'NOT_READY', 'ভিডিও প্রসেসিং শেষ হয়নি; শেষ হলে অনুমোদন দিন।');
  await prisma.$transaction(async (tx) => {
    await tx.providerServiceVideo.update({ where: { id }, data: {
      approval: action === 'approve' ? OfferingApproval.APPROVED : OfferingApproval.REJECTED, approvalNote: action === 'approve' ? null : note?.trim() || null,
    } });
    await recordProviderServiceDecision(tx, v.offeringId, id, action, reviewerId, note);
  });
  return { ok: true };
}

export async function adminDeleteOfferingVideo(id: string): Promise<AdminResult> {
  const prisma = getPrisma();
  const v = await prisma.providerServiceVideo.findUnique({ where: { id } });
  if (!v) return adminFail(404, 'NOT_FOUND', 'ভিডিও পাওয়া যায়নি।');
  await prisma.providerServiceVideo.delete({ where: { id } });
  await prisma.mediaAsset.updateMany({ where: { id: v.mediaAssetId, status: { not: 'PROCESSING' } }, data: { status: 'DELETED', deletedAt: new Date() } });
  return { ok: true };
}

/** Signed link to the original file so an admin can watch it before approving. */
export async function adminPreview(assetId: string): Promise<{ url: string; posterUrl: string | null } | null> {
  const svc = getMediaService();
  const url = await svc.originalUrlTrusted(assetId, 900);
  return url ? { url, posterUrl: await svc.posterUrlTrusted(assetId, 900) } : null;
}

/** Only the owner may preview a service video before approval. */
export async function ownerVideoPreview(userId: string, offeringId: string) {
  const o = await ownedOffering(userId, offeringId);
  if ('err' in o) return o.err;
  const video = await getPrisma().providerServiceVideo.findUnique({
    where: { offeringId: o.row.id }, select: { mediaAssetId: true },
  });
  if (!video) return fail(404, 'NOT_FOUND', 'ভিডিও পাওয়া যায়নি।');
  const preview = await adminPreview(video.mediaAssetId);
  return preview ? { ok: true, data: preview } as const : fail(409, 'NOT_READY', 'ভিডিও এখনও প্রস্তুত নয়।');
}

// ───────────── customer playback (token in the URL, no Authorization header) ─────────────

const TOKEN_TTL_SEC = 4 * 3600;

function secret(): string {
  return process.env['MEDIA_PLAYBACK_SECRET']?.trim() || process.env['MOBILE_JWT_SECRET']?.trim() || process.env['AUTH_SECRET']?.trim() || process.env['JWT_SECRET']?.trim() || 'dev-only-playback-secret';
}
const sign = (payload: string): string => createHmac('sha256', secret()).update(`svc-video:${payload}`).digest('base64url');
const safeEq = (a: string, b: string): boolean => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

export function verifyPlaybackToken(token: string | null, assetId: string): boolean {
  if (!token) return false;
  const c = decodePlaybackToken(token, sign, Math.floor(Date.now() / 1000), safeEq);
  return !!c && c.a === assetId;
}

/** Customers may watch a video only while it is approved and its service is public (or it is a catalog default). */
export async function isPubliclyPlayable(assetId: string): Promise<boolean> {
  const prisma = getPrisma();
  const own = await prisma.providerServiceVideo.findFirst({
    where: {
      mediaAssetId: assetId,
      approval: OfferingApproval.APPROVED,
      mediaAsset: { status: 'READY', deletedAt: null },
      offering: { isActive: true, adminHidden: false, approval: OfferingApproval.APPROVED },
    },
    select: { id: true },
  });
  if (own) return true;
  const def = await prisma.serviceCatalogMedia.findFirst({
    where: { mediaAssetId: assetId, kind: MediaKind.VIDEO, mediaAsset: { status: 'READY', deletedAt: null }, catalog: { archivedAt: null } },
    select: { id: true },
  });
  return !!def;
}

export async function issuePlaybackUrls(assetId: string, apiBaseUrl: string): Promise<{ url: string; posterUrl: string | null; expiresAt: string } | null> {
  if (!(await isPubliclyPlayable(assetId))) return null;
  const exp = Math.floor(Date.now() / 1000) + TOKEN_TTL_SEC;
  const pt = encodePlaybackToken({ a: assetId, exp }, sign);
  const base = apiBaseUrl.replace(/\/+$/, '');
  return {
    url: `${base}/api/mobile/service-videos/${assetId}/hls/master.m3u8?pt=${encodeURIComponent(pt)}`,
    posterUrl: `${base}/api/mobile/service-videos/${assetId}/poster?pt=${encodeURIComponent(pt)}`,
    expiresAt: new Date(exp * 1000).toISOString(),
  };
}

export async function playbackMasterFor(assetId: string, pt: string, apiBaseUrl: string): Promise<string | null> {
  if (!verifyPlaybackToken(pt, assetId) || !(await isPubliclyPlayable(assetId))) return null;
  const base = apiBaseUrl.replace(/\/+$/, '');
  return getMediaService().playbackMasterTrusted(assetId, (ref) => `${base}/api/mobile/service-videos/${assetId}/hls/${ref}?pt=${encodeURIComponent(pt)}`);
}

export async function playbackChildFor(assetId: string, rungRef: string, pt: string): Promise<string | null> {
  if (!verifyPlaybackToken(pt, assetId) || !(await isPubliclyPlayable(assetId))) return null;
  return getMediaService().playbackChildTrusted(assetId, rungRef);
}

export async function posterRedirectFor(assetId: string, pt: string): Promise<string | null> {
  if (!verifyPlaybackToken(pt, assetId) || !(await isPubliclyPlayable(assetId))) return null;
  return getMediaService().posterUrlTrusted(assetId, 3600);
}
