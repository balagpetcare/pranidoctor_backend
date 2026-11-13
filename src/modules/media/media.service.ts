import { MediaError } from './core/media.errors.js';
import { derivedKey, hlsMasterKey, hlsSegmentKey, hlsVariantPlaylistKey } from './core/media.keys.js';
import type { MediaPolicy } from './core/media.policy.js';
import { computePlaybackTtlSeconds, assertWellFormedPlaylist, rewritePlaylist } from './hls/hls.playlist.js';
import type { AssetView, MediaReadStore } from './media.read.store.js';
import type { MultipartCapableStorage } from './storage/interfaces/multipart-storage.interface.js';
import { MediaUploadService } from './upload/media-upload.service.js';
import type { CompletedAsset, InitUploadInput, MediaUploadStore } from './upload/media-upload.service.js';

export interface Actor {
  userId: string;
  isAdmin: boolean;
}

export interface MediaServiceOptions {
  /** Public API base used for child playlist URLs (no trailing slash). */
  apiBaseUrl: string;
  downloadTtlSeconds: number;
  /** Max assets listed per request. */
  listLimit: number;
}

const CHILD_PLAYLIST_RE = /^\d{3,4}p\/index\.m3u8$/;
const SEGMENT_FILE_RE = /^seg_\d{5}\.ts$/;

async function streamToString(stream: NodeJS.ReadableStream): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const c of stream) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c as string));
  return Buffer.concat(chunks).toString('utf8');
}

export class MediaService {
  readonly name = 'MediaService';
  readonly uploads: MediaUploadService;

  constructor(
    uploadStore: MediaUploadStore,
    private readonly reads: MediaReadStore,
    private readonly storage: MultipartCapableStorage,
    policy: MediaPolicy,
    private readonly opts: MediaServiceOptions,
    private readonly onCompleted?: (asset: CompletedAsset, ownerUserId: string) => Promise<void>,
  ) {
    this.uploads = new MediaUploadService(uploadStore, storage, policy);
  }

  /** Admins may act on any asset; everyone else only on their own. Missing and foreign both 404. */
  private canSee(asset: AssetView | null, actor: Actor): AssetView {
    if (!asset || asset.deletedAt || (!actor.isAdmin && asset.ownerUserId !== actor.userId)) {
      throw new MediaError('MEDIA_NOT_FOUND', 'Media not found');
    }
    return asset;
  }

  async init(input: InitUploadInput) {
    const res = await this.uploads.init(input);
    await this.reads.recordAudit({ actorUserId: input.ownerUserId, action: 'UPLOAD_INIT', detail: { uploadId: res.uploadId, mode: res.mode } });
    return res;
  }

  async complete(uploadId: string, actor: Actor, parts?: Parameters<MediaUploadService['complete']>[2]) {
    const done = await this.uploads.complete(uploadId, actor.userId, parts);
    await this.reads.recordAudit({ assetId: done.mediaId, actorUserId: actor.userId, action: 'UPLOAD_COMPLETE', detail: { kind: done.kind, sizeBytes: done.sizeBytes } });
    if (this.onCompleted) await this.onCompleted(done, actor.userId);
    return done;
  }

  get(assetId: string, actor: Actor) {
    return this.reads.getAsset(assetId).then((a) => this.canSee(a, actor));
  }

  async list(actor: Actor) {
    const rows = await this.reads.listOwnAssets(actor.userId, this.opts.listLimit);
    return rows;
  }

  async downloadUrl(assetId: string, actor: Actor) {
    const asset = this.canSee(await this.reads.getAsset(assetId), actor);
    const url = await this.storage.getSignedGetUrl({ key: asset.originalKey, expiresIn: this.opts.downloadTtlSeconds, method: 'GET' });
    await this.reads.recordAudit({ assetId, actorUserId: actor.userId, action: 'DOWNLOAD_URL' });
    return { url, expiresInSeconds: this.opts.downloadTtlSeconds };
  }

