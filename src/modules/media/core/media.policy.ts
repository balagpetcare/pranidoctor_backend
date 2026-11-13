import { MediaError } from './media.errors.js';
import { detectDangerous, sniffMedia } from './media.sniff.js';

export type MediaKind = 'IMAGE' | 'VIDEO' | 'AUDIO' | 'DOCUMENT';

export interface MediaPolicy {
  /** Max bytes per kind. */
  limits: Record<MediaKind, number>;
  /** Allowed verified MIME types (union across kinds). */
  allowed: ReadonlySet<string>;
  /** Files at or above this size must use multipart. */
  multipartThresholdBytes: number;
  /** Preferred multipart part size. */
  partSizeBytes: number;
  /** Lifetime of presigned PUT / part URLs. */
  uploadUrlTtlSeconds: number;
  /** Abandoned upload sessions are aborted after this. */
  sessionTtlSeconds: number;
  /** Bytes read from the object head for signature checks. */
  sniffBytes: number;
}

const MB = 1024 * 1024;

export const DEFAULT_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
export const DEFAULT_VIDEO_TYPES = ['video/mp4', 'video/quicktime', 'video/webm'];
export const DEFAULT_AUDIO_TYPES = ['audio/mpeg', 'audio/mp4', 'audio/wav', 'audio/ogg', 'audio/aac'];
export const DEFAULT_DOCUMENT_TYPES = ['application/pdf'];
export const DEFAULT_OFFICE_TYPES = [
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/msword',
  'application/vnd.ms-excel',
  'application/vnd.ms-powerpoint',
];

const OLE_LEGACY: Record<string, string> = {
  'application/msword': 'doc',
  'application/vnd.ms-excel': 'xls',
  'application/vnd.ms-powerpoint': 'ppt',
};

const COMPAT_GROUPS: string[][] = [
  ['video/mp4', 'video/quicktime', 'video/x-m4v', 'video/3gpp', 'audio/mp4'],
  ['audio/mp4', 'audio/x-m4a', 'audio/m4a'],
  ['audio/mpeg', 'audio/mp3'],
  ['audio/wav', 'audio/x-wav', 'audio/wave'],
  ['audio/aac', 'audio/x-aac'],
  ['image/jpeg', 'image/jpg', 'image/pjpeg'],
];

const DANGEROUS_EXT = /\.(exe|bat|cmd|msi|dll|scr|pif|com|sh|ps1|js|mjs|jar|php|html?|svg|vbs|apk)(\.|$)/i;

function parseList(raw: string | undefined, fallback: string[]): string[] {
  const s = (raw ?? '').trim();
  if (!s) return fallback;
  return s
    .split(',')
    .map((x) => x.trim().toLowerCase())
    .filter(Boolean);
}

function parseMb(raw: string | undefined, fallbackMb: number): number {
  const n = raw ? Number.parseFloat(raw.trim()) : Number.NaN;
  return Math.round((Number.isFinite(n) && n > 0 ? n : fallbackMb) * MB);
}

