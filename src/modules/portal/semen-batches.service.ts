/**
 * Company portal — semen batches and what was produced from each bull.
 *
 * The production figure is read from the central-stock ledger (`PRODUCED` movements), never from a counter:
 * a company that fumbles an entry can correct the ledger, and the monthly summary follows automatically.
 */

import type { SvcFail, SvcOk } from './organization.service.js';
import { recordPortalAccess } from './portal-audit.js';
import { batchProposalSchema, changeReasonSchema, submitChange, toBatchPatch } from './semen-changes.service.js';
import { batchWhere, noteMissedLookup, ownBatch, semenFail, semenNotFound, type SemenFail, type SemenScope } from './semen-scope.js';
import { SemenBatchStatus } from '../../generated/prisma/index.js';
import { getPrisma } from '../../shared/database/prisma.js';

const fail = semenFail;

export interface BatchListRow {
  batchId: string;
  batchNo: string;
  bullId: string | null;
  bullCode: string | null;
  producedOn: string | null;
  expiresOn: string | null;
  strawsTotal: number | null;
  producedTotal: number;
  balance: number;
  status: SemenBatchStatus;
  origin: string;
}

export async function listBatches(
  scope: SemenScope,
  filters: { status?: SemenBatchStatus; bullId?: string; page?: number } = {},
): Promise<SvcOk<{ items: BatchListRow[]; total: number; page: number; pageSize: number }> | SvcFail> {
  const prisma = getPrisma();
  const page = Math.max(1, filters.page ?? 1);
  const pageSize = 50;
  const where = {
    ...batchWhere(scope),
    ...(filters.status ? { status: filters.status } : {}),
    ...(filters.bullId ? { bullId: filters.bullId } : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.semenBatch.findMany({
      where,
      orderBy: [{ producedOn: 'desc' }, { batchNo: 'asc' }],
      skip: (page - 1) * pageSize,
      take: pageSize,
      select: {
        id: true,
        batchNo: true,
        bullId: true,
        producedOn: true,
        expiresOn: true,
        strawsTotal: true,
        status: true,
        origin: true,
        bull: { select: { code: true } },
        companyBatchStocks: { where: { organizationId: scope.organizationId }, select: { balance: true } },
      },
    }),
    prisma.semenBatch.count({ where }),
  ]);
  const produced = await prisma.companyStockMovement.groupBy({
    by: ['batchId'],
    where: { organizationId: scope.organizationId, type: 'PRODUCED', batchId: { in: rows.map((r) => r.id) } },
    _sum: { quantityDelta: true },
  });
  const producedByBatch = new Map(produced.map((p) => [p.batchId, p._sum.quantityDelta ?? 0]));
  return {
    ok: true,
    value: {
      items: rows.map((b) => ({
        batchId: b.id,
        batchNo: b.batchNo,
        bullId: b.bullId,
        bullCode: b.bull?.code ?? null,
        producedOn: b.producedOn?.toISOString() ?? null,
        expiresOn: b.expiresOn?.toISOString() ?? null,
        strawsTotal: b.strawsTotal,
        producedTotal: producedByBatch.get(b.id) ?? 0,
        balance: b.companyBatchStocks.reduce((s, st) => s + st.balance, 0),
        status: b.status,
        origin: b.origin,
      })),
      total,
      page,
      pageSize,
    },
  };
}

export type BatchDetail = BatchListRow & {
  motilityPostThaw: number | null;
  storageNote: string | null;
  verifiedAt: string | null;
  rejectReason: string | null;
  pendingChangeId: string | null;
  recentMovements: { movementId: string; type: string; quantityDelta: number; balanceAfter: number; reason: string; createdAt: string }[];
};

