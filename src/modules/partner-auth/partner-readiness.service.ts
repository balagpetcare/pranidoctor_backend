import { ProviderKind } from '../../generated/prisma/index.js';
import { getPrisma } from '../../shared/database/prisma.js';
import { documentsForUserRole } from './partner-documents.service.js';
import { readHwServices } from './partner-hw-services.service.js';
import { buildPartnerSummary } from './partner-summary.js';
import type { PartnerRole } from './partner-roles.js';

export type RoleReadiness = { role: PartnerRole; ready: boolean; missing: string[] };

export function readinessMissing(input: {
  active: boolean; name: string | null; bio: string | null; years: number | null;
  areaCount: number; serviceCount: number; unapprovedRequired: string[];
}): string[] {
  return [
    ...(!input.active ? ['VERIFICATION'] : []),
    ...(!input.name?.trim() || (input.bio?.trim().length ?? 0) < 30 || input.years === null ? ['PROFILE'] : []),
    ...(input.areaCount === 0 ? ['AREA'] : []),
    ...(input.serviceCount === 0 ? ['SERVICES'] : []),
    ...input.unapprovedRequired.map((type) => `DOCUMENT:${type}`),
  ];
}

export async function partnerReadiness(userId: string): Promise<RoleReadiness[]> {
  const summary = await buildPartnerSummary(userId);
  if (!summary) return [];
  const db = getPrisma();
  return Promise.all(summary.profiles.map(async (profile) => {
    const role = profile.role;
    const select = { id: true, displayName: true, bio: true, experienceYears: true } as const;
    const row = role === 'DOCTOR'
      ? await db.doctorProfile.findUnique({ where: { userId }, select })
      : role === 'AI_TECHNICIAN'
        ? await db.aiTechnicianProfile.findUnique({ where: { userId }, select })
        : await db.healthWorkerProfile.findUnique({ where: { userId }, select: { ...select, servicesJson: true } });
    if (!row) return { role, ready: false, missing: ['PROFILE'] };
    const areaCount = role === 'DOCTOR'
      ? await db.doctorProfileArea.count({ where: { doctorId: row.id } })
      : role === 'AI_TECHNICIAN'
        ? await db.aiTechnicianProfileArea.count({ where: { aiTechnicianId: row.id } })
        : await db.healthWorkerProfileArea.count({ where: { healthWorkerId: row.id } });
    const serviceCount = role === 'HEALTH_WORKER'
      ? ('servicesJson' in row ? readHwServices(row.servicesJson).filter((s) => s.active && !!s.description?.trim()).length : 0)
      : await db.providerServiceOffering.count({
          where: { kind: role as ProviderKind, providerId: row.id, isActive: true, adminHidden: false, approval: 'APPROVED' },
        });
    const { checklist } = await documentsForUserRole(userId, role);
    const missing = readinessMissing({
      active: profile.providerStatus === 'ACTIVE',
      name: row.displayName, bio: row.bio, years: row.experienceYears, areaCount, serviceCount,
      unapprovedRequired: checklist.filter((d) => d.required && d.state !== 'APPROVED').map((d) => d.type),
    });
    return { role, ready: missing.length === 0, missing };
  }));
}
