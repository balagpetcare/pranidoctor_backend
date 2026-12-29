/**
 * Company portal — central stock for one semen company.
 *
 * The balance is a cache; the ledger is the truth. Both live in one table pair that only this service writes:
 *
 *   CompanyBatchStock      running balance per batch, locked with `SELECT … FOR UPDATE` for every movement
 *   CompanyStockMovement   append-only ledger, protected by a database trigger and CHECK constraints
 *
 * Guarantees this module is responsible for, each covered by a test on the disposable database:
 *   - a movement never takes a balance below zero, even when many requests arrive at once,
 *   - the same `idempotencyKey` creates exactly one movement and replays its result,
 *   - a changed payload under a reused key is a conflict, never a second movement,
 *   - `balanceAfter` always equals the balance right after the movement,
 *   - no code path updates or deletes a ledger row.
 */
import { z } from 'zod';


import type { AdminActor, SvcOk } from './organization.service.js';
import { recordAdminAudit, recordPortalAccess } from './portal-audit.js';
import { ownBatch, semenFail, semenNotFound, type SemenFail, type SemenScope } from './semen-scope.js';
import type { PrismaClient } from '../../generated/prisma/index.js';
import { CompanyStockMovementType, Prisma } from '../../generated/prisma/index.js';
import { getPrisma } from '../../shared/database/prisma.js';

const fail = semenFail;

export interface CompanyStockResult {
  movementId: string;
  organizationId: string;
  batchId: string;
  type: CompanyStockMovementType;
  quantityDelta: number;
  balanceAfter: number;
  replayed: boolean;
}

const reasonSchema = z.string().trim().min(10).max(500);
const shortReasonSchema = z.string().trim().min(3).max(500);

export const productionBodySchema = z
  .object({
    batchId: z.string().trim().min(1).max(64),
    straws: z.number().int().min(1).max(1_000_000),
    reason: shortReasonSchema,
    idempotencyKey: z.string().trim().min(8).max(128),
  })
  .strict();

export const issueBodySchema = z
  .object({
    batchId: z.string().trim().min(1).max(64),
    straws: z.number().int().min(1).max(1_000_000),
    reason: shortReasonSchema,
    referenceType: z.string().trim().max(48).optional(),
    referenceId: z.string().trim().max(96).optional(),
    idempotencyKey: z.string().trim().min(8).max(128),
  })
  .strict();

export const correctionBodySchema = z
  .object({
    batchId: z.string().trim().min(1).max(64),
    straws: z.number().int().min(1).max(1_000_000),
    direction: z.enum(['IN', 'OUT']),
    reason: reasonSchema,
    idempotencyKey: z.string().trim().min(8).max(128),
  })
  .strict();

export const writeOffBodySchema = z
  .object({
    batchId: z.string().trim().min(1).max(64),
    straws: z.number().int().min(1).max(1_000_000),
    kind: z.enum(['EXPIRED', 'DAMAGED']),
    reason: reasonSchema,
    idempotencyKey: z.string().trim().min(8).max(128),
  })
  .strict();

/** The sign each movement type must carry. The database repeats this as a CHECK constraint. */
function deltaFor(type: CompanyStockMovementType, quantity: number, direction?: 'IN' | 'OUT'): number {
  switch (type) {
    case CompanyStockMovementType.PRODUCED:
    case CompanyStockMovementType.RECEIVED_BACK:
      return Math.abs(quantity);
    case CompanyStockMovementType.ISSUED_TO_TECHNICIAN:
    case CompanyStockMovementType.WRITEOFF_EXPIRED:
    case CompanyStockMovementType.WRITEOFF_DAMAGED:
      return -Math.abs(quantity);
    case CompanyStockMovementType.CORRECTION:
      return direction === 'IN' ? Math.abs(quantity) : -Math.abs(quantity);
  }
}

interface MovementInput {
  batchId: string;
  type: CompanyStockMovementType;
  quantity: number;
  direction?: 'IN' | 'OUT';
  reason: string;
  referenceType?: string;
  referenceId?: string;
  idempotencyKey: string;
}

interface LockRow { id: string; balance: number }

const movementSelect = {
  id: true,
  organizationId: true,
  batchId: true,
  type: true,
  quantityDelta: true,
  balanceAfter: true,
} as const;

/**
 * The single write path. `client` is injectable so the technician-link flow can post the company leg and the
 * technician leg inside one database transaction.
 */
