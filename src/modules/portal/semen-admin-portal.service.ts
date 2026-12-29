/**
 * Super-admin control plane for one semen company.
 *
 * Everything a super admin changes here is organisation-wide and therefore audited with the actor and a reason
 * where the action is destructive: the permission ceiling, the module switches, the member limit, a forced link
 * end, a stock correction. Nothing in this file is reachable from the company portal.
 */
import { z } from 'zod';

import type { AdminActor, SvcFail, SvcOk } from './organization.service.js';
import { recordAdminAudit } from './portal-audit.js';
import { PORTAL_PERMISSIONS } from './portal-permissions.js';
import type { AlertRow, SweepResult } from './semen-alerts.service.js';
import { listAlerts, sweepAlerts } from './semen-alerts.service.js';
import type { LedgerRow, StockRow } from './semen-company-stock.service.js';
import { listStock, listLedger } from './semen-company-stock.service.js';
import { scopedSemenAdmin, semenFail, semenNotFound, CROSS_TENANT_DATASET, type SemenFail } from './semen-scope.js';
import type { AggregateUsageRow, LiveUsageRow } from './semen-usage.service.js';
import { aggregateUsage, liveUsage } from './semen-usage.service.js';
import type { OrganizationStatus, Prisma } from '../../generated/prisma/index.js';
import { getPrisma } from '../../shared/database/prisma.js';

const fail = semenFail;

/** Page shapes this plane hands to the admin UI; named so every admin route returns a declared type. */
interface StockPage {
  items: StockRow[];
  totalStraws: number;
}
interface LedgerPage {
  items: LedgerRow[];
  total: number;
  page: number;
  pageSize: number;
}
interface AdminLinkRow {
  linkId: string;
  status: string;
  internalCode: string | null;
  technicianName: string | null;
  upazila: string | null;
  district: string | null;
  technicianStatus: string;
  invitedAt: string;
  acceptedAt: string | null;
  endedAt: string | null;
  endReason: string | null;
  issueCount: number;
}
interface LiveUsagePage {
  rows: LiveUsageRow[];
  total: number;
  truncated: boolean;
  from: string;
  to: string;
}
interface AggregateUsagePage {
  rows: AggregateUsageRow[];
  total: number | null;
  month: string | null;
}
interface IsolationSummary {
  crossTenantProbes7d: number;
  lastProbeAt: string | null;
}
interface AdminAlertPage {
  items: AlertRow[];
  openCount: number;
  total: number;
  sweep: SweepResult;
  isolation: IsolationSummary;
}
interface PendingQueueBull {
  bullId: string;
  code: string;
  name: string | null;
  providerId: string;
  providerName: string;
  createdAt: string;
}
interface PendingQueueBatch {
  batchId: string;
  batchNo: string;
  providerId: string;
  providerName: string;
  createdAt: string;
}

const permissionName = z.string().trim().refine((v) => (PORTAL_PERMISSIONS as readonly string[]).includes(v), {
  message: 'Unknown permission',
});

export const moduleFlagsSchema = z.record(
  z.enum(['BULLS', 'BATCHES', 'CENTRAL_STOCK', 'TECHNICIANS', 'LIVE_USAGE', 'ALERTS', 'EXPORT']),
  z.boolean(),
);

export const updateConfigBodySchema = z
  .object({
    maxMembers: z.number().int().min(1).max(50).optional(),
    permissionCeiling: z.array(permissionName).max(PORTAL_PERMISSIONS.length).optional(),
    moduleFlags: moduleFlagsSchema.optional(),
    reason: z.string().trim().max(300).optional(),
  })
  .strict();

export interface AdminOverview {
  organizationId: string;
  nameBn: string;
  nameEn: string;
  status: OrganizationStatus;
  type: string;
  providerId: string | null;
  providerName: string | null;
  maxMembers: number;
  activeMembers: number;
  permissionCeiling: string[];
  moduleFlags: { module: string; enabled: boolean }[];
  counts: {
    bulls: number;
    bullsPending: number;
    batches: number;
    batchesPending: number;
    centralStraws: number;
    linksActive: number;
    linksInvited: number;
    issuesInTransit: number;
    openAlerts: number;
    pendingChanges: number;
  };
  allPermissions: readonly string[];
}

