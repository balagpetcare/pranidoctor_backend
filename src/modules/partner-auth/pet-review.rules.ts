import { transitionFor, type ReviewAction, type ReviewProviderStatus } from './partner-review.rules.js';
import { normalizePetSpecies, type PetSpecies } from './service-modes.rules.js';

export type PetEvidence = {
  practiceName: string | null;
  practiceType: string | null;
  practiceAddress: string | null;
  practiceLicenseNo: string | null;
  yearsPracticing: number | null;
  monthlyCases: number | null;
  experienceSummary?: string | null;
  evidenceDocumentIds?: string[];
  /** Documents the doctor explicitly confirmed for this application. */
  confirmedReusableDocumentIds?: string[];
};
export type PetReview = PetEvidence & {
  status: ReviewProviderStatus;
  reviewNote: string | null;
  reviewedAt: string | null;
  submittedAt: string;
  legacy: boolean;
  history: { action: ReviewAction; at: string; reviewerId: string | null; note: string | null; evidenceReviewed?: boolean }[];
};
export type PetReviews = Partial<Record<PetSpecies, PetReview>>;
const statuses: readonly string[] = ['PENDING_VERIFICATION', 'ACTIVE', 'SUSPENDED', 'REJECTED'];

export function readPetReviews(raw: unknown): PetReviews {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const obj = raw as Record<string, unknown>;
  const result: PetReviews = {};
  for (const species of normalizePetSpecies(Object.keys(obj))) {
    const value = obj[species];
    if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
    const r = value as Record<string, unknown>;
    if (!statuses.includes(String(r.status)) || typeof r.submittedAt !== 'string') continue;
    const str = (v: unknown) => typeof v === 'string' ? v : null;
    const num = (v: unknown) => typeof v === 'number' && Number.isFinite(v) ? v : null;
    const history: PetReview['history'] = [];
    const entries: unknown[] = Array.isArray(r.history) ? r.history : [];
    for (const entry of entries) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
      const event = entry as Record<string, unknown>;
      if (typeof event.action !== 'string' || !['approve', 'reject', 'request_changes', 'suspend', 'reactivate'].includes(event.action) ||
        typeof event.at !== 'string') continue;
      history.push({ action: event.action as ReviewAction, at: event.at, reviewerId: str(event.reviewerId), note: str(event.note),
        ...(event.evidenceReviewed === true ? { evidenceReviewed: true } : {}) });
    }
    result[species] = {
      status: r.status as ReviewProviderStatus, submittedAt: r.submittedAt,
      reviewedAt: str(r.reviewedAt), reviewNote: str(r.reviewNote), legacy: r.legacy === true,
      history,
      practiceName: str(r.practiceName), practiceType: str(r.practiceType),
      practiceAddress: str(r.practiceAddress), practiceLicenseNo: str(r.practiceLicenseNo),
      yearsPracticing: num(r.yearsPracticing), monthlyCases: num(r.monthlyCases),
      experienceSummary: str(r.experienceSummary),
      evidenceDocumentIds: Array.isArray(r.evidenceDocumentIds)
        ? r.evidenceDocumentIds.filter((id): id is string => typeof id === 'string') : [],
      confirmedReusableDocumentIds: Array.isArray(r.confirmedReusableDocumentIds)
        ? r.confirmedReusableDocumentIds.filter((id): id is string => typeof id === 'string') : [],
    };
  }
  return result;
}

export function approvedPetSpecies(reviews: PetReviews): PetSpecies[] {
  return normalizePetSpecies(Object.keys(reviews)).filter((s) => reviews[s]?.status === 'ACTIVE');
}

export function petTrackStatus(reviews: PetReviews): ReviewProviderStatus {
  const states = Object.values(reviews).map((r) => r.status);
  if (states.includes('ACTIVE')) return 'ACTIVE';
  if (states.includes('PENDING_VERIFICATION') || !states.length) return 'PENDING_VERIFICATION';
  if (states.includes('SUSPENDED')) return 'SUSPENDED';
  return 'REJECTED';
}

export function submitPetReviews(
  current: PetReviews, species: readonly PetSpecies[], evidence: PetEvidence, now: string,
): { ok: true; reviews: PetReviews } | { ok: false; message: string } {
  const selected = normalizePetSpecies(species);
  if (!selected.length) return { ok: false, message: 'অন্তত একটি প্রজাতি বেছে নিন।' };
  const reviews = { ...current };
  for (const s of selected) {
    const old = current[s];
    if (old?.status === 'ACTIVE' || old?.status === 'SUSPENDED' ||
      (old?.status === 'PENDING_VERIFICATION' && !old.reviewNote && !old.legacy && !!old.evidenceDocumentIds?.length)) {
      return { ok: false, message: 'এই প্রজাতির আবেদন ইতিমধ্যে আছে। অন্য প্রজাতি বাছুন।' };
    }
    reviews[s] = { ...evidence, status: 'PENDING_VERIFICATION', reviewNote: null,
      reviewedAt: null, submittedAt: now, legacy: false, history: old?.history ?? [] };
  }
  return { ok: true, reviews };
}

export function decidePetReview(
  current: PetReviews, species: PetSpecies, action: ReviewAction, note: string | undefined, now: string, reviewerId?: string,
  evidenceReviewed = false,
): { ok: true; reviews: PetReviews } | { ok: false; message: string } {
  const old = current[species];
  if (!old) return { ok: false, message: 'এই প্রজাতির আবেদন পাওয়া যায়নি।' };
  if ((action === 'reject' || action === 'request_changes') && !note?.trim()) {
    return { ok: false, message: 'কারণ লিখুন।' };
  }
  // An active species may be returned for evidence review independently of
  // the doctor's other qualifications.
  const transition = old.status === 'ACTIVE' && action === 'request_changes'
    ? { ok: true as const, status: 'PENDING_VERIFICATION' as const }
    : transitionFor(old.status, action);
  if (!transition.ok) return transition;
  return { ok: true, reviews: { ...current, [species]: { ...old, status: transition.status,
    reviewNote: action === 'approve' || action === 'reactivate' ? null : note?.trim() || null,
    reviewedAt: now, history: [...old.history, { action, at: now, reviewerId: reviewerId ?? null, note: note?.trim() || null,
      ...(evidenceReviewed ? { evidenceReviewed: true } : {}) }] } } };
}