export async function applyCompanyMovement(
  scope: SemenScope,
  input: MovementInput,
  client: PrismaClient = getPrisma(),
): Promise<SvcOk<CompanyStockResult> | SemenFail> {
  try {
    return await client.$transaction((tx) => applyCompanyMovementTx(tx, scope, input), {
      isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
    });
  } catch (e) {
    // Two identical requests can both pass the replay check and then race on the insert. The unique key settles
    // it: the loser re-reads and reports the winner's movement, which is what the caller asked for anyway.
    if (isUniqueViolation(e)) return replayExisting(scope, input, client);
    throw e;
  }
}

const isUniqueViolation = (e: unknown): boolean =>
  e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';

interface ExistingMovement {
  id: string;
  organizationId: string;
  batchId: string;
  type: CompanyStockMovementType;
  quantityDelta: number;
  balanceAfter: number;
  reason: string;
}

const replaySelect = { ...movementSelect, reason: true } as const;

/**
 * One idempotency key belongs to one movement. The same request replays it; a different request wearing the same
 * key is a client bug and gets a 409 rather than a silently different balance.
 */
function compareAndReplay(
  scope: SemenScope,
  input: MovementInput,
  existing: ExistingMovement,
): SvcOk<CompanyStockResult> | SemenFail {
  if (
    existing.organizationId !== scope.organizationId ||
    existing.batchId !== input.batchId ||
    existing.type !== input.type ||
    existing.quantityDelta !== deltaFor(input.type, input.quantity, input.direction) ||
    existing.reason !== input.reason
  ) {
    return fail(409, 'IDEMPOTENCY_CONFLICT', 'এই কী অন্য একটি লেনদেনে ব্যবহৃত হয়েছে।');
  }
  return {
    ok: true as const,
    value: {
      movementId: existing.id,
      organizationId: existing.organizationId,
      batchId: existing.batchId,
      type: existing.type,
      quantityDelta: existing.quantityDelta,
      balanceAfter: existing.balanceAfter,
      replayed: true,
    },
  };
}

/** Reads back a movement that already holds this idempotency key, or refuses it as a conflict. */
async function replayExisting(
  scope: SemenScope,
  input: MovementInput,
  client: PrismaClient | Prisma.TransactionClient = getPrisma(),
): Promise<SvcOk<CompanyStockResult> | SemenFail> {
  const existing = await client.companyStockMovement.findUnique({
    where: { idempotencyKey: input.idempotencyKey },
    select: replaySelect,
  });
  if (!existing) return fail(409, 'CONCURRENT_MOVEMENT', 'একই সময়ে অন্য একটি লেনদেন চলছিল। আবার চেষ্টা করুন।');
  return compareAndReplay(scope, input, existing);
}

/**
 * The movement itself, without opening a transaction. Exported so the technician-issue flow can post the company
 * leg and the technician leg atomically — the same code path, one transaction.
 */
export async function applyCompanyMovementTx(
  tx: Prisma.TransactionClient,
  scope: SemenScope,
  input: MovementInput,
): Promise<SvcOk<CompanyStockResult> | SemenFail> {
  const delta = deltaFor(input.type, input.quantity, input.direction);

  const existing = await tx.companyStockMovement.findUnique({
    where: { idempotencyKey: input.idempotencyKey },
    select: replaySelect,
  });
  if (existing) return compareAndReplay(scope, input, existing);

  // Create the balance row at zero if this is the batch's first movement, then lock it. The insert is
  // conflict-tolerant so two first movements cannot race each other into a unique violation.
  await tx.$executeRaw(
    Prisma.sql`INSERT INTO "CompanyBatchStock" ("id", "organizationId", "batchId", "balance", "updatedAt")
               VALUES (gen_random_uuid()::text, ${scope.organizationId}, ${input.batchId}, 0, NOW())
               ON CONFLICT ("organizationId", "batchId") DO NOTHING`,
  );
  const locked = await tx.$queryRaw<LockRow[]>(
    Prisma.sql`SELECT "id", "balance" FROM "CompanyBatchStock"
               WHERE "organizationId" = ${scope.organizationId} AND "batchId" = ${input.batchId}
               FOR UPDATE`,
  );
  const row = locked[0];
  if (!row) return fail(404, 'NOT_FOUND', 'স্টক সারি পাওয়া যায়নি।');

  const nextBalance = row.balance + delta;
  if (nextBalance < 0) {
    return fail(409, 'INSUFFICIENT_CENTRAL_STOCK', `কেন্দ্রীয় স্টকে যথেষ্ট স্ট্র আছে কি না দেখুন। বর্তমান ব্যালেন্স: ${row.balance}।`);
  }
  await tx.companyBatchStock.update({ where: { id: row.id }, data: { balance: nextBalance } });
  const movement = await tx.companyStockMovement.create({
    data: {
      organizationId: scope.organizationId,
      batchId: input.batchId,
      stockId: row.id,
      type: input.type,
      quantityDelta: delta,
      balanceAfter: nextBalance,
      reason: input.reason,
      actorUserId: scope.actorUserId,
      actorRole: scope.actorRole.slice(0, 32),
      referenceType: input.referenceType ?? null,
      referenceId: input.referenceId ?? null,
      idempotencyKey: input.idempotencyKey,
    },
    select: movementSelect,
  });
  return {
    ok: true as const,
    value: {
      movementId: movement.id,
      organizationId: movement.organizationId,
      batchId: movement.batchId,
      type: movement.type,
      quantityDelta: movement.quantityDelta,
      balanceAfter: movement.balanceAfter,
      replayed: false,
    },
  };
}

