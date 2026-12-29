/**
 * Readiness, and the one place a technician becomes visible.
 *
 * Two gaps lived here:
 *   1. readiness counted only `ProviderServiceOffering`, while AI bookings are published as `AiTechnicianService` —
 *      a technician with three real services was told to add a service;
 *   2. admin review sets `APPROVED`, but the customer listing and booking require `PUBLISHED`, so an approved
 *      technician with a finished profile stayed invisible until somebody ran a second admin action.
 *
 * The decision taken (COMMAND Phase 1 item 3, default): once an APPROVED technician is ACTIVE, their user is ACTIVE,
 * and readiness reports nothing missing, the profile publishes itself. Suspended, rejected, under-review and
 * correction-required profiles are never published, so an admin suspension always wins.
 */
import { AiTechnicianStatus, ProviderKind, ProviderStatus } from '../../generated/prisma/index.js';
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

/**
 * Readiness publishes an eligible technician as a side effect of being read.
 *
 * The alternative was a call site after every coverage, service, document and verification write; readiness is the
 * one funnel they all end at, and the write is conditional and idempotent, so a stale caller costs one no-op.
 */
async function publishIfFullyReady(userId: string, result: RoleReadiness): Promise<void> {
  if (result.role !== 'AI_TECHNICIAN' || !result.ready) return;
  const db = getPrisma();
  const profile = await db.aiTechnicianProfile.findUnique({
    where: { userId },
    select: { id: true, status: true, providerStatus: true, user: { select: { status: true } } },
  });
  if (!profile) return;
  if (profile.status !== AiTechnicianStatus.APPROVED) return;
  if (profile.providerStatus !== ProviderStatus.ACTIVE) return;
  if (profile.user.status !== 'ACTIVE') return;
  await db.aiTechnicianProfile.updateMany({
    where: {
      id: profile.id,
      status: AiTechnicianStatus.APPROVED,
      providerStatus: ProviderStatus.ACTIVE,
    },
    data: { status: AiTechnicianStatus.PUBLISHED, publishedAt: new Date() },
  });
}

export async function partnerReadiness(userId: string): Promise<RoleReadiness[]> {
  const summary = await buildPartnerSummary(userId);
  if (!summary) return [];
  const db = getPrisma();
  const results = await Promise.all(summary.profiles.map(async (profile) => {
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
    const offeringCount = role === 'HEALTH_WORKER'
      ? ('servicesJson' in row ? readHwServices(row.servicesJson).filter((s) => s.active && !!s.description?.trim()).length : 0)
      : await db.providerServiceOffering.count({
          where: { kind: role as ProviderKind, providerId: row.id, isActive: true, adminHidden: false, approval: 'APPROVED' },
        });
    // A published AI service is a service. The two tables stay separate; readiness just accepts either.
    const moduleServiceCount = role === 'AI_TECHNICIAN'
      ? await db.aiTechnicianService.count({
          where: { aiTechnicianId: row.id, status: 'ACTIVE' },
        })
      : 0;
    const serviceCount = Math.max(offeringCount, moduleServiceCount);
    const { checklist } = await documentsForUserRole(userId, role);
    const missing = readinessMissing({
      active: profile.providerStatus === 'ACTIVE',
      name: row.displayName, bio: row.bio, years: row.experienceYears, areaCount, serviceCount,
      unapprovedRequired: checklist.filter((d) => d.required && d.state !== 'APPROVED').map((d) => d.type),
    });
    return { role, ready: missing.length === 0, missing };
  }));
  for (const result of results) await publishIfFullyReady(userId, result);
  return results;
}