  /** Master playlist with every reference rewritten: child playlists via the API, segments via short-lived signed URLs. */
  async playbackMaster(assetId: string, actor: Actor) {
    const asset = this.canSee(await this.reads.getAsset(assetId), actor);
    if (asset.kind !== 'VIDEO' || asset.status !== 'READY' || !asset.hlsMasterKey) {
      throw new MediaError('MEDIA_STATE_CONFLICT', 'Video is not ready for playback');
    }
    const ttl = computePlaybackTtlSeconds((asset.durationMs ?? 0) / 1000);
    const text = await streamToString(await this.storage.getObjectStream(asset.hlsMasterKey));
    assertWellFormedPlaylist(text, 'master');
    const body = this.rewriteMaster(asset, text);
    await this.reads.recordAudit({ assetId, actorUserId: actor.userId, action: 'PLAYBACK_MASTER', detail: { ttl } });
    return { body, ttlSeconds: ttl };
  }

  /** A child (per-rung) playlist, requested through the API so each request is authorised. */
  async playbackChild(assetId: string, actor: Actor, ref: string) {
    const asset = this.canSee(await this.reads.getAsset(assetId), actor);
    if (asset.kind !== 'VIDEO' || asset.status !== 'READY') {
      throw new MediaError('MEDIA_STATE_CONFLICT', 'Video is not ready for playback');
    }
    if (!CHILD_PLAYLIST_RE.test(ref)) throw new MediaError('MEDIA_NOT_FOUND', 'Playlist not found');
    const rung = Number.parseInt(ref, 10);
    const text = await streamToString(await this.storage.getObjectStream(hlsVariantPlaylistKey(asset.id, rung)));
    assertWellFormedPlaylist(text, 'media');
    const ttl = computePlaybackTtlSeconds((asset.durationMs ?? 0) / 1000);
    return { body: await this.rewriteWithSignedSegments(asset, text, ttl, rung), ttlSeconds: ttl };
  }

  /** Pass 1 signs every segment the playlist references; pass 2 rewrites synchronously. */
  private async rewriteWithSignedSegments(asset: AssetView, text: string, ttl: number, rung: number): Promise<string> {
    const segRefs = new Set<string>();
    for (const line of text.split(/\r?\n/)) {
      const t = line.trim();
      if (t && !t.startsWith('#')) segRefs.add(t);
    }
    const signed = new Map<string, string>();
    for (const ref of segRefs) {
      if (!SEGMENT_FILE_RE.test(ref)) throw new MediaError('MEDIA_UNSAFE_KEY', 'Unexpected segment reference');
      signed.set(ref, await this.storage.getSignedGetUrl({ key: hlsSegmentKey(asset.id, rung, ref), expiresIn: ttl, method: 'GET' }));
    }
    return rewritePlaylist(text, ({ ref, isPlaylist }) => {
      if (isPlaylist) throw new MediaError('MEDIA_UNSAFE_KEY', 'Nested playlists are not supported');
      const url = signed.get(ref);
      if (!url) throw new MediaError('MEDIA_UNSAFE_KEY', 'Unsigned segment reference');
      return url;
    });
  }

  /** Master references only point at per-rung playlists, which are routed back through the API. */
  private rewriteMaster(asset: AssetView, text: string): string {
    return rewritePlaylist(text, ({ ref, isPlaylist }) => {
      if (!isPlaylist || !CHILD_PLAYLIST_RE.test(`${ref}`)) {
        throw new MediaError('MEDIA_UNSAFE_KEY', 'Unexpected reference in master playlist');
      }
      return `${this.opts.apiBaseUrl}/api/media/assets/${asset.id}/hls/${ref}`;
    });
  }

  // ── Trusted playback: the caller has already authorised access (e.g. a signed playback token). ──

