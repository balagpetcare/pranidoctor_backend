/**
 * Company central stock: the ledger, and what happens when two people press the button at the same time.
 *
 * These run against the disposable `*_test` database because the guarantees being checked are database
 * guarantees: a row lock held through the balance update, a unique idempotency key, a CHECK constraint on the
 * sign of a movement, and an append-only trigger. A mocked Prisma would prove none of them.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { PrismaClient } from '../../generated/prisma/index.js';
import { CompanyStockMovementType } from '../../generated/prisma/index.js';

import {
  applyCompanyMovement,
  correctStock,
  listLedger,
  listStock,
  recordProduction,
  writeOffStock,
} from './semen-company-stock.service.js';
import { scopedSemen, type SemenScope } from './semen-scope.js';
import {
  actorFor,
  openPortalTestDb,
  resetPortalTables,
  seedCompanyPortal,
  type SeededCompany,
} from './semen-portal.harness.js';

let prisma: PrismaClient;
let company: SeededCompany;
let scope: SemenScope;

const reason = 'integration test movement for the central stock ledger';

beforeAll(async () => {
  prisma = openPortalTestDb();
  await resetPortalTables(prisma);
  ({ brac: company } = await seedCompanyPortal(prisma));
  const resolved = scopedSemen(actorFor(company));
  if (!resolved.ok) throw new Error(`could not scope the fixture company: ${resolved.code}`);
  scope = resolved.scope;
}, 120_000);

afterAll(async () => {
  await resetPortalTables(prisma);
  await prisma.$disconnect();
}, 60_000);

/**
 * Each test works on its own batch, so no cleanup is needed between tests — and none is attempted: the ledger is
 * append-only, so a tidy-up delete would be refused by the database.
 */
let batchSeq = 0;
async function freshBatch(strawsTotal = 0): Promise<string> {
  batchSeq += 1;
  const row = await prisma.semenBatch.create({
    data: {
      semenProviderId: company.semenProviderId,
      bullId: company.bullIds.first,
      batchNo: `STOCK-${batchSeq}`,
      strawsTotal,
      status: 'APPROVED',
      origin: 'COMPANY',
    },
    select: { id: true },
  });
  return row.id;
}

const balanceOf = async (batchId: string): Promise<number> => {
  const row = await prisma.companyBatchStock.findFirst({
    where: { organizationId: company.organizationId, batchId },
    select: { balance: true },
  });
  return row?.balance ?? 0;
};

