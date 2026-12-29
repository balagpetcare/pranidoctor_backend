/**
 * Company portal — the semen company's own provider profile, catalogue and dashboard.
 *
 * Everything here is provider-scoped through `scopedSemen()`; the organisation never names its own provider id.
 */
import { getPrisma } from '../../shared/database/prisma.js';

import type { PortalActor } from './portal-auth.service.js';
import type { SvcFail, SvcOk } from './organization.service.js';
import { recordPortalAccess } from './portal-audit.js';
import { createCompanyBatch, createCompanyBull } from './semen-changes.service.js';
import {
  batchWhere,
  bullWhere,
  moduleBlocked,
  scopedSemen,
  semenFail,
  type SemenFail,
  type SemenScope,
} from './semen-scope.js';

const fail = semenFail;

export async function semenProfile(actor: PortalActor): Promise<SvcOk<Record<string, unknown>> | SemenFail> {
  const resolved = scopedSemen(actor);
  if (!resolved.ok) return resolved;
  const { scope } = resolved;
  const provider = await getPrisma().semenProvider.findUnique({
    where: { id: scope.semenProviderId },
    select: {
      id: true,
      slug: true,
      name: true,
      nameBn: true,
      description: true,
      verificationStatus: true,
      isActive: true,
      _count: { select: { bulls: true, batches: true } },
    },
  });
  if (!provider) return fail(404, 'PROVIDER_NOT_FOUND', 'প্রোভাইডার খুঁজে পাওয়া যায়নি।');
  return {
    ok: true,
    value: {
      providerId: provider.id,
      slug: provider.slug,
      name: provider.name,
      nameBn: provider.nameBn,
      description: provider.description,
      verificationStatus: provider.verificationStatus,
      isActive: provider.isActive,
      bullCount: provider._count.bulls,
      batchCount: provider._count.batches,
      organization: {
        id: actor.organization.id,
        nameBn: actor.organization.nameBn,
        nameEn: actor.organization.nameEn,
        status: (actor.organization as { status?: string }).status ?? 'ACTIVE',
      },
      disabledModules: actor.organization.disabledModules,
    },
  };
}

/** Catalogue: every bull and batch this provider owns, with the company's central balance attached. */
export async function semenCatalog(actor: PortalActor): Promise<SvcOk<Record<string, unknown>> | SemenFail> {
  const resolved = scopedSemen(actor);
  if (!resolved.ok) return resolved;
  const { scope } = resolved;
  const prisma = getPrisma();
  const [bulls, batches] = await Promise.all([
    prisma.semenBull.findMany({
      where: bullWhere(scope),
      orderBy: { code: 'asc' },
      select: {
        id: true,
        code: true,
        name: true,
        breedId: true,
        birthDate: true,
        pedigreeJson: true,
        healthCertFileIds: true,
        status: true,
        verifiedAt: true,
      },
    }),
    prisma.semenBatch.findMany({
      where: batchWhere(scope),
      orderBy: { batchNo: 'asc' },
      select: {
        id: true,
        batchNo: true,
        bullId: true,
        producedOn: true,
        expiresOn: true,
        strawsTotal: true,
        motilityPostThaw: true,
        storageNote: true,
        status: true,
        origin: true,
      },
    }),
  ]);
  return { ok: true, value: { bulls, batches } };
}

export type DashboardView = {
  organization: { nameBn: string; nameEn: string };
  moduleBlocked: string[];
  bulls: { total: number; approved: number; pending: number; draft: number };
  batches: { total: number; approved: number; expiringSoon: number };
  stock: { batchesWithStock: number; totalStraws: number };
  technicians: { active: number; invited: number };
  usage: { last30Days: number };
  alerts: { open: number };
  pendingChanges: number;
  pendingIssues: number;
};