  private async readyVideo(assetId: string): Promise<AssetView> {
    const asset = await this.reads.getAsset(assetId);
    if (!asset || asset.deletedAt) throw new MediaError('MEDIA_NOT_FOUND', 'Media not found');
    if (asset.kind !== 'VIDEO' || asset.status !== 'READY' || !asset.hlsMasterKey) {
      throw new MediaError('MEDIA_STATE_CONFLICT', 'Video is not ready for playback');
    }
    return asset;
  }

  async assetInfo(assetId: string): Promise<AssetView | null> {
    const a = await this.reads.getAsset(assetId);
    return a && !a.deletedAt ? a : null;
  }

  /** Master playlist whose child-playlist URLs are produced by `childUrl` (e.g. carrying a playback token). */
  async playbackMasterTrusted(assetId: string, childUrl: (ref: string) => string): Promise<string> {
    const asset = await this.readyVideo(assetId);
    const text = await streamToString(await this.storage.getObjectStream(asset.hlsMasterKey!));
    assertWellFormedPlaylist(text, 'master');
    return rewritePlaylist(text, ({ ref, isPlaylist }) => {
      if (!isPlaylist || !CHILD_PLAYLIST_RE.test(`${ref}`)) {
        throw new MediaError('MEDIA_UNSAFE_KEY', 'Unexpected reference in master playlist');
      }
      return childUrl(`${ref}`);
    });
  }

  async playbackChildTrusted(assetId: string, ref: string): Promise<string> {
    const asset = await this.readyVideo(assetId);
    if (!CHILD_PLAYLIST_RE.test(ref)) throw new MediaError('MEDIA_NOT_FOUND', 'Playlist not found');
    const rung = Number.parseInt(ref, 10);
    const text = await streamToString(await this.storage.getObjectStream(hlsVariantPlaylistKey(asset.id, rung)));
    assertWellFormedPlaylist(text, 'media');
    const ttl = computePlaybackTtlSeconds((asset.durationMs ?? 0) / 1000);
    return this.rewriteWithSignedSegments(asset, text, ttl, rung);
  }

  async posterUrlTrusted(assetId: string, ttlSeconds = 3600): Promise<string | null> {
    const a = await this.assetInfo(assetId);
    if (!a?.posterKey) return null;
    return this.storage.getSignedGetUrl({ key: a.posterKey, expiresIn: ttlSeconds, method: 'GET' });
  }

  async originalUrlTrusted(assetId: string, ttlSeconds = 900): Promise<string | null> {
    const a = await this.assetInfo(assetId);
    if (!a) return null;
    return this.storage.getSignedGetUrl({ key: a.originalKey, expiresIn: ttlSeconds, method: 'GET' });
  }

  async deleteAsset(assetId: string, actor: Actor): Promise<void> {
    const asset = this.canSee(await this.reads.getAsset(assetId), actor);
    if (asset.status === 'PROCESSING') {
      throw new MediaError('MEDIA_STATE_CONFLICT', 'Asset is being processed; delete after processing finishes');
    }
    await this.reads.markDeleted(asset.id);
    await this.reads.recordAudit({ assetId, actorUserId: actor.userId, action: 'DELETE' });
  }

  /** Permanently removes storage objects for assets soft-deleted before the cutoff. Called by the cleanup job. */
  async purgeDeleted(olderThan: Date, limit = 50): Promise<number> {
    const ids = await this.reads.listDeletedAssetIds(olderThan, limit);
    let purged = 0;
    for (const id of ids) {
      const keys = await this.storage.listKeys(`media/${id}/`);
      if (keys.length) await this.storage.deleteObjects(keys);
      await this.reads.markPurged(id);
      purged += 1;
    }
    return purged;
  }

  /** Storage prefix for an asset (used by tests and admin tooling). */
  assetPrefix(assetId: string): string {
    return derivedKey(assetId, '');
  }

  masterKey(assetId: string): string {
    return hlsMasterKey(assetId);
  }
}
