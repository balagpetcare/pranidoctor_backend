/**
 * Company portal — live usage of the company's straws in the field.
 *
 * Two data sets with two different privacy contracts:
 *
 *   linked technicians   one row per insemination: date, area, breed, bull, batch, straws, pregnancy result.
 *                        The farmer is never named — not the name, not the phone, not the animal id.
 *   unlinked technicians aggregated monthly counts from `AggSemenUsage`, suppressed at MIN_CELL with
 *                        complementary suppression, so a company can see demand without seeing a person.
 *
 * The company parts (provider, bull, batch) are the company's own records; the farmer parts simply never leave
 * the backend.
 */
import { applyMinCell, safeTotal } from './aggregate-privacy.js';
import type { SvcOk } from './organization.service.js';
import { recordPortalAccess } from './portal-audit.js';
import { semenFail, type SemenFail, type SemenScope } from './semen-scope.js';
import type { Prisma } from '../../generated/prisma/index.js';
import { getPrisma } from '../../shared/database/prisma.js';

const fail = semenFail;

export const LIVE_USAGE_MAX_ROWS = 200;
export const LIVE_USAGE_MAX_DAYS = 92;

export interface LiveUsageRow {
  serviceDate: string;
  upazila: string | null;
  breed: string | null;
  bullCode: string | null;
  batchNo: string | null;
  straws: number;
  pregnancy: 'CONFIRMED' | 'NOT_PREGNANT' | 'UNKNOWN';
  technicianName: string | null;
}

function clampRange(from: string | undefined, to: string | undefined): { from: Date; to: Date } {
  const now = new Date();
  const end = to ? new Date(to) : now;
  const start = from ? new Date(from) : new Date(end.getTime() - 30 * 86_400_000);
  const boundedStart = start.getTime() < end.getTime() - LIVE_USAGE_MAX_DAYS * 86_400_000
    ? new Date(end.getTime() - LIVE_USAGE_MAX_DAYS * 86_400_000)
    : start;
  return { from: boundedStart, to: end };
}

export async function liveUsage(
  scope: SemenScope,
  filters: { from?: string; to?: string } = {},
  request?: Request,
): Promise<SvcOk<{ rows: LiveUsageRow[]; total: number; truncated: boolean; from: string; to: string }> | SemenFail> {
  const { from, to } = clampRange(filters.from, filters.to);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) {
    return fail(422, 'INVALID_DATE', 'তারিখ সঠিক নয়।');
  }
  const prisma = getPrisma();
  const where: Prisma.AiServiceRecordWhereInput = {
    semenProviderId: scope.semenProviderId,
    serviceDate: { gte: from, lte: to },
    // The link is the permission slip: no active link, no row.
    technicianProfile: { companyLinks: { some: { organizationId: scope.organizationId, status: 'ACTIVE' } } },
  };
  const [rows, total] = await Promise.all([
    prisma.aiServiceRecord.findMany({
      where,
      orderBy: { serviceDate: 'desc' },
      take: LIVE_USAGE_MAX_ROWS,
      select: {
        serviceDate: true,
        breedOrSemenType: true,
        strawCount: true,
        semenBullId: true,
        technicianProfile: { select: { displayName: true, upazila: true } },
        semenBatchRef: { select: { batchNo: true } },
        pregnancyChecks: { orderBy: { checkedOn: 'desc' }, take: 1, select: { result: true } },
      },
    }),
    prisma.aiServiceRecord.count({ where }),
  ]);
  // `AiServiceRecord.semenBullId` carries no relation, so the codes are resolved in one extra query. Bounded by the
  // page of rows above, and scoped to this provider so a foreign id can never leak another company's code.
  const bullIds = [...new Set(rows.map((r) => r.semenBullId).filter((id): id is string => Boolean(id)))];
  const bullCodes = new Map(
    bullIds.length === 0
      ? []
      : (
          await prisma.semenBull.findMany({
            where: { id: { in: bullIds }, semenProviderId: scope.semenProviderId },
            select: { id: true, code: true },
          })
        ).map((b) => [b.id, b.code] as const),
  );
  await recordPortalAccess({
    userId: scope.actorUserId,
    organizationId: scope.organizationId,
    kind: 'VIEW',
    dataset: 'live-usage',
    rowCount: rows.length,
    ...(request ? { request } : {}),
  });
  return {
    ok: true,
    value: {
      rows: rows.map((r) => {
        const result = r.pregnancyChecks[0]?.result;
        return {
          serviceDate: r.serviceDate.toISOString().slice(0, 10),
          upazila: r.technicianProfile.upazila,
          breed: r.breedOrSemenType,
          bullCode: r.semenBullId ? (bullCodes.get(r.semenBullId) ?? null) : null,
          batchNo: r.semenBatchRef?.batchNo ?? null,
          straws: r.strawCount ?? 1,
          pregnancy: result === 'CONFIRMED' || result === 'NOT_PREGNANT' ? result : 'UNKNOWN',
          technicianName: r.technicianProfile.displayName,
        };
      }),
      total,
      truncated: total > rows.length,
      from: from.toISOString(),
      to: to.toISOString(),
    },
  };
}

export interface AggregateUsageRow {
  periodMonth: string;
  upazilaKey: string;
  breedKey: string;
  bullId: string;
  serviceCount: number | null;
  suppressed: boolean;
}

/**
 * Aggregate-only view: every technician, linked or not, never an individual row. Cell suppression and the
 * complementary rule come from `aggregate-privacy.ts`, the same helper the other portal aggregates use.
 */
export async function aggregateUsage(
  scope: SemenScope,
  filters: { month?: string } = {},
  request?: Request,
): Promise<SvcOk<{ rows: AggregateUsageRow[]; total: number | null; month: string | null }> | SemenFail> {
  const month = filters.month && /^\d{4}-\d{2}$/.test(filters.month) ? filters.month : null;
  const prisma = getPrisma();
  const rows = await prisma.aggSemenUsage.findMany({
    where: { providerId: scope.semenProviderId, ...(month ? { periodMonth: month } : {}) },
    orderBy: [{ periodMonth: 'desc' }, { verifiedServiceCount: 'desc' }],
    take: 500,
    select: { periodMonth: true, upazilaKey: true, breedKey: true, bullId: true, verifiedServiceCount: true },
  });
  const cells = rows.map((r) => ({ key: `${r.periodMonth}|${r.upazilaKey}|${r.breedKey}|${r.bullId}`, count: r.verifiedServiceCount }));
  const suppressed = applyMinCell(cells);
  await recordPortalAccess({
    userId: scope.actorUserId,
    organizationId: scope.organizationId,
    kind: 'VIEW',
    dataset: 'aggregate-usage',
    rowCount: rows.length,
    ...(request ? { request } : {}),
  });
  return {
    ok: true,
    value: {
      rows: rows.map((r, i) => ({
        periodMonth: r.periodMonth,
        upazilaKey: r.upazilaKey,
        breedKey: r.breedKey,
        bullId: r.bullId,
        serviceCount: suppressed[i]?.count ?? null,
        suppressed: suppressed[i]?.suppressed ?? false,
      })),
      total: safeTotal(cells),
      month,
    },
  };
}
