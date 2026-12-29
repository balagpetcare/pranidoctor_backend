/** Pure rules for service galleries, admin-reviewed edits and customer ratings (no database access). */

export const MAX_SERVICE_IMAGES = 6;
export const MAX_INCLUDES = 10;
export const MAX_INCLUDE_LENGTH = 80;
/** Customers can rate a completed booking for this many days. */
export const REVIEW_WINDOW_DAYS = 30;

export const REVIEW_TAGS = ['on_time', 'good_behavior', 'effective_treatment', 'fair_price', 'clear_advice'] as const;
export type ReviewTag = (typeof REVIEW_TAGS)[number];

export const REVIEW_TAG_LABELS_BN: Record<ReviewTag, string> = {
  on_time: 'সময়মতো এসেছেন',
  good_behavior: 'ভালো ব্যবহার',
  effective_treatment: 'চিকিৎসা কার্যকর',
  fair_price: 'ন্যায্য দাম',
  clear_advice: 'পরিষ্কার পরামর্শ',
};

export type EditableText = { title: string; description: string | null; includes: string[]; priceBdt?: number; instantPriceBdt?: number; durationMinutes?: number | null; isActive?: boolean };
export type TextPatch = {
  title?: string | undefined;
  description?: string | null | undefined;
  includes?: string[] | undefined;
};

export function normalizeIncludes(raw: string[] | undefined): { ok: true; value: string[] } | { ok: false; message: string } {
  if (!raw) return { ok: true, value: [] };
  const value = raw.map((s) => s.trim()).filter(Boolean);
  if (value.length > MAX_INCLUDES) return { ok: false, message: `সর্বোচ্চ ${MAX_INCLUDES}টি পয়েন্ট দেওয়া যাবে।` };
  if (value.some((s) => s.length > MAX_INCLUDE_LENGTH)) {
    return { ok: false, message: `প্রতিটি পয়েন্ট ${MAX_INCLUDE_LENGTH} অক্ষরের মধ্যে রাখুন।` };
  }
  return { ok: true, value: [...new Set(value)] };
}

/**
 * Wording changes (title / description / includes) go to the admin first. Returns the new pending
 * snapshot (live text merged with the patch), or null when nothing actually differs from the live copy.
 */
export function buildPendingEdit(live: EditableText, patch: TextPatch): EditableText | null {
  const next: EditableText = {
    title: patch.title ?? live.title,
    description: patch.description === undefined ? live.description : patch.description,
    includes: patch.includes ?? live.includes,
  };
  const same =
    next.title === live.title &&
    (next.description ?? null) === (live.description ?? null) &&
    next.includes.length === live.includes.length &&
    next.includes.every((v, i) => v === live.includes[i]);
  return same ? null : next;
}

export function validateReviewInput(input: {
  rating: number;
  tags?: string[] | undefined;
  comment?: string | undefined;
}): { ok: true; rating: number; tags: ReviewTag[]; comment: string | null } | { ok: false; message: string } {
  if (!Number.isInteger(input.rating) || input.rating < 1 || input.rating > 5) {
    return { ok: false, message: 'রেটিং ১ থেকে ৫ এর মধ্যে হতে হবে।' };
  }
  const tags = [...new Set(input.tags ?? [])];
  if (tags.some((t) => !(REVIEW_TAGS as readonly string[]).includes(t))) {
    return { ok: false, message: 'ট্যাগ সঠিক নয়।' };
  }
  const comment = input.comment?.trim() || null;
  if (comment && comment.length > 1000) return { ok: false, message: 'মন্তব্য ১০০০ অক্ষরের মধ্যে রাখুন।' };
  return { ok: true, rating: input.rating, tags: tags as ReviewTag[], comment };
}

export type RateableRequest = {
  customerId: string;
  status: string;
  offeringId: string | null;
  completedAt: Date | null;
  hasReview: boolean;
};

export function checkCanRate(
  req: RateableRequest,
  customerId: string,
  now: Date = new Date(),
): { ok: true } | { ok: false; code: string; message: string } {
  if (req.customerId !== customerId) return { ok: false, code: 'NOT_FOUND', message: 'অনুরোধ পাওয়া যায়নি।' };
  if (!req.offeringId) return { ok: false, code: 'NO_SERVICE', message: 'এই বুকিংয়ে নির্দিষ্ট সেবা নেই।' };
  if (req.status !== 'COMPLETED') return { ok: false, code: 'NOT_COMPLETED', message: 'সেবা সম্পন্ন হলে রেটিং দিতে পারবেন।' };
  if (req.hasReview) return { ok: false, code: 'ALREADY_REVIEWED', message: 'আপনি আগেই রেটিং দিয়েছেন।' };
  if (req.completedAt) {
    const days = (now.getTime() - req.completedAt.getTime()) / 86_400_000;
    if (days > REVIEW_WINDOW_DAYS) {
      return { ok: false, code: 'WINDOW_CLOSED', message: `রেটিং দেওয়ার সময় (${REVIEW_WINDOW_DAYS} দিন) শেষ।` };
    }
  }
  return { ok: true };
}

/** Average to two decimals; 0 when there are no reviews. */
export function averageRating(sum: number, count: number): number {
  return count <= 0 ? 0 : Math.round((sum / count) * 100) / 100;
}

/** Cover rule: exactly one cover among approved/pending images; first image becomes cover automatically. */
export function nextSortOrder(existing: { sortOrder: number }[]): number {
  return existing.reduce((m, i) => Math.max(m, i.sortOrder), -1) + 1;
}

export const imageUrl = (fileId: string): string => `/api/mobile/uploads/${fileId}`;

export type ImageView = {
  id: string;
  url: string;
  isCover: boolean;
  approval: 'PENDING' | 'APPROVED' | 'REJECTED';
  approvalNote: string | null;
};
