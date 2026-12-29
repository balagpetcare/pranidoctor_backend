import type { Prisma, ProviderKind } from '../../generated/prisma/index.js';
import { enqueueInboxPush } from '../push/inbox-push.queue.js';

type ReviewSubject = 'document' | 'service' | 'location' | 'qualification' | 'application' | 'profile';

export async function recordDoctorReview(
  tx: Prisma.TransactionClient, actorId: string, subject: ReviewSubject, targetId: string, action: string, note?: string,
) {
  const actor = await tx.user.findUnique({ where: { id: actorId }, select: { role: true } });
  if (!actor || !['ADMIN', 'SUPER_ADMIN'].includes(actor.role)) throw new Error('Reviewer is not an administrator');
  await tx.adminAuditEvent.create({ data: {
    actorUserId: actorId, actorRole: actor.role, action: 'DOCTOR_REVIEW',
    targetType: `doctor_${subject}`, targetId, afterJson: { action, ...(note?.trim() ? { note: note.trim() } : {}) },
  } });
}

/** Write in the same transaction as the review change so inbox notices cannot be lost. */
export async function notifyDoctorSubmission(
  tx: Prisma.TransactionClient, subject: ReviewSubject, id: string,
  context?: { doctorProfileId: string; species?: string; reviewArea?: 'emergency' },
) {
  const admins = await tx.user.findMany({
    where: { role: { in: ['ADMIN', 'SUPER_ADMIN'] }, status: 'ACTIVE' },
    select: { id: true },
  });
  if (!admins.length) return;
  await tx.notification.createMany({ data: admins.map(({ id: userId }) => ({
    userId, type: 'SYSTEM' as const, title: 'ডাক্তারের নতুন যাচাই আবেদন',
    body: 'ডাক্তারের জমা দেওয়া তথ্য যাচাই করুন।',
    metadataJson: { doctorReview: true, subject, id, ...context },
  })) });
}

export async function notifyProviderServiceSubmission(tx: Prisma.TransactionClient, kind: ProviderKind, offeringId: string, subject: 'service' | 'media' | 'update' = 'service') {
  const admins = await tx.user.findMany({
    where: { role: { in: ['ADMIN', 'SUPER_ADMIN'] }, status: 'ACTIVE' }, select: { id: true },
  });
  if (!admins.length) return;
  await tx.notification.createMany({ data: admins.map(({ id: userId }) => ({
    userId, type: 'SYSTEM' as const, title: subject === 'update' ? 'সেবার তথ্য আপডেট হয়েছে' : 'নতুন সেবা যাচাইয়ের আবেদন',
    body: subject === 'update' ? 'সেবাদাতার সেবার সর্বশেষ তথ্য দেখুন।' : 'সেবাদাতার জমা দেওয়া সেবা বা পরিবর্তন যাচাই করুন।',
    metadataJson: { providerServiceReview: true, kind, offeringId, subject },
  })) });
}

/** Existing profile approval is renewed when professional details change. */
export async function reopenDoctorProfile(tx: Prisma.TransactionClient, doctorId: string) {
  const changed = await tx.doctorProfile.updateMany({ where: { id: doctorId, providerStatus: 'ACTIVE' },
    data: { providerStatus: 'PENDING_VERIFICATION', reviewNote: null, reviewedAt: null } });
  if (changed.count) await notifyDoctorSubmission(tx, 'application', doctorId);
}

export async function notifyDoctorDecision(
  tx: Prisma.TransactionClient, userId: string, subject: ReviewSubject, action: string, note?: string | null,
  context?: { species?: string; track?: string; documentType?: string; serviceTitle?: string; targetId?: string },
) {
  const approved = action === 'approve' || action === 'reactivate';
  const notice = await tx.notification.create({ data: {
    userId, type: 'SYSTEM',
    title: approved ? 'যাচাই অনুমোদিত' : action === 'request_changes' ? 'সংশোধন প্রয়োজন' : 'যাচাইয়ের সিদ্ধান্ত',
    body: note?.trim() || (approved ? 'আপনার জমা দেওয়া তথ্য অনুমোদিত হয়েছে।' : 'আপনার যাচাইয়ের অবস্থা পরিবর্তিত হয়েছে।'),
    metadataJson: { subject, action, ...context },
  } });
  await enqueueInboxPush(notice?.id);
}

export async function recordProviderServiceDecision(
  tx: Prisma.TransactionClient, offeringId: string, targetId: string, action: string, reviewerId?: string, note?: string,
) {
  const offering = await tx.providerServiceOffering.findUnique({ where: { id: offeringId }, select: { kind: true, providerId: true, title: true } });
  if (!offering) return;
  if (offering.kind !== 'DOCTOR') {
    const profile = offering.kind === 'AI_TECHNICIAN'
      ? await tx.aiTechnicianProfile.findUnique({ where: { id: offering.providerId }, select: { userId: true } })
      : await tx.healthWorkerProfile.findUnique({ where: { id: offering.providerId }, select: { userId: true } });
    if (!profile) return;
    if (reviewerId) {
      const actor = await tx.user.findUnique({ where: { id: reviewerId }, select: { role: true } });
      if (!actor || !['ADMIN', 'SUPER_ADMIN'].includes(actor.role)) throw new Error('Reviewer is not an administrator');
      await tx.adminAuditEvent.create({ data: {
        actorUserId: reviewerId, actorRole: actor.role, action: 'PROVIDER_SERVICE_REVIEW',
        targetType: 'provider_service', targetId, afterJson: { action, offeringId, kind: offering.kind, ...(note?.trim() ? { note: note.trim() } : {}) },
      } });
    }
    const notice = await tx.notification.create({ data: {
      userId: profile.userId, type: 'SYSTEM', title: action === 'approve' ? 'সেবা অনুমোদিত' : 'সেবার যাচাই সিদ্ধান্ত',
      body: note?.trim() || (action === 'approve' ? 'আপনার সেবা অনুমোদিত হয়েছে।' : 'আপনার সেবার যাচাইয়ের অবস্থা পরিবর্তিত হয়েছে।'),
      metadataJson: { providerServiceReview: true, offeringId, action },
    } });
    await enqueueInboxPush(notice?.id);
    return;
  }
  const doctor = await tx.doctorProfile.findUnique({ where: { id: offering.providerId }, select: { userId: true } });
  if (!doctor) return;
  if (reviewerId) await recordDoctorReview(tx, reviewerId, 'service', targetId, action, note);
  await notifyDoctorDecision(tx, doctor.userId, 'service', action, note, {
    targetId: offeringId, ...(offering.title ? { serviceTitle: offering.title } : {}),
  });
}
