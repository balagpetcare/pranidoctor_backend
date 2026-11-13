import { MediaError } from './media.errors.js';

const ID_RE = /^[A-Za-z0-9_-]{8,64}$/;
const KEY_RE = /^[A-Za-z0-9._\-/]+$/;
const EXT_RE = /^[a-z0-9]{1,8}$/;

export function assertMediaId(id: string): string {
  if (!ID_RE.test(id)) throw new MediaError('MEDIA_UNSAFE_KEY', 'Invalid media id');
  return id;
}

/** Reject anything that could escape the asset prefix or confuse a path-style S3 endpoint. */
export function assertSafeObjectKey(key: string): string {
  if (
    !key ||
    key.length > 512 ||
    key.startsWith('/') ||
    key.includes('//') ||
    key.includes('\\') ||
    key.includes('\0') ||
    !KEY_RE.test(key) ||
    key.split('/').some((seg) => seg === '..' || seg === '.' || seg === '')
  ) {
    throw new MediaError('MEDIA_UNSAFE_KEY', 'Unsafe object key');
  }
  return key;
}

export function assetPrefix(mediaId: string): string {
  return `media/${assertMediaId(mediaId)}/`;
}

/** Extension always comes from the VERIFIED content type, never from the user's filename. */
export function originalKey(mediaId: string, ext: string): string {
  if (!EXT_RE.test(ext)) throw new MediaError('MEDIA_UNSAFE_KEY', 'Invalid extension');
  return assertSafeObjectKey(`${assetPrefix(mediaId)}original/source.${ext}`);
}

export function derivedKey(mediaId: string, relativePath: string): string {
  return assertSafeObjectKey(`${assetPrefix(mediaId)}${relativePath}`);
}

export const hlsMasterKey = (mediaId: string): string => derivedKey(mediaId, 'hls/master.m3u8');
export const hlsVariantPlaylistKey = (mediaId: string, rung: number): string =>
  derivedKey(mediaId, `hls/${rung}p/index.m3u8`);
export const hlsSegmentKey = (mediaId: string, rung: number, file: string): string =>
  derivedKey(mediaId, `hls/${rung}p/${file}`);
export const posterKey = (mediaId: string): string => derivedKey(mediaId, 'thumb/poster.jpg');
export const imageThumbKey = (mediaId: string, width: number): string =>
  derivedKey(mediaId, `thumb/w${Math.trunc(width)}.webp`);
export const imageWebpKey = (mediaId: string): string => derivedKey(mediaId, 'optimized/image.webp');
export const audioPlaybackKey = (mediaId: string): string => derivedKey(mediaId, 'playback/audio.m4a');

/** Display-only name: strips paths/control chars; never used to build storage keys. */
export function sanitizeDisplayName(name: string, fallback = 'file'): string {
  const base = name.split(/[\\/]/).pop() ?? '';
  // eslint-disable-next-line no-control-regex
  const cleaned = base.replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '').replace(/\s+/g, ' ').trim();
  const trimmed = cleaned.replace(/^\.+/, '').slice(0, 120);
  return trimmed || fallback;
}