async function guardBatch(scope: SemenScope, batchId: string): Promise<SemenFail | null> {
  const batch = await ownBatch(scope, batchId);
  if (!batch) return semenNotFound('ব্যাচ');
  return null;
}

export async function recordProduction(
  scope: SemenScope,
  input: unknown,
  request?: Request,
): Promise<SvcOk<CompanyStockResult> | SemenFail> {
  const parsed = productionBodySchema.safeParse(input);
  if (!parsed.success) return fail(422, 'INVALID_INPUT', parsed.error.issues[0]?.message ?? 'তথ্য সঠিক নয়।');
  const missing = await guardBatch(scope, parsed.data.batchId);
  if (missing) return missing;
  const result = await applyCompanyMovement(scope, {
    batchId: parsed.data.batchId,
    type: CompanyStockMovementType.PRODUCED,
    quantity: parsed.data.straws,
    reason: parsed.data.reason,
    idempotencyKey: parsed.data.idempotencyKey,
  });
  if (!result.ok) return result;
  await recordPortalAccess({
    userId: scope.actorUserId,
    organizationId: scope.organizationId,
    kind: 'VIEW',
    dataset: 'stock',
    rowCount: 1,
    ...(request ? { request } : {}),
  });
  return result;
}

export async function recordIssueToTechnician(
  scope: SemenScope,
  input: unknown,
): Promise<SvcOk<CompanyStockResult> | SemenFail> {
  const parsed = issueBodySchema.safeParse(input);
  if (!parsed.success) return fail(422, 'INVALID_INPUT', parsed.error.issues[0]?.message ?? 'তথ্য সঠিক নয়।');
  const missing = await guardBatch(scope, parsed.data.batchId);
  if (missing) return missing;
  return applyCompanyMovement(scope, {
    batchId: parsed.data.batchId,
    type: CompanyStockMovementType.ISSUED_TO_TECHNICIAN,
    quantity: parsed.data.straws,
    reason: parsed.data.reason,
    ...(parsed.data.referenceType ? { referenceType: parsed.data.referenceType } : {}),
    ...(parsed.data.referenceId ? { referenceId: parsed.data.referenceId } : {}),
    idempotencyKey: parsed.data.idempotencyKey,
  });
}

/** Stock coming back from a technician (unused straws). Positive, always tied to an issue. */
export async function recordReturnFromTechnician(
  scope: SemenScope,
  input: { batchId: string; straws: number; reason: string; referenceId: string; idempotencyKey: string },
): Promise<SvcOk<CompanyStockResult> | SemenFail> {
  const missing = await guardBatch(scope, input.batchId);
  if (missing) return missing;
  return applyCompanyMovement(scope, {
    batchId: input.batchId,
    type: CompanyStockMovementType.RECEIVED_BACK,
    quantity: input.straws,
    reason: input.reason,
    referenceType: 'STOCK_ISSUE',
    referenceId: input.referenceId,
    idempotencyKey: input.idempotencyKey,
  });
}

/**
 * Correction and write-off are the two actions that destroy or resurrect stock, so they always need a real
 * reason and a fresh OTP (checked by the route). The reason lives on the ledger row forever.
 */
