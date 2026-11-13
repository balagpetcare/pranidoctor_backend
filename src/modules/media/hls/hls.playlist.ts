import { MediaError } from '../core/media.errors.js';

/**
 * Playlist delivery helpers. The backend never hands out raw storage playlists: it parses the stored
 * playlist, validates every reference, and substitutes URLs produced by an injected resolver
 * (authenticated API URL for child playlists, short-lived signed URL for segments).
 */
export interface PlaylistTtlOptions {
  minSeconds?: number;
  maxSeconds?: number;
  factor?: number;
  marginSeconds?: number;
}

/**
 * VOD players fetch a media playlist once, so segment URLs must outlive the whole viewing session
 * (including pauses and seeks). TTL scales with duration, bounded below and above.
 */
export function computePlaybackTtlSeconds(durationSec: number, o: PlaylistTtlOptions = {}): number {
  const min = o.minSeconds ?? 15 * 60;
  const max = o.maxSeconds ?? 6 * 3600;
  const factor = o.factor ?? 1.5;
  const margin = o.marginSeconds ?? 300;
  const raw = Math.ceil((Number.isFinite(durationSec) ? durationSec : 0) * factor + margin);
  return Math.min(max, Math.max(min, raw));
}

const REF_RE = /^[A-Za-z0-9._\-/]+$/;

/** References inside a stored playlist must be plain relative paths that stay inside the HLS folder. */
export function assertSafePlaylistRef(ref: string): string {
  if (
    !ref ||
    ref.length > 256 ||
    ref.startsWith('/') ||
    ref.includes('\\') ||
    !REF_RE.test(ref) ||
    ref.split('/').some((s) => s === '..' || s === '.' || s === '')
  ) {
    throw new MediaError('MEDIA_UNSAFE_KEY', 'Playlist contains an unsafe reference');
  }
  return ref;
}

export interface RewriteContext {
  ref: string;
  isPlaylist: boolean;
}

/** Rewrites bare URI lines and URI="..." attributes. Comments/tags are otherwise preserved. */
export function rewritePlaylist(text: string, resolve: (ctx: RewriteContext) => string): string {
  const out = text.split(/\r?\n/).map((line) => {
    if (line === '') return line;
    if (line.startsWith('#')) {
      return line.replace(/URI="([^"]*)"/g, (_m, uri: string) => {
        const ref = assertSafePlaylistRef(uri);
        return `URI="${resolve({ ref, isPlaylist: ref.endsWith('.m3u8') })}"`;
      });
    }
    const ref = assertSafePlaylistRef(line.trim());
    return resolve({ ref, isPlaylist: ref.endsWith('.m3u8') });
  });
  return out.join('\n');
}

/** Sanity-checks a stored playlist before serving (guards against truncated/corrupt processing). */
export function assertWellFormedPlaylist(text: string, kind: 'master' | 'media'): void {
  if (!text.startsWith('#EXTM3U')) throw new MediaError('MEDIA_INTEGRITY_FAILED', 'Playlist is malformed');
  if (kind === 'master' && !text.includes('#EXT-X-STREAM-INF')) {
    throw new MediaError('MEDIA_INTEGRITY_FAILED', 'Master playlist has no variants');
  }
  if (kind === 'media' && !(text.includes('#EXTINF') && text.includes('#EXT-X-ENDLIST'))) {
    throw new MediaError('MEDIA_INTEGRITY_FAILED', 'Media playlist is incomplete');
  }
}
