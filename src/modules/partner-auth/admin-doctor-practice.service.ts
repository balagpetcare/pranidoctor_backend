import { z } from 'zod';
import { DoctorTrackKind, ProviderStatus } from '../../generated/prisma/index.js';
import { getPrisma } from '../../shared/database/prisma.js';
import { PRACTICE_TYPES, speciesFocusFor, type DoctorTrackKey } from './doctor-tracks.rules.js';
import { recordDoctorReview } from './doctor-review-notifications.js';
import { approvedPetSpecies, petTrackStatus, readPetReviews } from './pet-review.rules.js';
import { PET_SPECIES } from './service-modes.rules.js';

export const adminPracticeSchema = z.object({
  kind: z.enum(['CATTLE_GOAT', 'POULTRY_DUCK', 'PET']),
  species: z.enum(PET_SPECIES).optional(),
  practiceName: z.string().trim().min(2).max(160),
  practiceType: z.enum(PRACTICE_TYPES),
  practiceAddress: z.string().trim().min(5).max(300),
  practiceLicenseNo: z.string().trim().max(80).nullable(),
  yearsPracticing: z.number().int().min(0).max(70).nullable(),
  monthlyCases: z.number().int().min(0).max(100000).nullable(),
  experienceSummary: z.string().trim().max(2000).optional(),
  evidenceDocumentIds: z.array(z.string().min(1).max(100)).max(10).optional(),
}).strict().refine(v => v.kind === 'PET'
  ? !!v.species && (v.experienceSummary?.length ?? 0) >= 20
  : !v.species && !v.experienceSummary && !v.evidenceDocumentIds?.length,
  'পোষা প্রাণীর জন্য প্রজাতি ও অভিজ্ঞতার বিবরণ দিন।');

/** Save a correction as a new review. Existing decisions and other species are retained. */
export async function adminSaveDoctorPractice(
  doctorProfileId: string, input: z.infer<typeof adminPracticeSchema>, actorId: string,
) {
  return getPrisma().$transaction(async tx => {
    await tx.$queryRaw`SELECT "id" FROM "DoctorProfile" WHERE "id" = ${doctorProfileId} FOR UPDATE`;
    const doctor = await tx.doctorProfile.findUnique({
      where: { id: doctorProfileId }, select: { userId: true, providerStatus: true },
    });
    if (!doctor) return { ok: false as const, status: 404, message: 'ডাক্তার পাওয়া যায়নি।' };
    const kind = input.kind as DoctorTrackKind;
    const current = await tx.doctorTrack.findUnique({
      where: { doctorProfileId_kind: { doctorProfileId, kind } },
    });
    const fields = {
      practiceName: input.practiceName, practiceType: input.practiceType,
      practiceAddress: input.practiceAddress, practiceLicenseNo: input.practiceLicenseNo || null,
      yearsPracticing: input.yearsPracticing, monthlyCases: input.monthlyCases,
    };
    if (input.kind === 'PET' && input.species) {
      const reviews = readPetReviews(current?.petReviews);
      const old = reviews[input.species];
      const ids = [...new Set(input.evidenceDocumentIds ?? [])];
      const docs = await tx.partnerDocument.findMany({ where: {
        id: { in: ids }, userId: doctor.userId, role: 'DOCTOR',
        type: { in: ['PET_EXPERIENCE_CERTIFICATE', 'PET_PRACTICE_PROOF', 'PET_CLINIC_PHOTO'] },
        reviewStatus: { in: ['PENDING_REVIEW', 'APPROVED'] },
      }, select: { id: true } });
      const linkedElsewhere = ids.filter(id => Object.entries(reviews).some(([species, review]) =>
        species !== input.species && review.evidenceDocumentIds?.includes(id)));
      if (docs.length !== ids.length || linkedElsewhere.some(id => !old?.evidenceDocumentIds?.includes(id))) {
        return { ok: false as const, status: 422, message: 'প্রমাণপত্রের মালিকানা বা প্রজাতির সংযোগ সঠিক নয়।' };
      }
      const updated = { ...reviews, [input.species]: {
        ...fields, experienceSummary: input.experienceSummary ?? '', evidenceDocumentIds: ids,
        confirmedReusableDocumentIds: ids.filter(id => old?.confirmedReusableDocumentIds?.includes(id) || linkedElsewhere.includes(id)),
        status: old?.status === 'SUSPENDED' ? 'SUSPENDED' as const : 'PENDING_VERIFICATION' as const,
        reviewNote: null, reviewedAt: null, submittedAt: new Date().toISOString(),
        legacy: false, history: old?.history ?? [],
      } };
      const data = { petReviews: updated, petSpecies: approvedPetSpecies(updated),
        status: petTrackStatus(updated) as ProviderStatus };
      await tx.doctorTrack.upsert({ where: { doctorProfileId_kind: { doctorProfileId, kind } },
        create: { doctorProfileId, kind, ...fields, ...data }, update: data });
    } else {
      const status = current?.status === 'SUSPENDED' ? ProviderStatus.SUSPENDED : ProviderStatus.PENDING_VERIFICATION;
      const data = { ...fields, status, reviewNote: null, reviewedAt: null };
      await tx.doctorTrack.upsert({ where: { doctorProfileId_kind: { doctorProfileId, kind } },
        create: { doctorProfileId, kind, ...data }, update: data });
    }
    const tracks = await tx.doctorTrack.findMany({ where: { doctorProfileId }, select: { kind: true, status: true } });
    await tx.doctorProfile.update({ where: { id: doctorProfileId }, data: {
      speciesFocus: speciesFocusFor(tracks.map(t => ({ kind: t.kind as DoctorTrackKey, status: t.status }))),
    } });
    await recordDoctorReview(tx, actorId, 'qualification', `${doctorProfileId}:${input.kind}${input.species ? ':' + input.species : ''}`, 'edit_practice');
    return { ok: true as const };
  });
}
