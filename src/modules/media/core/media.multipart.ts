import { MediaError } from './media.errors.js';

export const S3_MIN_PART_BYTES = 5 * 1024 * 1024;
export const S3_MAX_PARTS = 10_000;
const MIB = 1024 * 1024;

export interface MultipartPlan {
  partSizeBytes: number;
  partCount: number;
  totalBytes: number;
}

/** Part size grows if needed to stay within S3's 10 000-part limit; always whole MiB. */
export function planMultipart(totalBytes: number, preferredPartBytes: number): MultipartPlan {
  if (!Number.isFinite(totalBytes) || totalBytes <= 0) {
    throw new MediaError('MEDIA_EMPTY', 'File is empty');
  }
  const floor = Math.max(S3_MIN_PART_BYTES, preferredPartBytes);
  const needed = Math.ceil(totalBytes / S3_MAX_PARTS);
  const partSizeBytes = Math.ceil(Math.max(floor, needed) / MIB) * MIB;
  return { partSizeBytes, partCount: Math.max(1, Math.ceil(totalBytes / partSizeBytes)), totalBytes };
}

/** Byte length the client must send for 1-based part `n`. */
export function expectedPartSize(plan: MultipartPlan, partNumber: number): number {
  if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > plan.partCount) {
    throw new MediaError('MEDIA_INVALID_PARTS', 'Part number out of range');
  }
  if (partNumber < plan.partCount) return plan.partSizeBytes;
  return plan.totalBytes - plan.partSizeBytes * (plan.partCount - 1);
}

export interface CompletedPart {
  partNumber: number;
  etag: string;
  sizeBytes?: number | undefined;
}

/**
 * Validates the part list the client reports against the plan (and, when known, what storage
 * actually holds). Returns parts sorted by number with normalised ETags.
 */
export function validateCompletedParts(plan: MultipartPlan, parts: readonly CompletedPart[]): CompletedPart[] {
  if (parts.length !== plan.partCount) {
    throw new MediaError('MEDIA_INVALID_PARTS', 'Part count does not match the upload plan', {
      expected: plan.partCount,
      received: parts.length,
    });
  }
  const sorted = [...parts].sort((a, b) => a.partNumber - b.partNumber);
  let total = 0;
  sorted.forEach((p, i) => {
    if (p.partNumber !== i + 1) {
      throw new MediaError('MEDIA_INVALID_PARTS', 'Parts must be numbered 1..n without gaps or repeats');
    }
    if (!p.etag || p.etag.length > 128) {
      throw new MediaError('MEDIA_INVALID_PARTS', `Part ${p.partNumber} is missing its ETag`);
    }
    if (p.sizeBytes !== undefined) {
      if (p.sizeBytes !== expectedPartSize(plan, p.partNumber)) {
        throw new MediaError('MEDIA_INVALID_PARTS', `Part ${p.partNumber} has an unexpected size`);
      }
      total += p.sizeBytes;
    }
  });
  if (sorted.every((p) => p.sizeBytes !== undefined) && total !== plan.totalBytes) {
    throw new MediaError('MEDIA_INVALID_PARTS', 'Part sizes do not add up to the declared file size');
  }
  return sorted.map((p) => ({ ...p, etag: p.etag.replace(/^"|"$/g, '') }));
}
