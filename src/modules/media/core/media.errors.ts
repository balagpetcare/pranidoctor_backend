export type MediaErrorCode =
  | 'MEDIA_TYPE_NOT_ALLOWED'
  | 'MEDIA_TYPE_MISMATCH'
  | 'MEDIA_DANGEROUS_CONTENT'
  | 'MEDIA_TOO_LARGE'
  | 'MEDIA_EMPTY'
  | 'MEDIA_UNRECOGNIZED'
  | 'MEDIA_UNSAFE_KEY'
  | 'MEDIA_INVALID_PARTS'
  | 'MEDIA_INTEGRITY_FAILED'
  | 'MEDIA_NOT_FOUND'
  | 'MEDIA_FORBIDDEN'
  | 'MEDIA_STATE_CONFLICT'
  | 'MEDIA_STORAGE_UNAVAILABLE'
  | 'MEDIA_STORAGE_UNSUPPORTED';

/** Domain error: carries a stable code the HTTP layer maps to a status. */
export class MediaError extends Error {
  constructor(
    readonly code: MediaErrorCode,
    message: string,
    readonly details?: Record<string, unknown>
  ) {
    super(message);
    this.name = 'MediaError';
  }
}

const STATUS: Record<MediaErrorCode, number> = {
  MEDIA_TYPE_NOT_ALLOWED: 415,
  MEDIA_TYPE_MISMATCH: 415,
  MEDIA_DANGEROUS_CONTENT: 415,
  MEDIA_TOO_LARGE: 413,
  MEDIA_EMPTY: 422,
  MEDIA_UNRECOGNIZED: 415,
  MEDIA_UNSAFE_KEY: 400,
  MEDIA_INVALID_PARTS: 422,
  MEDIA_INTEGRITY_FAILED: 422,
  MEDIA_NOT_FOUND: 404,
  MEDIA_FORBIDDEN: 403,
  MEDIA_STATE_CONFLICT: 409,
  MEDIA_STORAGE_UNAVAILABLE: 503,
  MEDIA_STORAGE_UNSUPPORTED: 501,
};

export function mediaErrorStatus(code: MediaErrorCode): number {
  return STATUS[code];
}
