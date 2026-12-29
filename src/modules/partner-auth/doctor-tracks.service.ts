import { DoctorTrackKind, ProviderStatus } from '../../generated/prisma/index.js';
import { getPrisma } from '../../shared/database/prisma.js';
import { notifyDoctorDecision, notifyDoctorSubmission, recordDoctorReview } from './doctor-review-notifications.js';

import {
  baseTracksFrom,
  decideTrackTransition,
  speciesFocusFor,
  type DoctorTrackKey,
} from './doctor-tracks.rules.js';
import type { ReviewAction, ReviewProviderStatus } from './partner-review.rules.js';
import { normalizePetSpecies, type PetSpecies } from './service-modes.rules.js';
import { approvedPetSpecies, decidePetReview, petTrackStatus, readPetReviews, submitPetReviews, type PetReviews } from './pet-review.rules.js';

export type PetApplication = {
  practiceName: string;
  practiceType: string;
  practiceAddress: string;
  practiceLicenseNo?: string | undefined;
  /** Pet species requested for review. */
  petSpecies: string[];
  yearsPracticing?: number | undefined;
  monthlyCases?: number | undefined;
  experienceSummary?: string;
  evidenceDocumentIds?: string[];
  confirmedReusableDocumentIds?: string[] | undefined;
};

export type TrackView = {
  kind: DoctorTrackKey;
  status: ProviderStatus;
  reviewNote: string | null;
  needsCorrection: boolean;
  practiceName: string | null;
  practiceType: string | null;
  practiceAddress: string | null;
  practiceLicenseNo: string | null;
  petSpecies: string[];
  petReviews: PetReviews;
  yearsPracticing: number | null;
  monthlyCases: number | null;
};

export type TrackResult = { ok: true } | { ok: false; httpStatus: number; message: string };

export async function tracksOfDoctor(doctorProfileId: string, includeReviewerIds = false): Promise<TrackView[]> {
  const rows = await getPrisma().doctorTrack.findMany({
    where: { doctorProfileId },
    orderBy: { createdAt: 'asc' },
  });
  return rows.map((t) => {
    const reviews = readPetReviews(t.petReviews);
    if (!includeReviewerIds) {
      for (const review of Object.values(reviews)) {
        review.history = review.history.map((event) => ({ ...event, reviewerId: null }));
      }
    }
    return {
    kind: t.kind as DoctorTrackKey,
    status: t.status,
    reviewNote: t.reviewNote,
    needsCorrection: t.status === ProviderStatus.PENDING_VERIFICATION && !!t.reviewNote,
    practiceName: t.practiceName,
    practiceType: t.practiceType,
    practiceAddress: t.practiceAddress,
    practiceLicenseNo: t.practiceLicenseNo,
    petSpecies: t.petSpecies,
    petReviews: reviews,
    yearsPracticing: t.yearsPracticing,
    monthlyCases: t.monthlyCases,
    };
  });
}

/** Creates the cattle/poultry tracks implied by the application (idempotent). */
export async function ensureBaseTracks(doctorProfileId: string, speciesFocus: readonly string[]) {
  const prisma = getPrisma();
  for (const kind of baseTracksFrom(speciesFocus)) {
    await prisma.doctorTrack.upsert({
      where: { doctorProfileId_kind: { doctorProfileId, kind: kind as DoctorTrackKind } },
      create: { doctorProfileId, kind: kind as DoctorTrackKind },
      update: {},
    });
  }
}

/** Keeps `DoctorProfile.speciesFocus` equal to the approved tracks. */
export async function syncSpeciesFocus(doctorProfileId: string) {
  const prisma = getPrisma();
  const tracks = await prisma.doctorTrack.findMany({
    where: { doctorProfileId },
    select: { kind: true, status: true },
  });
  await prisma.doctorProfile.update({
    where: { id: doctorProfileId },
    data: {
      speciesFocus: speciesFocusFor(
        tracks.map((t) => ({ kind: t.kind as DoctorTrackKey, status: t.status as ReviewProviderStatus })),
      ),
    },
  });
}

