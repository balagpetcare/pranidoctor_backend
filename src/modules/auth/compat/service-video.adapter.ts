import { z } from 'zod';

import { jsonError, jsonOk } from '../../../legacy/web/lib/api-response.js';
import { publicMobileAssetBaseUrl } from '../../../legacy/web/lib/mobile-api/public-base-url.js';
import { MediaError, mediaErrorStatus } from '../../media/core/media.errors.js';
import { requirePartnerUser } from '../../partner-auth/partner-guard.js';
import {
  attachOfferingVideo,
  ownerVideoPreview,
  deleteOfferingVideo,
  issuePlaybackUrls,
  playbackChildFor,
  playbackMasterFor,
  posterRedirectFor,
} from '../../partner-auth/service-video.service.js';

type AssetCtx = { params: Promise<{ assetId: string }> };
type RungCtx = { params: Promise<{ assetId: string; rung: string }> };
type IdCtx = { params: Promise<{ id: string }> };

const PLAYLIST_HEADERS = {
  'Content-Type': 'application/vnd.apple.mpegurl',
  'Cache-Control': 'private, no-store',
};

function ptOf(request: Request): string {
  return new URL(request.url).searchParams.get('pt') ?? '';
}

function notFound(): Response {
  return jsonError('NOT_FOUND', 'ভিডিও পাওয়া যায়নি।', 404);
}

function mediaFail(e: unknown): Response {
  if (e instanceof MediaError) return jsonError(e.code, e.message, mediaErrorStatus(e.code));
  throw e;
}

/** POST /api/mobile/partner/services/:id/video  { mediaAssetId } */
export async function handlePartnerVideoAttach(request: Request, ctx: IdCtx): Promise<Response> {
  const auth = await requirePartnerUser(request);
  if (!auth.ok) return auth.response;
  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return jsonError('INVALID_JSON', 'Invalid JSON', 400);
  }
  const p = z.object({ mediaAssetId: z.string().trim().min(8).max(64) }).strict().safeParse(json);
  if (!p.success) return jsonError('VALIDATION_ERROR', 'mediaAssetId প্রয়োজন', 422);
  const { id } = await ctx.params;
  const r = await attachOfferingVideo({ userId: auth.userId, offeringId: id, mediaAssetId: p.data.mediaAssetId });
  return r.ok ? jsonOk({ video: r.data }, { status: 201 }) : jsonError(r.code, r.message, r.httpStatus);
}

/** DELETE /api/mobile/partner/services/:id/video */
export async function handlePartnerVideoDelete(request: Request, ctx: IdCtx): Promise<Response> {
  const auth = await requirePartnerUser(request);
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;
  const r = await deleteOfferingVideo(auth.userId, id);
  return r.ok ? jsonOk({ done: true }) : jsonError(r.code, r.message, r.httpStatus);
}

export async function handleOwnerVideoPreview(request: Request, ctx: IdCtx): Promise<Response> {
  const auth = await requirePartnerUser(request);
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;
  const r = await ownerVideoPreview(auth.userId, id);
  return r.ok ? jsonOk(r.data) : jsonError(r.code, r.message, r.httpStatus);
}

/** GET /api/mobile/service-videos/:assetId/playback — bearer-authenticated; returns token-bearing URLs. */
export async function handlePlaybackIssue(request: Request, ctx: AssetCtx): Promise<Response> {
  const auth = await requirePartnerUser(request);
  if (!auth.ok) return auth.response;
  const { assetId } = await ctx.params;
  const out = await issuePlaybackUrls(assetId, publicMobileAssetBaseUrl(request));
  return out ? jsonOk(out) : notFound();
}

/** GET …/hls/master.m3u8?pt= — token-authenticated so players need no Authorization header. */
export async function handlePlaybackMaster(request: Request, ctx: AssetCtx): Promise<Response> {
  const { assetId } = await ctx.params;
  try {
    const text = await playbackMasterFor(assetId, ptOf(request), publicMobileAssetBaseUrl(request));
    return text ? new Response(text, { headers: PLAYLIST_HEADERS }) : notFound();
  } catch (e) {
    return mediaFail(e);
  }
}

/** GET …/hls/:rung/index.m3u8?pt= */
export async function handlePlaybackChild(request: Request, ctx: RungCtx): Promise<Response> {
  const { assetId, rung } = await ctx.params;
  try {
    const text = await playbackChildFor(assetId, `${rung}/index.m3u8`, ptOf(request));
    return text ? new Response(text, { headers: PLAYLIST_HEADERS }) : notFound();
  } catch (e) {
    return mediaFail(e);
  }
}

/** GET …/poster?pt= → 302 to a short-lived signed image URL. */
export async function handlePlaybackPoster(request: Request, ctx: AssetCtx): Promise<Response> {
  const { assetId } = await ctx.params;
  try {
    const url = await posterRedirectFor(assetId, ptOf(request));
    return url ? Response.redirect(url, 302) : notFound();
  } catch (e) {
    return mediaFail(e);
  }
}