export async function adminOverview(organizationId: string): Promise<SvcOk<AdminOverview> | SemenFail> {
  const resolved = await scopedSemenAdmin(organizationId, '');
  if (!resolved.ok) return resolved;
  const { scope } = resolved;
  const prisma = getPrisma();
  const [org, bulls, bullsPending, batches, batchesPending, stock, linksActive, linksInvited, inTransit, alerts, changes] =
    await Promise.all([
      prisma.organization.findUnique({
        where: { id: organizationId },
        select: {
          nameBn: true,
          nameEn: true,
          status: true,
          type: true,
          maxMembers: true,
          permissionCeiling: true,
          semenProviderId: true,
          semenProvider: { select: { name: true } },
          moduleFlags: { select: { module: true, enabled: true } },
          _count: { select: { members: { where: { isActive: true } } } },
        },
      }),
      prisma.semenBull.count({ where: { semenProviderId: scope.semenProviderId } }),
      prisma.semenBull.count({ where: { semenProviderId: scope.semenProviderId, status: 'PENDING_VERIFICATION' } }),
      prisma.semenBatch.count({ where: { semenProviderId: scope.semenProviderId } }),
      prisma.semenBatch.count({ where: { semenProviderId: scope.semenProviderId, status: 'PENDING_VERIFICATION' } }),
      prisma.companyBatchStock.aggregate({ where: { organizationId }, _sum: { balance: true } }),
      prisma.companyTechnicianLink.count({ where: { organizationId, status: 'ACTIVE' } }),
      prisma.companyTechnicianLink.count({ where: { organizationId, status: 'INVITED' } }),
      prisma.stockIssue.count({ where: { organizationId, status: 'IN_TRANSIT' } }),
      prisma.semenStockAlert.count({ where: { organizationId, state: 'OPEN' } }),
      prisma.semenChangeRequest.count({ where: { organizationId, status: 'PENDING' } }),
    ]);
  if (!org) return semenNotFound('প্রতিষ্ঠান');
  return {
    ok: true,
    value: {
      organizationId,
      nameBn: org.nameBn,
      nameEn: org.nameEn,
      status: org.status,
      type: org.type,
      providerId: org.semenProviderId,
      providerName: org.semenProvider?.name ?? null,
      maxMembers: org.maxMembers,
      activeMembers: org._count.members,
      permissionCeiling: org.permissionCeiling,
      // A module with no row is enabled: show that explicitly rather than as a missing entry.
      moduleFlags: (['BULLS', 'BATCHES', 'CENTRAL_STOCK', 'TECHNICIANS', 'LIVE_USAGE', 'ALERTS', 'EXPORT'] as const).map((m) => ({
        module: m,
        enabled: org.moduleFlags.find((f) => f.module === m)?.enabled ?? true,
      })),
      counts: {
        bulls,
        bullsPending,
        batches,
        batchesPending,
        centralStraws: stock._sum.balance ?? 0,
        linksActive,
        linksInvited,
        issuesInTransit: inTransit,
        openAlerts: alerts,
        pendingChanges: changes,
      },
      allPermissions: PORTAL_PERMISSIONS,
    },
  };
}

export async function updateConfig(
  actor: AdminActor,
  organizationId: string,
  input: unknown,
  request?: Request,
): Promise<SvcOk<{ organizationId: string }> | SvcFail> {
  const parsed = updateConfigBodySchema.safeParse(input);
  if (!parsed.success) return fail(422, 'INVALID_INPUT', parsed.error.issues[0]?.message ?? 'Invalid input');
  const resolved = await scopedSemenAdmin(organizationId, actor.id);
  if (!resolved.ok) return resolved;
  const prisma = getPrisma();
  const before = await prisma.organization.findUnique({
    where: { id: organizationId },
    select: { maxMembers: true, permissionCeiling: true, moduleFlags: { select: { module: true, enabled: true } } },
  });
  if (!before) return semenNotFound('প্রতিষ্ঠান');

  await prisma.$transaction(async (tx) => {
    if (parsed.data.maxMembers !== undefined) {
      await tx.organization.update({ where: { id: organizationId }, data: { maxMembers: parsed.data.maxMembers } });
    }
    if (parsed.data.permissionCeiling !== undefined) {
      await tx.organization.update({
        where: { id: organizationId },
        data: { permissionCeiling: parsed.data.permissionCeiling },
      });
    }
    for (const [module, enabled] of Object.entries(parsed.data.moduleFlags ?? {})) {
      await tx.organizationModuleFlag.upsert({
        where: { organizationId_module: { organizationId, module: module as 'BULLS' } },
        create: { organizationId, module: module as 'BULLS', enabled, updatedById: actor.id },
        update: { enabled, updatedById: actor.id },
      });
    }
  });

  await recordAdminAudit({
    actorUserId: actor.id,
    actorRole: actor.role,
    action: 'SEMEN_ORG_CONFIG_UPDATE',
    targetType: 'Organization',
    targetId: organizationId,
    organizationId,
    reason: parsed.data.reason ?? null,
    before: {
      maxMembers: before.maxMembers,
      permissionCeiling: before.permissionCeiling,
      moduleFlags: before.moduleFlags.map((f) => ({ module: f.module, enabled: f.enabled })) as Prisma.InputJsonValue,
    },
    after: parsed.data,
    ...(request ? { request } : {}),
  });
  return { ok: true, value: { organizationId } };
}