export async function applyPetTrack(userId: string, details: PetApplication): Promise<TrackResult> {
  const prisma = getPrisma();
  const species = normalizePetSpecies(details.petSpecies);
  if (species.length !== 1) {
    return { ok: false, httpStatus: 422, message: 'প্রতিবার একটি প্রজাতির জন্য আলাদাভাবে আবেদন করুন।' };
  }
  const evidence = {
    practiceName: details.practiceName,
    practiceType: details.practiceType,
    practiceAddress: details.practiceAddress,
    practiceLicenseNo: details.practiceLicenseNo ?? null,
    yearsPracticing: details.yearsPracticing ?? null,
    monthlyCases: details.monthlyCases ?? null,
    experienceSummary: details.experienceSummary ?? null,
    evidenceDocumentIds: details.evidenceDocumentIds ?? [],
    confirmedReusableDocumentIds: details.confirmedReusableDocumentIds ?? [],
  };
  return prisma.$transaction(async (tx): Promise<TrackResult> => {
    await tx.$queryRaw`SELECT "id" FROM "DoctorProfile" WHERE "userId" = ${userId} FOR UPDATE`;
    const doctor = await tx.doctorProfile.findUnique({ where: { userId }, select: { id: true, providerStatus: true } });
    if (!doctor || doctor.providerStatus !== 'ACTIVE') {
      return { ok: false, httpStatus: 409, message: 'আগে ডাক্তার হিসেবে আপনার আবেদন অনুমোদিত হতে হবে।' };
    }
    const ids = [...new Set(details.evidenceDocumentIds ?? [])];
    const docs = await tx.partnerDocument.findMany({ where: {
      id: { in: ids }, userId, role: 'DOCTOR', reviewStatus: { in: ['PENDING_REVIEW', 'APPROVED'] },
      type: { in: ['PET_EXPERIENCE_CERTIFICATE', 'PET_PRACTICE_PROOF'] },
    }, select: { id: true, type: true } });
    if (docs.length !== ids.length || (details.experienceSummary?.trim().length ?? 0) < 20 ||
      !['PET_EXPERIENCE_CERTIFICATE', 'PET_PRACTICE_PROOF'].every(type => docs.some(d => d.type === type)))
      return { ok: false, httpStatus: 422, message: 'অভিজ্ঞতার বিবরণ ও দুই ধরনের প্রমাণপত্র যুক্ত করুন।' };
    const current = await tx.doctorTrack.findUnique({
      where: { doctorProfileId_kind: { doctorProfileId: doctor.id, kind: DoctorTrackKind.PET } },
    });
    if (current?.status === 'SUSPENDED') {
      return { ok: false, httpStatus: 409, message: 'স্থগিত পোষা প্রাণীর ট্র্যাকের জন্য অ্যাডমিনের সহায়তা নিন।' };
    }
    const reviews = readPetReviews(current?.petReviews);
    const confirmed = new Set(details.confirmedReusableDocumentIds ?? []);
    if ([...confirmed].some(id => !ids.includes(id))) return { ok: false, httpStatus: 422,
      message: 'নিশ্চিত করা নথি এই আবেদনে যুক্ত করুন।' };
    const unconfirmedReuse = Object.entries(reviews).some(([speciesKey, review]) =>
      speciesKey !== species[0] && review.evidenceDocumentIds?.some(id => ids.includes(id) && !confirmed.has(id)));
    if (unconfirmedReuse) return { ok: false, httpStatus: 409,
      message: 'অন্য প্রজাতির নথি ব্যবহারের আগে এই প্রজাতির জন্য প্রযোজ্য বলে নিশ্চিত করুন।' };
    const submitted = submitPetReviews(reviews, species, evidence, new Date().toISOString());
    if (!submitted.ok) return { ok: false, httpStatus: 409, message: submitted.message };
    const fields = { petReviews: submitted.reviews, petSpecies: approvedPetSpecies(submitted.reviews),
      status: petTrackStatus(submitted.reviews) as ProviderStatus };
    const track = await tx.doctorTrack.upsert({
      where: { doctorProfileId_kind: { doctorProfileId: doctor.id, kind: DoctorTrackKind.PET } },
      create: { doctorProfileId: doctor.id, kind: DoctorTrackKind.PET,
        practiceName: evidence.practiceName, practiceType: evidence.practiceType,
        practiceAddress: evidence.practiceAddress, practiceLicenseNo: evidence.practiceLicenseNo,
        yearsPracticing: evidence.yearsPracticing, monthlyCases: evidence.monthlyCases, ...fields },
      update: fields,
    });
    await notifyDoctorSubmission(tx, 'qualification', track.id, {
      doctorProfileId: doctor.id,
      ...(species.length === 1 ? { species: species[0] } : {}),
    });
    return { ok: true };
  });
}