export async function getBatch(
  scope: SemenScope,
  batchId: string,
  request?: Request,
): Promise<SvcOk<BatchDetail> | SemenFail> {
  const prisma = getPrisma();
  const batch = await prisma.semenBatch.findFirst({
    where: { id: batchId, ...batchWhere(scope) },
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
      verifiedAt: true,
      rejectReason: true,
      bull: { select: { code: true } },
      companyBatchStocks: { where: { organizationId: scope.organizationId }, select: { balance: true } },
    },
  });
  if (!batch) {
    await noteMissedLookup(scope, 'semenBatch', batchId);
    return semenNotFound('ব্যাচ');
  }
  const [produced, pending, movements] = await Promise.all([
    prisma.companyStockMovement.aggregate({
      where: { organizationId: scope.organizationId, batchId, type: 'PRODUCED' },
      _sum: { quantityDelta: true },
    }),
    prisma.semenChangeRequest.findFirst({
      where: { organizationId: scope.organizationId, targetType: 'BATCH', targetId: batchId, status: 'PENDING' },
      select: { id: true },
    }),
    prisma.companyStockMovement.findMany({
      where: { organizationId: scope.organizationId, batchId },
      orderBy: { createdAt: 'desc' },
      take: 25,
      select: { id: true, type: true, quantityDelta: true, balanceAfter: true, reason: true, createdAt: true },
    }),
  ]);
  await recordPortalAccess({
    userId: scope.actorUserId,
    organizationId: scope.organizationId,
    kind: 'VIEW',
    dataset: 'batches',
    rowCount: 1,
    ...(request ? { request } : {}),
  });
  return {
    ok: true,
    value: {
      batchId: batch.id,
      batchNo: batch.batchNo,
      bullId: batch.bullId,
      bullCode: batch.bull?.code ?? null,
      producedOn: batch.producedOn?.toISOString() ?? null,
      expiresOn: batch.expiresOn?.toISOString() ?? null,
      strawsTotal: batch.strawsTotal,
      producedTotal: produced._sum.quantityDelta ?? 0,
      balance: batch.companyBatchStocks.reduce((s, st) => s + st.balance, 0),
      status: batch.status,
      origin: batch.origin,
      motilityPostThaw: batch.motilityPostThaw,
      storageNote: batch.storageNote,
      verifiedAt: batch.verifiedAt?.toISOString() ?? null,
      rejectReason: batch.rejectReason,
      pendingChangeId: pending?.id ?? null,
      recentMovements: movements.map((m) => ({
        movementId: m.id,
        type: m.type,
        quantityDelta: m.quantityDelta,
        balanceAfter: m.balanceAfter,
        reason: m.reason,
        createdAt: m.createdAt.toISOString(),
      })),
    },
  };
}

/** Corrects a batch that has not been verified yet. */
export async function correctPendingBatch(
  scope: SemenScope,
  batchId: string,
  input: unknown,
  request?: Request,
): Promise<SvcOk<{ batchId: string }> | SvcFail> {
  const parsed = batchProposalSchema.safeParse(input);
  if (!parsed.success) return fail(422, 'INVALID_INPUT', parsed.error.issues[0]?.message ?? 'ব্যাচের তথ্য সঠিক নয়।');
  const batch = await ownBatch(scope, batchId);
  if (!batch) return semenNotFound('ব্যাচ');
  if (batch.status !== SemenBatchStatus.PENDING_VERIFICATION) {
    return fail(409, 'REVIEW_REQUIRED', 'অনুমোদিত ব্যাচের তথ্য পরিবর্তনের জন্য অনুমোদন লাগবে।');
  }
  if (parsed.data.bullId) {
    const bull = await getPrisma().semenBull.findFirst({
      where: { id: parsed.data.bullId, semenProviderId: scope.semenProviderId },
      select: { id: true },
    });
    if (!bull) return semenNotFound('ষাঁড়');
  }
  const patch = toBatchPatch(parsed.data);
  if (Object.keys(patch).length === 0) return fail(422, 'NOTHING_TO_CHANGE', 'পরিবর্তন করার কিছু নেই।');
  await getPrisma().semenBatch.update({ where: { id: batchId }, data: patch });
  await recordPortalAccess({
    userId: scope.actorUserId,
    organizationId: scope.organizationId,
    kind: 'VIEW',
    dataset: 'batches',
    rowCount: 1,
    ...(request ? { request } : {}),
  });
  return { ok: true, value: { batchId } };
}