/** Everything an admin needs for one organisation's stock, in one call. */
export async function adminStock(organizationId: string): Promise<SvcOk<{ stock: StockPage; ledger: LedgerPage }> | SvcFail> {
  const resolved = await scopedSemenAdmin(organizationId, '');
  if (!resolved.ok) return resolved;
  const [stock, ledger] = await Promise.all([listStock(resolved.scope), listLedger(resolved.scope, { pageSize: 50 })]);
  if (!stock.ok) return stock;
  if (!ledger.ok) return ledger;
  return { ok: true, value: { stock: stock.value, ledger: ledger.value } };
}

export async function adminLedger(
  organizationId: string,
  filters: { batchId?: string; page?: number } = {},
): Promise<SvcOk<LedgerPage> | SvcFail> {
  const resolved = await scopedSemenAdmin(organizationId, '');
  if (!resolved.ok) return resolved;
  return listLedger(resolved.scope, filters);
}

export async function adminLinks(
  organizationId: string,
  filters: { status?: 'INVITED' | 'ACTIVE' | 'ENDED' } = {},
): Promise<SvcOk<{ items: AdminLinkRow[] }> | SvcFail> {
  const resolved = await scopedSemenAdmin(organizationId, '');
  if (!resolved.ok) return resolved;
  const prisma = getPrisma();
  const rows = await prisma.companyTechnicianLink.findMany({
    where: { organizationId, ...(filters.status ? { status: filters.status } : {}) },
    orderBy: [{ status: 'asc' }, { invitedAt: 'desc' }],
    take: 200,
    select: {
      id: true,
      status: true,
      internalCode: true,
      invitedAt: true,
      acceptedAt: true,
      endedAt: true,
      endReason: true,
      technician: { select: { displayName: true, upazila: true, district: true, status: true } },
      _count: { select: { issues: true } },
    },
  });
  return {
    ok: true,
    value: {
      items: rows.map((r) => ({
        linkId: r.id,
        status: r.status,
        internalCode: r.internalCode,
        technicianName: r.technician.displayName,
        upazila: r.technician.upazila,
        district: r.technician.district,
        technicianStatus: r.technician.status,
        invitedAt: r.invitedAt.toISOString(),
        acceptedAt: r.acceptedAt?.toISOString() ?? null,
        endedAt: r.endedAt?.toISOString() ?? null,
        endReason: r.endReason,
        issueCount: r._count.issues,
      })),
    },
  };
}

export async function adminForceEndLink(
  actor: AdminActor,
  linkId: string,
  input: unknown,
  request?: Request,
): Promise<SvcOk<{ linkId: string }> | SvcFail> {
  const parsed = z.object({ reason: z.string().trim().min(10).max(300) }).strict().safeParse(input);
  if (!parsed.success) return fail(422, 'REASON_REQUIRED', 'Reason required (10+ characters)');
  const prisma = getPrisma();
  const link = await prisma.companyTechnicianLink.findUnique({
    where: { id: linkId },
    select: { id: true, status: true, endedAt: true, organizationId: true },
  });
  if (!link) return semenNotFound('লিংক');
  if (link.endedAt) return { ok: true, value: { linkId: link.id } };
  await prisma.companyTechnicianLink.update({
    where: { id: link.id },
    data: { status: 'ENDED', endedAt: new Date(), endedBy: actor.id, endReason: parsed.data.reason },
  });
  await recordAdminAudit({
    actorUserId: actor.id,
    actorRole: actor.role,
    action: 'ADMIN_SEMEN_LINK_FORCE_ENDED',
    targetType: 'CompanyTechnicianLink',
    targetId: link.id,
    organizationId: link.organizationId,
    reason: parsed.data.reason,
    before: { status: link.status },
    after: { status: 'ENDED' },
    ...(request ? { request } : {}),
  });
  return { ok: true, value: { linkId: link.id } };
}

export async function adminLiveUsage(
  organizationId: string,
  filters: { from?: string; to?: string } = {},
): Promise<SvcOk<LiveUsagePage> | SvcFail> {
  const resolved = await scopedSemenAdmin(organizationId, '');
  if (!resolved.ok) return resolved;
  return liveUsage(resolved.scope, filters);
}

export async function adminAggregates(
  organizationId: string,
  filters: { month?: string } = {},
): Promise<SvcOk<AggregateUsagePage> | SvcFail> {
  const resolved = await scopedSemenAdmin(organizationId, '');
  if (!resolved.ok) return resolved;
  return aggregateUsage(resolved.scope, filters);
}