export async function correctStock(
  scope: SemenScope,
  input: unknown,
  request?: Request,
): Promise<SvcOk<CompanyStockResult> | SemenFail> {
  const parsed = correctionBodySchema.safeParse(input);
  if (!parsed.success) return fail(422, 'INVALID_INPUT', parsed.error.issues[0]?.message ?? 'কারণসহ তথ্য দিন (কমপক্ষে ১০ অক্ষর)।');
  const missing = await guardBatch(scope, parsed.data.batchId);
  if (missing) return missing;
  const result = await applyCompanyMovement(scope, {
    batchId: parsed.data.batchId,
    type: CompanyStockMovementType.CORRECTION,
    quantity: parsed.data.straws,
    direction: parsed.data.direction,
    reason: parsed.data.reason,
    idempotencyKey: parsed.data.idempotencyKey,
  });
  if (result.ok) {
    await recordAdminAudit({
      actorUserId: scope.actorUserId,
      actorRole: scope.actorRole,
      action: 'SEMEN_COMPANY_STOCK_CORRECTION',
      targetType: 'CompanyStockMovement',
      targetId: result.value.movementId,
      organizationId: scope.organizationId,
      reason: parsed.data.reason,
      after: { batchId: parsed.data.batchId, straws: parsed.data.straws, direction: parsed.data.direction },
      ...(request ? { request } : {}),
    });
  }
  return result;
}

export async function writeOffStock(
  scope: SemenScope,
  input: unknown,
  request?: Request,
): Promise<SvcOk<CompanyStockResult> | SemenFail> {
  const parsed = writeOffBodySchema.safeParse(input);
  if (!parsed.success) return fail(422, 'INVALID_INPUT', parsed.error.issues[0]?.message ?? 'কারণসহ তথ্য দিন (কমপক্ষে ১০ অক্ষর)।');
  const missing = await guardBatch(scope, parsed.data.batchId);
  if (missing) return missing;
  const type =
    parsed.data.kind === 'EXPIRED'
      ? CompanyStockMovementType.WRITEOFF_EXPIRED
      : CompanyStockMovementType.WRITEOFF_DAMAGED;
  const result = await applyCompanyMovement(scope, {
    batchId: parsed.data.batchId,
    type,
    quantity: parsed.data.straws,
    reason: parsed.data.reason,
    idempotencyKey: parsed.data.idempotencyKey,
  });
  if (result.ok) {
    await recordAdminAudit({
      actorUserId: scope.actorUserId,
      actorRole: scope.actorRole,
      action: `SEMEN_COMPANY_STOCK_WRITEOFF_${parsed.data.kind}`,
      targetType: 'CompanyStockMovement',
      targetId: result.value.movementId,
      organizationId: scope.organizationId,
      reason: parsed.data.reason,
      after: { batchId: parsed.data.batchId, straws: parsed.data.straws },
      ...(request ? { request } : {}),
    });
  }
  return result;
}

export interface StockRow {
  batchId: string;
  batchNo: string;
  bullId: string | null;
  bullCode: string | null;
  balance: number;
  expiresOn: string | null;
  status: string;
  producedTotal: number;
  issuedTotal: number;
}

export async function listStock(scope: SemenScope): Promise<SvcOk<{ items: StockRow[]; totalStraws: number }> | SemenFail> {
  const prisma = getPrisma();
  const [stocks, movements] = await Promise.all([
    prisma.companyBatchStock.findMany({
      where: { organizationId: scope.organizationId },
      orderBy: { updatedAt: 'desc' },
      select: {
        balance: true,
        batchId: true,
        batch: {
          select: {
            batchNo: true,
            bullId: true,
            expiresOn: true,
            status: true,
            semenProviderId: true,
            bull: { select: { code: true } },
          },
        },
      },
    }),
    prisma.companyStockMovement.groupBy({
      by: ['batchId', 'type'],
      where: { organizationId: scope.organizationId },
      _sum: { quantityDelta: true },
    }),
  ]);
  const totals = new Map<string, { produced: number; issued: number }>();
  for (const m of movements) {
    const entry = totals.get(m.batchId) ?? { produced: 0, issued: 0 };
    if (m.type === CompanyStockMovementType.PRODUCED) entry.produced += m._sum.quantityDelta ?? 0;
    if (m.type === CompanyStockMovementType.ISSUED_TO_TECHNICIAN) entry.issued += -(m._sum.quantityDelta ?? 0);
    totals.set(m.batchId, entry);
  }
  // A batch from another provider in the same organisation's balance table would be a bug, so it is filtered
  // out rather than displayed.
  const items = stocks
    .filter((s) => s.batch.semenProviderId === scope.semenProviderId)
    .map((s) => {
      const t = totals.get(s.batchId) ?? { produced: 0, issued: 0 };
      return {
        batchId: s.batchId,
        batchNo: s.batch.batchNo,
        bullId: s.batch.bullId,
        bullCode: s.batch.bull?.code ?? null,
        balance: s.balance,
        expiresOn: s.batch.expiresOn?.toISOString() ?? null,
        status: s.batch.status,
        producedTotal: t.produced,
        issuedTotal: t.issued,
      };
    });
  return { ok: true, value: { items, totalStraws: items.reduce((sum, i) => sum + i.balance, 0) } };
}

