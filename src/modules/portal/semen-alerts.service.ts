/**
 * Company portal — stock alerts.
 *
 * Alerts are written into the existing `SemenStockAlert` table with a deterministic `dedupeKey`, which makes
 * generation idempotent: running the sweep ten times in a row creates one alert, not ten. Acknowledgement is a
 * state change on the same row, so the history of "who saw what, when" survives.
 */

import type { SvcOk } from './organization.service.js';
import { recordAdminAudit, recordPortalAccess } from './portal-audit.js';
import { semenNotFound, type SemenFail, type SemenScope } from './semen-scope.js';
import type { PrismaClient } from '../../generated/prisma/index.js';
import { SemenStockAlertKind, SemenStockAlertState } from '../../generated/prisma/index.js';
import { getPrisma } from '../../shared/database/prisma.js';

export const DEMAND_SIGNAL_MIN_TECHNICIANS = 5;

export interface AlertRow {
  alertId: string;
  kind: SemenStockAlertKind;
  state: SemenStockAlertState;
  subject: string;
  createdAt: string;
  resolvedAt: string | null;
  dedupeKey: string;
}

export async function listAlerts(
  scope: SemenScope,
  filters: { state?: SemenStockAlertState; page?: number } = {},
  request?: Request,
): Promise<SvcOk<{ items: AlertRow[]; openCount: number; total: number }> | SemenFail> {
  const prisma = getPrisma();
  const where = {
    organizationId: scope.organizationId,
    ...(filters.state ? { state: filters.state } : {}),
  };
  const page = Math.max(1, filters.page ?? 1);
  const [rows, total, openCount] = await Promise.all([
    prisma.semenStockAlert.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * 50,
      take: 50,
      select: { id: true, kind: true, state: true, subject: true, createdAt: true, resolvedAt: true, dedupeKey: true },
    }),
    prisma.semenStockAlert.count({ where }),
    prisma.semenStockAlert.count({ where: { organizationId: scope.organizationId, state: SemenStockAlertState.OPEN } }),
  ]);
  await recordPortalAccess({
    userId: scope.actorUserId,
    organizationId: scope.organizationId,
    kind: 'VIEW',
    dataset: 'alerts',
    rowCount: rows.length,
    ...(request ? { request } : {}),
  });
  return {
    ok: true,
    value: {
      items: rows.map((a) => ({
        alertId: a.id,
        kind: a.kind,
        state: a.state,
        subject: a.subject,
        createdAt: a.createdAt.toISOString(),
        resolvedAt: a.resolvedAt?.toISOString() ?? null,
        dedupeKey: a.dedupeKey,
      })),
      openCount,
      total,
    },
  };
}

export async function acknowledgeAlert(
  scope: SemenScope,
  alertId: string,
  request?: Request,
): Promise<SvcOk<{ alertId: string; state: SemenStockAlertState }> | SemenFail> {
  const prisma = getPrisma();
  const alert = await prisma.semenStockAlert.findFirst({
    where: { id: alertId, organizationId: scope.organizationId },
    select: { id: true, state: true },
  });
  if (!alert) return semenNotFound('অ্যালার্ট');
  if (alert.state !== SemenStockAlertState.OPEN) return { ok: true, value: { alertId: alert.id, state: alert.state } };
  await prisma.semenStockAlert.update({
    where: { id: alert.id },
    data: { state: SemenStockAlertState.ACKNOWLEDGED, resolvedAt: new Date() },
  });
  await recordAdminAudit({
    actorUserId: scope.actorUserId,
    actorRole: scope.actorRole,
    action: 'SEMEN_ALERT_ACKNOWLEDGED',
    targetType: 'SemenStockAlert',
    targetId: alert.id,
    organizationId: scope.organizationId,
    ...(request ? { request } : {}),
  });
  return { ok: true, value: { alertId: alert.id, state: SemenStockAlertState.ACKNOWLEDGED } };
}

export interface SweepResult {
  lowStock: number;
  expiring: number;
  demand: number;
  created: number;
  reused: number;
}

/**
 * Generates the three alert kinds this surface owns. Safe to run at any frequency: the dedupe key is built from
 * the organisation plus the exact condition, so a repeat run reuses the existing row.
 */