export async function adminAlerts(
  organizationId: string,
  filters: { state?: 'OPEN' | 'ACKNOWLEDGED' | 'RESOLVED' } = {},
): Promise<SvcOk<AdminAlertPage> | SvcFail> {
  const resolved = await scopedSemenAdmin(organizationId, '');
  if (!resolved.ok) return resolved;
  const listed = await listAlerts(resolved.scope, filters);
  if (!listed.ok) return listed;
  const sweep = await sweepAlerts(resolved.scope);
  return { ok: true, value: { ...listed.value, sweep, isolation: await isolationSummary(organizationId) } };
}

/**
 * Cross-tenant id probes from this company. `own*` answers 404 either way, so the only trace of somebody walking
 * another company's ids is the `semen:cross-tenant` row the scope helper writes; this is where it is surfaced.
 */
async function isolationSummary(organizationId: string): Promise<IsolationSummary> {
  const where = {
    organizationId,
    kind: 'DENIED' as const,
    dataset: CROSS_TENANT_DATASET,
    createdAt: { gte: new Date(Date.now() - 7 * 86_400_000) },
  };
  const prisma = getPrisma();
  const [probes, latest] = await Promise.all([
    prisma.portalAccessEvent.count({ where }),
    prisma.portalAccessEvent.findFirst({ where, orderBy: { createdAt: 'desc' }, select: { createdAt: true } }),
  ]);
  return { crossTenantProbes7d: probes, lastProbeAt: latest?.createdAt.toISOString() ?? null };
}

export interface AuditTrailPage {
  items: {
    id: string;
    actorUserId: string;
    actorRole: string;
    action: string;
    targetType: string;
    targetId: string | null;
    reason: string | null;
    createdAt: string;
  }[];
  total: number;
  page: number;
  pageSize: number;
}

/** Read-only, so it cannot fail: an organisation with no audit rows returns an empty page. */
export async function adminAuditTrail(organizationId: string, page = 1): Promise<SvcOk<AuditTrailPage>> {
  const prisma = getPrisma();
  const pageSize = 50;
  const where = { organizationId };
  const [rows, total] = await Promise.all([
    prisma.adminAuditEvent.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip: (Math.max(1, page) - 1) * pageSize,
      take: pageSize,
      select: {
        id: true,
        actorUserId: true,
        actorRole: true,
        action: true,
        targetType: true,
        targetId: true,
        reason: true,
        createdAt: true,
      },
    }),
    prisma.adminAuditEvent.count({ where }),
  ]);
  return {
    ok: true as const,
    value: {
      items: rows.map((r) => ({
        id: r.id,
        actorUserId: r.actorUserId,
        actorRole: r.actorRole,
        action: r.action,
        targetType: r.targetType,
        targetId: r.targetId,
        reason: r.reason,
        createdAt: r.createdAt.toISOString(),
      })),
      total,
      page: Math.max(1, page),
      pageSize,
    },
  };
}

/** Pending creates and pending edits in one queue, which is how an admin actually works through them. */
export async function adminPendingQueue(
  organizationId?: string,
): Promise<SvcOk<{ bulls: PendingQueueBull[]; batches: PendingQueueBatch[] }>> {
  const prisma = getPrisma();
  const [bulls, batches] = await Promise.all([
    prisma.semenBull.findMany({
      where: {
        status: 'PENDING_VERIFICATION',
        ...(organizationId ? { semenProvider: { is: { organization: { is: { id: organizationId } } } } } : {}),
      },
      orderBy: { createdAt: 'asc' },
      take: 100,
      select: { id: true, code: true, name: true, createdAt: true, semenProvider: { select: { id: true, name: true } } },
    }),
    prisma.semenBatch.findMany({
      where: {
        status: 'PENDING_VERIFICATION',
        ...(organizationId ? { semenProvider: { is: { organization: { is: { id: organizationId } } } } } : {}),
      },
      orderBy: { createdAt: 'asc' },
      take: 100,
      select: { id: true, batchNo: true, createdAt: true, semenProvider: { select: { id: true, name: true } } },
    }),
  ]);
  return {
    ok: true,
    value: {
      bulls: bulls.map((b) => ({
        bullId: b.id,
        code: b.code,
        name: b.name,
        providerId: b.semenProvider.id,
        providerName: b.semenProvider.name,
        createdAt: b.createdAt.toISOString(),
      })),
      batches: batches.map((b) => ({
        batchId: b.id,
        batchNo: b.batchNo,
        providerId: b.semenProvider.id,
        providerName: b.semenProvider.name,
        createdAt: b.createdAt.toISOString(),
      })),
    },
  };
}