export async function proposeBatchUpdate(
  scope: SemenScope,
  batchId: string,
  input: unknown,
  request?: Request,
): Promise<SvcOk<{ changeId: string }> | SvcFail> {
  const parsed = batchProposalSchema.extend({ reason: changeReasonSchema }).safeParse(input);
  if (!parsed.success) return fail(422, 'INVALID_INPUT', parsed.error.issues[0]?.message ?? 'ব্যাচের তথ্য সঠিক নয়।');
  const { reason, ...proposed } = parsed.data;
  if (proposed.bullId) {
    const bull = await getPrisma().semenBull.findFirst({
      where: { id: proposed.bullId, semenProviderId: scope.semenProviderId },
      select: { id: true },
    });
    if (!bull) return semenNotFound('ষাঁড়');
  }
  const before = await getPrisma().semenBatch.findFirst({
    where: { id: batchId, ...batchWhere(scope) },
    select: { batchNo: true, bullId: true, producedOn: true, expiresOn: true, strawsTotal: true, motilityPostThaw: true, storageNote: true },
  });
  if (!before) return semenNotFound('ব্যাচ');
  const patch = toBatchPatch(proposed);
  if (Object.keys(patch).length === 0) return fail(422, 'NOTHING_TO_CHANGE', 'পরিবর্তন করার কিছু নেই।');
  return submitChange(
    scope,
    { targetType: 'BATCH', targetId: batchId, reviewKind: 'UPDATE', proposed: { ...patch }, before: { ...before }, reason },
    request,
  );
}

export interface ProductionMonth {
  month: string;
  total: number;
  byBull: { bullId: string | null; bullCode: string | null; straws: number; batches: number }[];
}

/** Month × bull production for the last `months` closed months plus the current one. */
export async function productionSummary(
  scope: SemenScope,
  months = 6,
): Promise<SvcOk<{ months: ProductionMonth[] }> | SvcFail> {
  const bounded = Math.min(Math.max(months, 1), 24);
  const since = new Date();
  since.setUTCDate(1);
  since.setUTCHours(0, 0, 0, 0);
  since.setUTCMonth(since.getUTCMonth() - (bounded - 1));
  const rows = await getPrisma().companyStockMovement.findMany({
    where: { organizationId: scope.organizationId, type: 'PRODUCED', createdAt: { gte: since } },
    select: { batchId: true, quantityDelta: true, createdAt: true, batch: { select: { bullId: true, bull: { select: { code: true } } } } },
  });
  const buckets = new Map<string, Map<string, { bullId: string | null; bullCode: string | null; straws: number; batches: Set<string> }>>();
  for (let i = 0; i < bounded; i += 1) {
    const d = new Date(Date.UTC(since.getUTCFullYear(), since.getUTCMonth() + i, 1));
    buckets.set(d.toISOString().slice(0, 7), new Map());
  }
  for (const row of rows) {
    const key = row.createdAt.toISOString().slice(0, 7);
    const bucket = buckets.get(key);
    if (!bucket) continue;
    const bullId = row.batch.bullId;
    const mapKey = bullId ?? '__unassigned__';
    const entry = bucket.get(mapKey) ?? { bullId, bullCode: row.batch.bull?.code ?? null, straws: 0, batches: new Set<string>() };
    entry.straws += row.quantityDelta;
    entry.batches.add(row.batchId);
    bucket.set(mapKey, entry);
  }
  return {
    ok: true,
    value: {
      months: [...buckets.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([month, bucket]) => ({
          month,
          total: [...bucket.values()].reduce((s, e) => s + e.straws, 0),
          byBull: [...bucket.values()]
            .map((e) => ({ bullId: e.bullId, bullCode: e.bullCode, straws: e.straws, batches: e.batches.size }))
            .sort((a, b) => b.straws - a.straws),
        })),
    },
  };
}