export interface LedgerRow {
  movementId: string;
  batchId: string;
  batchNo: string;
  bullCode: string | null;
  type: CompanyStockMovementType;
  quantityDelta: number;
  balanceAfter: number;
  reason: string;
  actorUserId: string;
  actorRole: string;
  referenceType: string | null;
  referenceId: string | null;
  createdAt: string;
}

export async function listLedger(
  scope: SemenScope,
  filters: { batchId?: string; page?: number; pageSize?: number } = {},
): Promise<SvcOk<{ items: LedgerRow[]; total: number; page: number; pageSize: number }> | SemenFail> {
  if (filters.batchId) {
    const missing = await guardBatch(scope, filters.batchId);
    if (missing) return missing;
  }
  const prisma = getPrisma();
  const page = Math.max(1, filters.page ?? 1);
  const pageSize = Math.min(Math.max(filters.pageSize ?? 50, 1), 200);
  const where = {
    organizationId: scope.organizationId,
    ...(filters.batchId ? { batchId: filters.batchId } : {}),
    // Only this provider's batches: the organisation id alone is not enough if a batch was ever mis-linked.
    ...(filters.batchId ? {} : { batch: { semenProviderId: scope.semenProviderId } }),
  };
  const [rows, total] = await Promise.all([
    prisma.companyStockMovement.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * pageSize,
      take: pageSize,
      select: {
        id: true,
        batchId: true,
        type: true,
        quantityDelta: true,
        balanceAfter: true,
        reason: true,
        actorUserId: true,
        actorRole: true,
        referenceType: true,
        referenceId: true,
        createdAt: true,
        batch: { select: { batchNo: true, bull: { select: { code: true } } } },
      },
    }),
    prisma.companyStockMovement.count({ where }),
  ]);
  return {
    ok: true,
    value: {
      items: rows.map((m) => ({
        movementId: m.id,
        batchId: m.batchId,
        batchNo: m.batch.batchNo,
        bullCode: m.batch.bull?.code ?? null,
        type: m.type,
        quantityDelta: m.quantityDelta,
        balanceAfter: m.balanceAfter,
        reason: m.reason,
        actorUserId: m.actorUserId,
        actorRole: m.actorRole,
        referenceType: m.referenceType,
        referenceId: m.referenceId,
        createdAt: m.createdAt.toISOString(),
      })),
      total,
      page,
      pageSize,
    },
  };
}

/** Super-admin correction: same ledger, different actor, mandatory written reason, always audited. */
export async function adminCorrectStock(
  scope: SemenScope,
  actor: AdminActor,
  input: unknown,
  request?: Request,
): Promise<SvcOk<CompanyStockResult> | SemenFail> {
  const parsed = correctionBodySchema.safeParse(input);
  if (!parsed.success) return fail(422, 'INVALID_INPUT', parsed.error.issues[0]?.message ?? 'কারণসহ তথ্য দিন (কমপক্ষে ১০ অক্ষর)।');
  const missing = await guardBatch(scope, parsed.data.batchId);
  if (missing) return missing;
  const result = await applyCompanyMovement(
    { ...scope, actorUserId: actor.id, actorRole: actor.role },
    {
      batchId: parsed.data.batchId,
      type: CompanyStockMovementType.CORRECTION,
      quantity: parsed.data.straws,
      direction: parsed.data.direction,
      reason: parsed.data.reason,
      idempotencyKey: parsed.data.idempotencyKey,
    },
  );
  if (result.ok) {
    await recordAdminAudit({
      actorUserId: actor.id,
      actorRole: actor.role,
      action: 'ADMIN_SEMEN_COMPANY_STOCK_CORRECTION',
      targetType: 'CompanyStockMovement',
      targetId: result.value.movementId,
      organizationId: scope.organizationId,
      reason: parsed.data.reason,
      after: { batchId: parsed.data.batchId, straws: parsed.data.straws, direction: parsed.data.direction },
      ...(request ? { request } : {}),
    });
  }
  return result;
}