describe('company central stock ledger', () => {
  it('records production and moves the balance by exactly the straws produced', async () => {
    const batchId = await freshBatch();
    const produced = await recordProduction(scope, {
      batchId,
      straws: 120,
      reason,
      idempotencyKey: `stock-produce-${batchId}`,
    });
    expect(produced.ok).toBe(true);
    expect(await balanceOf(batchId)).toBe(120);

    const ledger = await listLedger(scope, { batchId });
    expect(ledger.ok).toBe(true);
    if (!ledger.ok) return;
    expect(ledger.value.items).toHaveLength(1);
    expect(ledger.value.items[0]).toMatchObject({ type: 'PRODUCED', quantityDelta: 120, balanceAfter: 120 });
  });

  it('replays a duplicate idempotency key instead of double-counting', async () => {
    const batchId = await freshBatch();
    const input = { batchId, straws: 30, reason, idempotencyKey: `stock-dupe-${batchId}` };
    const first = await recordProduction(scope, input);
    const second = await recordProduction(scope, input);
    expect(first.ok && second.ok).toBe(true);
    if (!first.ok || !second.ok) return;
    expect(second.value.replayed).toBe(true);
    expect(second.value.movementId).toBe(first.value.movementId);
    expect(await balanceOf(batchId)).toBe(30);
    expect(await prisma.companyStockMovement.count({ where: { batchId } })).toBe(1);
  });

  it('refuses to reuse an idempotency key for a different movement', async () => {
    const batchId = await freshBatch();
    const key = `stock-conflict-${batchId}`;
    expect((await recordProduction(scope, { batchId, straws: 10, reason, idempotencyKey: key })).ok).toBe(true);
    const replay = await recordProduction(scope, { batchId, straws: 11, reason, idempotencyKey: key });
    expect(replay).toMatchObject({ ok: false, status: 409, code: 'IDEMPOTENCY_CONFLICT' });
    expect(await balanceOf(batchId)).toBe(10);
  });

  it('never lets a parallel burst of movements overdraw the balance', async () => {
    const batchId = await freshBatch();
    await recordProduction(scope, { batchId, straws: 100, reason, idempotencyKey: `burst-open-${batchId}` });

    const attempts = await Promise.all(
      Array.from({ length: 10 }, (_unused, index) =>
        applyCompanyMovement(scope, {
          batchId,
          type: CompanyStockMovementType.ISSUED_TO_TECHNICIAN,
          quantity: 40,
          reason,
          idempotencyKey: `burst-issue-${batchId}-${index}`,
        }),
      ),
    );

    const applied = attempts.filter((r) => r.ok);
    const rejected = attempts.filter((r) => !r.ok);
    expect(applied).toHaveLength(2);
    expect(rejected).toHaveLength(8);
    for (const r of rejected) expect(r).toMatchObject({ status: 409, code: 'INSUFFICIENT_CENTRAL_STOCK' });
    expect(await balanceOf(batchId)).toBe(20);

    const ledger = await listLedger(scope, { batchId });
    if (!ledger.ok) throw new Error('ledger read failed');
    const issued = ledger.value.items.filter((i) => i.type === 'ISSUED_TO_TECHNICIAN');
    expect(issued).toHaveLength(2);
    // The ledger adds up to the balance the row holds: 100 produced, two accepted issues of 40.
    const deltaSum = ledger.value.items.reduce((total, row) => total + row.quantityDelta, 0);
    expect(deltaSum).toBe(20);
  });

  it('keeps concurrent identical keys to exactly one movement', async () => {
    const batchId = await freshBatch();
    const key = `concurrent-key-${batchId}`;
    const results = await Promise.all(
      Array.from({ length: 5 }, () => recordProduction(scope, { batchId, straws: 7, reason, idempotencyKey: key })),
    );
    expect(results.every((r) => r.ok)).toBe(true);
    const ids = new Set(results.map((r) => (r.ok ? r.value.movementId : 'failed')));
    expect(ids.size).toBe(1);
    expect(await prisma.companyStockMovement.count({ where: { batchId } })).toBe(1);
    expect(await balanceOf(batchId)).toBe(7);
  });

  it('refuses a write-off larger than the shelf holds', async () => {
    const batchId = await freshBatch();
    await recordProduction(scope, { batchId, straws: 5, reason, idempotencyKey: `wo-open-${batchId}` });
    const denied = await writeOffStock(scope, {
      batchId,
      straws: 6,
      kind: 'EXPIRED',
      reason,
      idempotencyKey: `wo-denied-${batchId}`,
    });
    expect(denied).toMatchObject({ ok: false, status: 409, code: 'INSUFFICIENT_CENTRAL_STOCK' });
    expect(await balanceOf(batchId)).toBe(5);

    const allowed = await writeOffStock(scope, {
      batchId,
      straws: 5,
      kind: 'DAMAGED',
      reason,
      idempotencyKey: `wo-allowed-${batchId}`,
    });
    expect(allowed.ok).toBe(true);
    expect(await balanceOf(batchId)).toBe(0);
  });

  it('applies a signed correction in both directions', async () => {
    const batchId = await freshBatch();
    await recordProduction(scope, { batchId, straws: 50, reason, idempotencyKey: `corr-open-${batchId}` });
    const up = await correctStock(scope, {
      batchId,
      straws: 5,
      direction: 'IN',
      reason,
      idempotencyKey: `corr-in-${batchId}`,
    });
    const down = await correctStock(scope, {
      batchId,
      straws: 8,
      direction: 'OUT',
      reason,
      idempotencyKey: `corr-out-${batchId}`,
    });
    expect(up.ok && down.ok).toBe(true);
    expect(await balanceOf(batchId)).toBe(47);
  });

  it('stops the database from editing or deleting a ledger row', async () => {
    const batchId = await freshBatch();
    const produced = await recordProduction(scope, { batchId, straws: 9, reason, idempotencyKey: `append-${batchId}` });
    if (!produced.ok) throw new Error('production failed');

    await expect(
      prisma.$executeRawUnsafe(`UPDATE "CompanyStockMovement" SET "quantityDelta" = 1 WHERE "id" = '${produced.value.movementId}'`),
    ).rejects.toThrow(/append-only/i);
    await expect(
      prisma.$executeRawUnsafe(`DELETE FROM "CompanyStockMovement" WHERE "id" = '${produced.value.movementId}'`),
    ).rejects.toThrow(/append-only/i);

    expect(await balanceOf(batchId)).toBe(9);
  });

  it('reports every batch the company holds stock for', async () => {
    const batchId = await freshBatch();
    await recordProduction(scope, { batchId, straws: 12, reason, idempotencyKey: `stock-list-${batchId}` });
    const stock = await listStock(scope);
    if (!stock.ok) throw new Error('stock read failed');
    const row = stock.value.items.find((i) => i.batchId === batchId);
    expect(row?.balance).toBe(12);
    expect(stock.value.totalStraws).toBeGreaterThanOrEqual(12);
  });
});