export async function semenDashboard(scope: SemenScope, request?: Request): Promise<SvcOk<DashboardView> | SemenFail> {
  const prisma = getPrisma();
  const soon = new Date(Date.now() + 60 * 86_400_000);
  const since = new Date(Date.now() - 30 * 86_400_000);
  const [
    org,
    bullsTotal,
    bullsApproved,
    bullsPending,
    bullsDraft,
    batchesTotal,
    batchesApproved,
    batchesExpiring,
    stock,
    techActive,
    techInvited,
    usage,
    alerts,
    pendingChanges,
    pendingIssues,
  ] = await Promise.all([
    prisma.organization.findUnique({
      where: { id: scope.organizationId },
      select: {
        nameBn: true,
        nameEn: true,
        moduleFlags: { where: { enabled: false }, select: { module: true } },
      },
    }),
    prisma.semenBull.count({ where: bullWhere(scope) }),
    prisma.semenBull.count({ where: { ...bullWhere(scope), status: 'APPROVED' } }),
    prisma.semenBull.count({ where: { ...bullWhere(scope), status: 'PENDING_VERIFICATION' } }),
    prisma.semenBull.count({ where: { ...bullWhere(scope), status: 'DRAFT' } }),
    prisma.semenBatch.count({ where: batchWhere(scope) }),
    prisma.semenBatch.count({ where: { ...batchWhere(scope), status: 'APPROVED' } }),
    prisma.semenBatch.count({ where: { ...batchWhere(scope), status: 'APPROVED', expiresOn: { lte: soon, gt: new Date() } } }),
    prisma.companyBatchStock.aggregate({
      where: { organizationId: scope.organizationId },
      _sum: { balance: true },
      _count: { _all: true },
    }),
    prisma.companyTechnicianLink.count({ where: { organizationId: scope.organizationId, status: 'ACTIVE' } }),
    prisma.companyTechnicianLink.count({ where: { organizationId: scope.organizationId, status: 'INVITED' } }),
    prisma.aiServiceRecord.count({
      where: {
        semenProviderId: scope.semenProviderId,
        serviceDate: { gte: since },
        technicianProfile: { companyLinks: { some: { organizationId: scope.organizationId, status: 'ACTIVE' } } },
      },
    }),
    prisma.semenStockAlert.count({ where: { organizationId: scope.organizationId, state: 'OPEN' } }),
    prisma.semenChangeRequest.count({ where: { organizationId: scope.organizationId, status: 'PENDING' } }),
    prisma.stockIssue.count({ where: { organizationId: scope.organizationId, status: 'IN_TRANSIT' } }),
  ]);
  await recordPortalAccess({
    userId: scope.actorUserId,
    organizationId: scope.organizationId,
    kind: 'VIEW',
    dataset: 'dashboard',
    rowCount: 1,
    ...(request ? { request } : {}),
  });
  return {
    ok: true,
    value: {
      organization: { nameBn: org?.nameBn ?? '', nameEn: org?.nameEn ?? '' },
      moduleBlocked: (org?.moduleFlags ?? []).map((f) => f.module),
      bulls: { total: bullsTotal, approved: bullsApproved, pending: bullsPending, draft: bullsDraft },
      batches: { total: batchesTotal, approved: batchesApproved, expiringSoon: batchesExpiring },
      stock: { batchesWithStock: stock._count._all, totalStraws: stock._sum.balance ?? 0 },
      technicians: { active: techActive, invited: techInvited },
      usage: { last30Days: usage },
      alerts: { open: alerts },
      pendingChanges,
      pendingIssues,
    },
  };
}

export async function submitSemenBull(
  actor: PortalActor,
  input: unknown,
  request?: Request,
  opts: { asDraft?: boolean } = {},
): Promise<SvcOk<{ bullId: string; status?: string }> | SvcFail> {
  const resolved = scopedSemen(actor);
  if (!resolved.ok) return resolved;
  const blocked = moduleBlocked(actor.organization.disabledModules, 'BULLS');
  if (blocked) return blocked;
  const result = await createCompanyBull(resolved.scope, input, request, opts);
  return result.ok ? { ok: true, value: { bullId: result.value.bullId, status: result.value.status } } : result;
}

export async function submitSemenBatch(actor: PortalActor, input: unknown, request?: Request): Promise<SvcOk<{ batchId: string }> | SvcFail> {
  const resolved = scopedSemen(actor);
  if (!resolved.ok) return resolved;
  const blocked = moduleBlocked(actor.organization.disabledModules, 'BATCHES');
  if (blocked) return blocked;
  const result = await createCompanyBatch(resolved.scope, input, request);
  return result.ok ? { ok: true, value: { batchId: result.value.batchId } } : result;
}
