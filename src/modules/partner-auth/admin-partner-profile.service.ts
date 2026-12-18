import { z } from 'zod';
import { AiTechnicianStatus, Prisma, ProviderStatus } from '../../generated/prisma/index.js';
import { getPrisma } from '../../shared/database/prisma.js';

export const adminProviderProfileSchema = z.object({
  displayName: z.string().trim().min(1).max(200),
  email: z.string().trim().email().nullable(),
  phone: z.string().trim().min(10).max(32).nullable(),
  bio: z.string().trim().max(8000).nullable(),
  experienceYears: z.number().int().min(0).max(70).nullable(),
  serviceFeeBdt: z.number().finite().min(0).max(9999999999).nullable(),
  certification: z.string().trim().max(160).nullable(),
  trainingProvider: z.string().trim().max(160).nullable().optional(),
  certificateNumber: z.string().trim().max(80).nullable().optional(),
  acceptsEmergency: z.boolean().optional(),
  acceptsHomeVisit: z.boolean().optional(),
}).strict().refine(v => !!v.email || !!v.phone, 'যোগাযোগের তথ্য দিন।');

export async function getAdminProviderProfile(role: 'AI_TECHNICIAN' | 'HEALTH_WORKER', id: string) {
  const db = getPrisma();
  if (role === 'AI_TECHNICIAN') {
    const p = await db.aiTechnicianProfile.findUnique({ where: { id }, include: { user: { select: { role: true, email: true, phone: true } } } });
    if (!p || !['CUSTOMER', 'DOCTOR', 'AI_TECHNICIAN', 'HEALTH_WORKER'].includes(p.user.role)) return null;
    return { displayName: p.displayName, email: p.user.email, phone: p.user.phone, bio: p.bio,
      experienceYears: p.experienceYears, serviceFeeBdt: p.serviceFeeBdt?.toString() ?? null,
      certification: p.certification, trainingProvider: p.trainingProvider, certificateNumber: p.certificateNumber,
      acceptsEmergency: p.acceptsEmergency, providerStatus: p.providerStatus };
  }
  const p = await db.healthWorkerProfile.findUnique({ where: { id }, include: { user: { select: { role: true, email: true, phone: true } } } });
  if (!p || !['CUSTOMER', 'DOCTOR', 'AI_TECHNICIAN', 'HEALTH_WORKER'].includes(p.user.role)) return null;
  return { displayName: p.displayName, email: p.user.email, phone: p.user.phone, bio: p.bio,
    experienceYears: p.experienceYears, serviceFeeBdt: p.serviceFeeBdt?.toString() ?? null,
    certification: p.certification, acceptsHomeVisit: p.acceptsHomeVisit, providerStatus: p.providerStatus };
}

export async function saveAdminProviderProfile(
  role: 'AI_TECHNICIAN' | 'HEALTH_WORKER', id: string,
  input: z.infer<typeof adminProviderProfileSchema>, actor: { id: string; role: string },
) {
  const db = getPrisma();
  return db.$transaction(async tx => {
    const p = role === 'AI_TECHNICIAN'
      ? await tx.aiTechnicianProfile.findUnique({ where: { id }, include: { user: { select: { role: true } } } })
      : await tx.healthWorkerProfile.findUnique({ where: { id }, include: { user: { select: { role: true } } } });
    if (!p || !['CUSTOMER', 'DOCTOR', 'AI_TECHNICIAN', 'HEALTH_WORKER'].includes(p.user.role)) return false;
    const common = { displayName: input.displayName, bio: input.bio, experienceYears: input.experienceYears,
      serviceFeeBdt: input.serviceFeeBdt === null ? null : new Prisma.Decimal(input.serviceFeeBdt), certification: input.certification };
    const credentialsChanged = p.certification !== input.certification ||
      (role === 'AI_TECHNICIAN' && 'trainingProvider' in p &&
        ((input.trainingProvider !== undefined && p.trainingProvider !== input.trainingProvider) ||
         (input.certificateNumber !== undefined && p.certificateNumber !== input.certificateNumber)));
    const reopen = credentialsChanged && p.providerStatus === 'ACTIVE';
    await tx.user.update({ where: { id: p.userId }, data: { email: input.email?.toLowerCase() ?? null, phone: input.phone } });
    if (role === 'AI_TECHNICIAN') {
      await tx.aiTechnicianProfile.update({ where: { id }, data: { ...common,
        ...(input.trainingProvider !== undefined ? { trainingProvider: input.trainingProvider } : {}),
        ...(input.certificateNumber !== undefined ? { certificateNumber: input.certificateNumber } : {}),
        ...(input.acceptsEmergency !== undefined ? { acceptsEmergency: input.acceptsEmergency } : {}),
        ...(reopen ? { providerStatus: ProviderStatus.PENDING_VERIFICATION, status: AiTechnicianStatus.UNDER_REVIEW, verifiedAt: null } : {}) } });
    } else {
      await tx.healthWorkerProfile.update({ where: { id }, data: { ...common,
        ...(input.acceptsHomeVisit !== undefined ? { acceptsHomeVisit: input.acceptsHomeVisit } : {}),
        ...(reopen ? { providerStatus: ProviderStatus.PENDING_VERIFICATION, verifiedAt: null, reviewNote: null } : {}) } });
    }
    if (credentialsChanged) await tx.partnerDocument.updateMany({ where: { userId: p.userId, role, reviewStatus: 'APPROVED',
      type: role === 'AI_TECHNICIAN' ? 'AI_CERTIFICATE' : 'TRAINING_CERTIFICATE' },
      data: { reviewStatus: 'PENDING_REVIEW', reviewedAt: null, reviewNote: null } });
    await tx.adminAuditEvent.create({ data: { actorUserId: actor.id, actorRole: actor.role,
      action: 'PARTNER_PROFILE_UPDATE', targetType: role, targetId: id } });
    return true;
  });
}