async function decidePetSpecies(input: {
  doctorProfileId: string; species: PetSpecies; action: ReviewAction; note?: string | undefined; reviewerId: string;
  evidenceReviewed?: boolean | undefined;
}): Promise<TrackResult> {
  const result = await getPrisma().$transaction(async (tx): Promise<TrackResult> => {
    await tx.$queryRaw`SELECT "id" FROM "DoctorProfile" WHERE "id" = ${input.doctorProfileId} FOR UPDATE`;
    const track = await tx.doctorTrack.findUnique({
      where: { doctorProfileId_kind: { doctorProfileId: input.doctorProfileId, kind: DoctorTrackKind.PET } },
    });
    if (!track) return { ok: false, httpStatus: 404, message: 'আবেদন পাওয়া যায়নি।' };
    const reviews = readPetReviews(track.petReviews);
    const currentReview = reviews[input.species];
    if (input.action === 'approve' && currentReview?.status === 'PENDING_VERIFICATION' && currentReview.reviewNote) {
      return { ok: false, httpStatus: 409, message: 'সংশোধিত আবেদন পুনরায় জমা না দেওয়া পর্যন্ত অনুমোদন করা যাবে না।' };
    }
    if (input.action === 'approve' || input.action === 'reactivate') {
      const sharedEvidence = currentReview?.evidenceDocumentIds?.some(id => Object.entries(reviews)
        .some(([species, review]) => species !== input.species && review.evidenceDocumentIds?.includes(id)));
      const requestedReview = currentReview?.history.some(event => event.action === 'request_changes');
      if ((sharedEvidence || requestedReview) && !input.evidenceReviewed) return { ok: false, httpStatus: 422,
        message: 'এই প্রজাতির জন্য প্রমাণপত্র পুনরায় যাচাই করে নিশ্চিত করুন।' };
      const doctor = await tx.doctorProfile.findUnique({ where: { id: input.doctorProfileId }, select: { userId: true, providerStatus: true } });
      if (!doctor || doctor.providerStatus !== 'ACTIVE') return { ok: false, httpStatus: 409, message: 'ডাক্তারের মূল অনুমোদন সক্রিয় নেই।' };
      const review = readPetReviews(track.petReviews)[input.species];
      if (!review?.practiceName || !review.practiceType || !review.practiceAddress ||
        (review.experienceSummary?.trim().length ?? 0) < 20) {
        return { ok: false, httpStatus: 409, message: 'প্র্যাকটিসের তথ্য ও অভিজ্ঞতার বিবরণ আগে সম্পূর্ণ করুন।' };
      }
      const docs = await tx.partnerDocument.findMany({ where: {
        id: { in: review?.evidenceDocumentIds ?? [] },
        userId: doctor.userId, role: 'DOCTOR', reviewStatus: 'APPROVED',
        type: { in: ['PET_EXPERIENCE_CERTIFICATE', 'PET_PRACTICE_PROOF'] },
      }, select: { type: true } });
      if (!['PET_EXPERIENCE_CERTIFICATE', 'PET_PRACTICE_PROOF'].every((type) => docs.some((d) => d.type === type))) {
        return { ok: false, httpStatus: 409, message: 'পোষা প্রাণীর অভিজ্ঞতা ও প্র্যাকটিসের প্রমাণ আগে যাচাই করুন।' };
      }
    }
    const result = decidePetReview(reviews, input.species, input.action, input.note, new Date().toISOString(), input.reviewerId, input.evidenceReviewed === true);
    if (!result.ok) return { ok: false, httpStatus: 409, message: result.message };
    await tx.doctorTrack.update({ where: { id: track.id }, data: {
      petReviews: result.reviews, petSpecies: approvedPetSpecies(result.reviews),
      status: petTrackStatus(result.reviews) as ProviderStatus, reviewedAt: new Date(),
    } });
    const doctor = await tx.doctorProfile.findUnique({ where: { id: input.doctorProfileId }, select: { userId: true } });
    await recordDoctorReview(tx, input.reviewerId, 'qualification', `${track.id}:${input.species}`, input.action);
    if (doctor) await notifyDoctorDecision(tx, doctor.userId, 'qualification', input.action, input.note,
      { species: input.species, track: 'PET', targetId: track.id });
    return { ok: true };
  });
  if (result.ok) await syncSpeciesFocus(input.doctorProfileId);
  return result;
}