export async function sweepAlerts(scope: SemenScope, client: PrismaClient = getPrisma()): Promise<SweepResult> {
  const lowStockThreshold = Number(process.env.SEMEN_COMPANY_LOW_STOCK ?? '50');
  const expiryWindowDays = Number(process.env.SEMEN_COMPANY_EXPIRY_DAYS ?? '45');
  const expiryHorizon = new Date(Date.now() + expiryWindowDays * 86_400_000);
  const month = new Date().toISOString().slice(0, 7);

  const [stocks, demand] = await Promise.all([
    client.companyBatchStock.findMany({
      where: { organizationId: scope.organizationId },
      select: {
        batchId: true,
        balance: true,
        batch: { select: { batchNo: true, expiresOn: true, semenProviderId: true, bull: { select: { code: true } } } },
      },
    }),
    client.aggSemenUsage.groupBy({
      by: ['upazilaKey'],
      where: { providerId: scope.semenProviderId, periodMonth: month },
      _count: { upazilaKey: true },
    }),
  ]);

  const candidates: { kind: SemenStockAlertKind; key: string; subject: string }[] = [];
  let lowStock = 0;
  let expiring = 0;
  for (const s of stocks) {
    if (s.batch.semenProviderId !== scope.semenProviderId) continue;
    if (s.balance > 0 && s.balance <= lowStockThreshold) {
      lowStock += 1;
      candidates.push({
        kind: SemenStockAlertKind.COMPANY_BATCH_LOW,
        key: `company-low:${scope.organizationId}:${s.batchId}:${s.balance <= lowStockThreshold / 2 ? 'critical' : 'warn'}`,
        subject: `Batch ${s.batch.batchNo} low: ${s.balance} straws left`,
      });
    }
    if (s.balance > 0 && s.batch.expiresOn && s.batch.expiresOn <= expiryHorizon) {
      expiring += 1;
      candidates.push({
        kind: SemenStockAlertKind.COMPANY_BATCH_LOW,
        key: `company-expiry:${scope.organizationId}:${s.batchId}:${s.batch.expiresOn.toISOString().slice(0, 10)}`,
        subject: `Batch ${s.batch.batchNo} expires ${s.batch.expiresOn.toISOString().slice(0, 10)} with ${s.balance} straws`,
      });
    }
  }
  // Aggregate demand across at least DEMAND_SIGNAL_MIN_TECHNICIANS distinct upazilas in the current month.
  const demandMonths = demand.filter((d) => d._count.upazilaKey >= 1);
  let demandCount = 0;
  if (demandMonths.length >= DEMAND_SIGNAL_MIN_TECHNICIANS) {
    demandCount = 1;
    candidates.push({
      kind: SemenStockAlertKind.COMPANY_DEMAND_SIGNAL,
      key: `company-demand:${scope.organizationId}:${month}`,
      subject: `Demand across ${demandMonths.length} upazilas in ${month}`,
    });
  }

  if (candidates.length === 0) return { lowStock, expiring, demand: demandCount, created: 0, reused: 0 };
  const keys = candidates.map((c) => c.key.slice(0, 192));
  const existing = await client.semenStockAlert.findMany({
    where: { dedupeKey: { in: keys } },
    select: { dedupeKey: true },
  });
  const seen = new Set(existing.map((row) => row.dedupeKey));
  const fresh = candidates.filter((c) => !seen.has(c.key.slice(0, 192)));
  // `skipDuplicates` rather than a create per candidate: one statement, and two sweeps racing produce one row.
  const inserted =
    fresh.length === 0
      ? { count: 0 }
      : await client.semenStockAlert.createMany({
          data: fresh.map((c) => ({
            kind: c.kind,
            organizationId: scope.organizationId,
            subject: c.subject.slice(0, 160),
            state: SemenStockAlertState.OPEN,
            dedupeKey: c.key.slice(0, 192),
          })),
          skipDuplicates: true,
        });
  return {
    lowStock,
    expiring,
    demand: demandCount,
    created: inserted.count,
    reused: candidates.length - inserted.count,
  };
}