function parseSeconds(raw: string | undefined, fallback: number): number {
  const n = raw ? Number.parseInt(raw.trim(), 10) : Number.NaN;
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export function loadMediaPolicy(env: NodeJS.ProcessEnv = process.env): MediaPolicy {
  const allowed = new Set<string>([
    ...parseList(env['UPLOAD_ALLOWED_IMAGE_TYPES'], DEFAULT_IMAGE_TYPES),
    ...parseList(env['UPLOAD_ALLOWED_VIDEO_TYPES'], DEFAULT_VIDEO_TYPES),
    ...parseList(env['UPLOAD_ALLOWED_AUDIO_TYPES'], DEFAULT_AUDIO_TYPES),
    ...parseList(env['UPLOAD_ALLOWED_DOCUMENT_TYPES'], DEFAULT_DOCUMENT_TYPES),
    ...parseList(env['UPLOAD_ALLOWED_OFFICE_TYPES'], DEFAULT_OFFICE_TYPES),
  ]);
  const partSize = Math.max(5 * MB, parseMb(env['UPLOAD_MULTIPART_PART_MB'], 16));
  return {
    limits: {
      IMAGE: parseMb(env['UPLOAD_MAX_IMAGE_MB'], 5),
      DOCUMENT: parseMb(env['UPLOAD_MAX_DOCUMENT_MB'], 10),
      AUDIO: parseMb(env['UPLOAD_MAX_AUDIO_MB'], 50),
      VIDEO: parseMb(env['UPLOAD_MAX_VIDEO_MB'], 500),
    },
    allowed,
    multipartThresholdBytes: Math.max(partSize, parseMb(env['UPLOAD_MULTIPART_THRESHOLD_MB'], 16)),
    partSizeBytes: partSize,
    uploadUrlTtlSeconds: parseSeconds(env['UPLOAD_URL_TTL_SECONDS'], 3600),
    sessionTtlSeconds: parseSeconds(env['UPLOAD_SESSION_TTL_SECONDS'], 24 * 3600),
    sniffBytes: 64 * 1024,
  };
}

/** Coarse kind from a verified MIME type. */
export function kindForMime(mime: string): MediaKind | null {
  const m = mime.toLowerCase();
  if (m.startsWith('image/')) return 'IMAGE';
  if (m.startsWith('video/')) return 'VIDEO';
  if (m.startsWith('audio/')) return 'AUDIO';
  if (m.startsWith('application/')) return 'DOCUMENT';
  return null;
}

function compatible(declared: string, sniffed: string): boolean {
  if (declared === sniffed) return true;
  return COMPAT_GROUPS.some((g) => g.includes(declared) && g.includes(sniffed));
}

export interface UploadCheckInput {
  declaredMime?: string | undefined;
  fileName: string;
  sizeBytes: number;
  /** First bytes of the actual content. */
  head: Buffer;
  /** Restrict a call site to specific kinds (e.g. profile photo = IMAGE only). */
  allowedKinds?: readonly MediaKind[] | undefined;
}

export interface VerifiedUpload {
  kind: MediaKind;
  mime: string;
  ext: string;
  sizeBytes: number;
}

export function validateUpload(policy: MediaPolicy, input: UploadCheckInput): VerifiedUpload {
  if (!Number.isFinite(input.sizeBytes) || input.sizeBytes <= 0) {
    throw new MediaError('MEDIA_EMPTY', 'File is empty');
  }
  if (DANGEROUS_EXT.test(input.fileName.toLowerCase())) {
    throw new MediaError('MEDIA_DANGEROUS_CONTENT', 'File type is blocked');
  }
  const danger = detectDangerous(input.head);
  if (danger) throw new MediaError('MEDIA_DANGEROUS_CONTENT', `Blocked ${danger} content`);

  const sniffed = sniffMedia(input.head);
  if (!sniffed) throw new MediaError('MEDIA_UNRECOGNIZED', 'Could not verify file type');

  const declared = (input.declaredMime ?? '').trim().toLowerCase();
  let mime = sniffed.mime;
  let ext = sniffed.ext;

  if (sniffed.mime === 'application/x-ole-storage') {
    const legacyExt = OLE_LEGACY[declared];
    if (!legacyExt) throw new MediaError('MEDIA_TYPE_NOT_ALLOWED', 'Unsupported legacy document');
    mime = declared;
    ext = legacyExt;
  } else if (declared && declared !== 'application/octet-stream' && !compatible(declared, mime)) {
    throw new MediaError('MEDIA_TYPE_MISMATCH', 'File content does not match its declared type', {
      declared,
      detected: mime,
    });
  }

  if (!policy.allowed.has(mime)) {
    throw new MediaError('MEDIA_TYPE_NOT_ALLOWED', `File type not allowed: ${mime}`);
  }
  const kind = kindForMime(mime);
  if (!kind) throw new MediaError('MEDIA_TYPE_NOT_ALLOWED', `File type not allowed: ${mime}`);
  if (input.allowedKinds && !input.allowedKinds.includes(kind)) {
    throw new MediaError('MEDIA_TYPE_NOT_ALLOWED', `${kind} files are not accepted here`);
  }
  if (input.sizeBytes > policy.limits[kind]) {
    throw new MediaError('MEDIA_TOO_LARGE', `${kind} exceeds the size limit`, {
      limitBytes: policy.limits[kind],
    });
  }
  return { kind, mime, ext, sizeBytes: input.sizeBytes };
}

export function needsMultipart(policy: MediaPolicy, sizeBytes: number): boolean {
  return sizeBytes >= policy.multipartThresholdBytes;
}