export async function decideTrack(input: {
  doctorProfileId: string;
  kind: DoctorTrackKey;
  action: ReviewAction;
  note?: string | undefined;
  species?: PetSpecies | undefined;
  evidenceReviewed?: boolean | undefined;
  reviewerId: string;
}): Promise<TrackResult> {
  if (input.kind === 'PET') {
    if (!input.species) return { ok: false, httpStatus: 422, message: 'প্রতিটি প্রজাতির জন্য আলাদা সিদ্ধান্ত দিন।' };
    return decidePetSpecies({ ...input, species: input.species });
  }
  const prisma = getPrisma();
  const track = await prisma.doctorTrack.findUnique({
    where: {
      doctorProfileId_kind: { doctorProfileId: input.doctorProfileId, kind: input.kind as DoctorTrackKind },
    },
    select: { id: true, status: true },
  });
  if (!track) return { ok: false, httpStatus: 404, message: 'ট্র্যাক পাওয়া যায়নি।' };

  const t = decideTrackTransition(track.status as ReviewProviderStatus, input.action);
  if (!t.ok) return { ok: false, httpStatus: 409, message: t.message };

  const clearNote = input.action === 'approve' || input.action === 'reactivate';
  const result = await prisma.$transaction(async (tx): Promise<TrackResult> => {
    if (clearNote) {
      const doctor = await tx.doctorProfile.findUnique({ where: { id: input.doctorProfileId }, select: { providerStatus: true } });
      if (!doctor || doctor.providerStatus !== 'ACTIVE') return { ok: false, httpStatus: 409, message: 'ডাক্তারের মূল অনুমোদন সক্রিয় নেই।' };
    }
    await tx.doctorTrack.update({ where: { id: track.id }, data: {
      status: t.status as ProviderStatus, reviewNote: clearNote ? null : input.note?.trim() || null, reviewedAt: new Date(),
    } });
    await recordDoctorReview(tx, input.reviewerId, 'qualification', track.id, input.action);
    const doctor = await tx.doctorProfile.findUnique({ where: { id: input.doctorProfileId }, select: { userId: true } });
    if (doctor) await notifyDoctorDecision(tx, doctor.userId, 'qualification', input.action, input.note,
      { track: input.kind, targetId: track.id });
    return { ok: true };
  });
  if (result.ok) await syncSpeciesFocus(input.doctorProfileId);
  return result;
}
