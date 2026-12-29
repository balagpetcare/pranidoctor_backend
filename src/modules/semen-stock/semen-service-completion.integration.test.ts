/**
 * The two ledger holes, driven end to end against a real database.
 *
 * Hole A: completing an AI service wrote an `AiServiceRecord` carrying `semenBatchId` and `strawCount` and posted
 * **no** `SemenStockMovement`, so the technician's shelf never moved. A company reading "straw movement by bull"
 * saw usage in the service log and an untouched balance in the ledger, and neither number was wrong on its own.
 *
 * Hole B: the legacy mobile inventory endpoint wrote `TechnicianSemenInventory.currentQuantity` directly, making
 * the lot a second balance the ledger knew nothing about. Anything the ledger did to that lot afterwards
 * disagreed with it.
 *
 * Every assertion below reads the ledger back as a reader would — `semenStockMovement.findMany`, the lot row, the
 * record row — rather than re-deriving the expected numbers from the same helper that wrote them. A test that
 * recomputed the delta would pass with the posting missing.
 *
 * Guard rails are the ones the other semen integration suites use: `TEST_DATABASE_URL` is required, it must be a
 * local `*_test` database, it must also be the process's `DATABASE_URL` (the legacy modules reach for a global
 * client built from `loadConfig()`), and nothing here touches the development database.
 */
import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { PrismaClient } from '../../generated/prisma/index.js';
import { loadEnvironment } from '../../shared/config/load-env.js';

loadEnvironment();

const url = process.env.TEST_DATABASE_URL?.trim();
const target = url ? new URL(url) : null;
if (
  target &&
  (!['127.0.0.1', 'localhost', '::1'].includes(target.hostname.toLowerCase()) ||
    !target.pathname.endsWith('_test') ||
    process.env.DATABASE_URL !== url)
) {
  throw new Error('Service-completion stock integration requires an explicit matching local *_test database.');
}

const suffix = randomUUID().replaceAll('-', '').slice(0, 10);
const DAY = 86_400_000;

describe.skipIf(!target)('service completion posts to the semen ledger', () => {
  let db: PrismaClient;
  let complete: typeof import('../../legacy/web/lib/mobile-ai-technician/technician-ai-requests-service.js')['completeTechnicianAiServiceRequest'];
  let createLot: typeof import('../../legacy/web/lib/mobile-ai-technician/semen-inventory-service.js')['createSemenInventoryLot'];
  let patchLot: typeof import('../../legacy/web/lib/mobile-ai-technician/semen-inventory-service.js')['patchSemenInventoryLot'];
  let useStraws: typeof import('../portal/semen-technicians.service.js')['technicianUseStraws'];
  let counter = 0;

  beforeAll(async () => {
    const { loadConfig } = await import('../../shared/config/config.loader.js');
    const { createLogger } = await import('../../shared/logger/logger.js');
    const { createPrismaClient } = await import('../../shared/database/prisma.js');

    const config = loadConfig();
    createLogger(config);
    db = createPrismaClient({ config: { ...config, database: { ...config.database, url: url! } } });

    await db.$executeRawUnsafe('TRUNCATE TABLE "User" CASCADE');

    // Imported after the client is installed: the legacy services resolve `prisma` lazily on first use, and that
    // client must be the test one.
    complete = (await import('../../legacy/web/lib/mobile-ai-technician/technician-ai-requests-service.js'))
      .completeTechnicianAiServiceRequest;
    const inventory = await import('../../legacy/web/lib/mobile-ai-technician/semen-inventory-service.js');
    createLot = inventory.createSemenInventoryLot;
    patchLot = inventory.patchSemenInventoryLot;
    useStraws = (await import('../portal/semen-technicians.service.js')).technicianUseStraws;
  });

  afterAll(async () => {
    if (db) {
      await db.$executeRawUnsafe('TRUNCATE TABLE "User" CASCADE');
      await db.$disconnect().catch(() => undefined);
    }
    const { disconnectPrisma } = await import('../../shared/database/prisma.js');
    await disconnectPrisma().catch(() => undefined);
  });

  /**
   * One company, one bull, one approved batch, one technician holding ten straws of it, and one insemination in
   * progress. Everything a completed service needs to move stock.
   */
  async function fixture(strawsOnShelf = 10) {
    counter += 1;
    const tag = `${suffix}-${counter}`;

    const provider = await db.semenProvider.create({
      data: { slug: `svc-${tag}`, name: `Provider ${tag}` },
      select: { id: true },
    });
    const bull = await db.semenBull.create({
      data: { semenProviderId: provider.id, code: `GYR-${tag}`, name: 'Gyr bull', status: 'APPROVED' },
      select: { id: true, code: true },
    });
    const batch = await db.semenBatch.create({
      data: {
        semenProviderId: provider.id,
        bullId: bull.id,
        batchNo: `B-${tag}`,
        status: 'APPROVED',
        producedOn: new Date(Date.now() - 5 * DAY),
        expiresOn: new Date(Date.now() + 200 * DAY),
        strawsTotal: 200,
      },
      select: { id: true, batchNo: true },
    });

    const owner = await db.user.create({
      data: { email: `customer-${tag}@test.local`, passwordHash: 'test-hash', role: 'CUSTOMER' },
      select: { id: true },
    });
    const technician = await db.user.create({
      data: { email: `technician-${tag}@test.local`, passwordHash: 'test-hash', role: 'AI_TECHNICIAN' },
      select: { id: true },
    });
    const profile = await db.aiTechnicianProfile.create({
      data: { userId: technician.id, status: 'APPROVED', displayName: `Tech ${tag}` },
      select: { id: true },
    });

    const template = await db.semenServiceTemplate.create({
      data: {
        internalName: `Listing ${tag}`,
        animalType: 'CATTLE',
        semenProviderId: provider.id,
        bullId: bull.id,
        semenProductKind: 'NORMAL',
        defaultBasePrice: 350,
        approvalStatus: 'APPROVED',
        isActive: true,
      },
      select: { id: true },
    });
    const service = await db.aiTechnicianService.create({
      data: {
        aiTechnicianId: profile.id,
        semenServiceTemplateId: template.id,
        title: `Semen service ${tag}`,
        animalType: 'CATTLE',
        basePrice: 350,
        status: 'ACTIVE',
      },
      select: { id: true },
    });

    const lot = await db.technicianSemenInventory.create({
      data: {
        aiTechnicianServiceId: service.id,
        semenBatchId: batch.id,
        currentQuantity: strawsOnShelf,
        reservedQuantity: 0,
        usedQuantity: 0,
        expiryDate: new Date(Date.now() + 200 * DAY),
        isActive: true,
      },
      select: { id: true },
    });

    const request = await db.aiServiceRequest.create({
      data: {
        customerUserId: owner.id,
        technicianProfileId: profile.id,
        serviceId: service.id,
        animalType: 'CATTLE',
        district: 'Dhaka',
        upazila: 'Savar',
        status: 'IN_PROGRESS',
      },
      select: { id: true },
    });

    return {
      tag,
      provider,
      bull,
      batch,
      technicianUserId: technician.id,
      profile,
      service,
      template,
      lotId: lot.id,
      requestId: request.id,
    };
  }

  type Fixture = Awaited<ReturnType<typeof fixture>>;

  const completeService = (fx: Fixture, strawCount: number | null) =>
    complete({
      technicianProfileId: fx.profile.id,
      id: fx.requestId,
      body: {
        serviceDate: new Date().toISOString(),
        animalType: 'CATTLE',
        serviceNote: 'Insemination performed, standing heat confirmed.',
        semenBatchId: fx.batch.id,
        strawCount,
      },
    });

  it('writes exactly one USED movement and drops the lot by the straws recorded', async () => {
    const fx = await fixture(10);

    const result = await completeService(fx, 3);
    expect(result.ok, JSON.stringify(result)).toBe(true);
    if (!result.ok) return;

    const recordId = result.record.id;

    // Read the ledger back. There must be one line, and it must be the movement the ticket says never happened.
    const movements = await db.semenStockMovement.findMany({
      where: { referenceType: 'SERVICE', referenceId: recordId },
      select: { id: true, inventoryId: true, type: true, quantityDelta: true, balanceAfter: true, actorRole: true, idempotencyKey: true },
    });
    expect(movements).toHaveLength(1);
    expect(movements[0]).toMatchObject({
      inventoryId: fx.lotId,
      type: 'USED',
      quantityDelta: -3,
      balanceAfter: 7,
      actorRole: 'AI_TECHNICIAN',
      idempotencyKey: `service-used-${recordId}`,
    });

    // The lot itself agrees with the ledger, which is the point: two tables, one balance.
    const lot = await db.technicianSemenInventory.findUniqueOrThrow({ where: { id: fx.lotId } });
    expect(lot.currentQuantity).toBe(7);
    expect(lot.usedQuantity).toBe(3);
    expect(lot.currentQuantity - lot.reservedQuantity).toBe(7);

    // And the service record carries the batch and the count the movement was derived from.
    const record = await db.aiServiceRecord.findUniqueOrThrow({ where: { id: recordId } });
    expect(record).toMatchObject({ semenBatchId: fx.batch.id, semenBullId: fx.bull.id, strawCount: 3 });

    // The company's own "usage by bull" query reads `AiServiceRecord.strawCount`, so it now agrees with the shelf.
    const used = await db.aiServiceRecord.aggregate({
      where: { semenBatchId: fx.batch.id },
      _sum: { strawCount: true },
    });
    expect(used._sum.strawCount).toBe(3);
  });

  it('counts a service with no straw count as one straw, the same way the usage rollup does', async () => {
    const fx = await fixture(5);

    const result = await completeService(fx, null);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const movements = await db.semenStockMovement.findMany({
      where: { referenceId: result.record.id },
      select: { type: true, quantityDelta: true, balanceAfter: true },
    });
    expect(movements).toEqual([{ type: 'USED', quantityDelta: -1, balanceAfter: 4 }]);
  });

  it('refuses a completion the shelf cannot cover, and posts nothing', async () => {
    const fx = await fixture(2);

    const result = await completeService(fx, 5);
    expect(result).toMatchObject({ ok: false, code: 'INSUFFICIENT_STOCK' });

    // Neither side moved: no record, no movement, balance untouched.
    expect(await db.aiServiceRecord.count({ where: { aiServiceRequestId: fx.requestId } })).toBe(0);
    expect(await db.semenStockMovement.count({ where: { inventoryId: fx.lotId } })).toBe(0);
    const lot = await db.technicianSemenInventory.findUniqueOrThrow({ where: { id: fx.lotId } });
    expect(lot.currentQuantity).toBe(2);
    const request = await db.aiServiceRequest.findUniqueOrThrow({ where: { id: fx.requestId } });
    expect(request.status).toBe('IN_PROGRESS');
  });

  it('posts nothing for a batch the technician holds no lot for, instead of inventing stock', async () => {
    const fx = await fixture(4);
    await db.technicianSemenInventory.update({ where: { id: fx.lotId }, data: { semenBatchId: null } });

    const result = await completeService(fx, 2);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(await db.semenStockMovement.count({ where: { referenceId: result.record.id } })).toBe(0);
    // The service is still recorded: the straws came from somewhere, it just was not a tracked lot.
    expect(await db.aiServiceRecord.count({ where: { aiServiceRequestId: fx.requestId } })).toBe(1);
  });

  it('leaves one movement per stock action — the draw-down and the explicit use do not both fire', async () => {
    const fx = await fixture(12);

    const result = await completeService(fx, 4);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const afterCompletion = await db.semenStockMovement.findMany({ where: { inventoryId: fx.lotId } });
    expect(afterCompletion).toHaveLength(1);

    // The second stock action a technician can take explicitly. Replaying the same idempotency key must not add
    // a line, which is what stops a retried tap on "use straw" from double-counting against the completion.
    const useInput = { quantity: 2, reason: 'দুটি স্ট্র ব্যবহার হয়েছে', idempotencyKey: `use-${fx.tag}-a` };
    const first = await useStraws(fx.technicianUserId, fx.lotId, useInput);
    const replay = await useStraws(fx.technicianUserId, fx.lotId, useInput);
    expect(first).toMatchObject({ ok: true });
    expect(replay).toMatchObject({ ok: true });

    const afterBoth = await db.semenStockMovement.findMany({
      where: { inventoryId: fx.lotId },
      orderBy: { createdAt: 'asc' },
      select: { type: true, quantityDelta: true, balanceAfter: true, referenceType: true },
    });
    expect(afterBoth).toHaveLength(2);
    expect(afterBoth[0]).toMatchObject({ type: 'USED', quantityDelta: -4, balanceAfter: 8, referenceType: 'SERVICE' });
    expect(afterBoth[1]).toMatchObject({ type: 'USED', quantityDelta: -2, balanceAfter: 6, referenceType: 'SERVICE' });

    const lot = await db.technicianSemenInventory.findUniqueOrThrow({ where: { id: fx.lotId } });
    expect(lot.currentQuantity).toBe(6);
    expect(lot.usedQuantity).toBe(6);
  });

  it('opens a hand-made lot through the ledger and refuses to move its balance behind the ledger after that', async () => {
    const fx = await fixture(0);

    const created = await createLot(fx.technicianUserId, fx.service.id, {
      currentQuantity: 6,
      usedQuantity: 2,
      semenBatchId: fx.batch.id,
      sourceNote: 'ব্র্যাক থেকে কেনা স্ট্র',
    });
    expect(created, JSON.stringify(created)).toMatchObject({ ok: true });
    if (created.ok !== true) return;

    // The lot ends where the request said, and the ledger explains every straw of it.
    expect(created.lot).toMatchObject({ currentQuantity: 6, usedQuantity: 2, reservedQuantity: 0 });
    const movements = await db.semenStockMovement.findMany({
      where: { inventoryId: created.lot.id },
      orderBy: { createdAt: 'asc' },
      select: { type: true, quantityDelta: true, balanceAfter: true },
    });
    expect(movements).toEqual([
      { type: 'RECEIVED', quantityDelta: 8, balanceAfter: 8 },
      { type: 'USED', quantityDelta: -2, balanceAfter: 6 },
    ]);

    // The old hole: a direct write of the balance. It is refused now, and the balance is untouched.
    const refused = await patchLot(fx.technicianUserId, fx.service.id, created.lot.id, { currentQuantity: 999 });
    expect(refused).toEqual({ ok: 'USE_LEDGER' });
    const untouched = await db.technicianSemenInventory.findUniqueOrThrow({ where: { id: created.lot.id } });
    expect(untouched.currentQuantity).toBe(6);

    // Metadata is still patchable, and a reserve goes through the ledger like everything else.
    const reserved = await patchLot(fx.technicianUserId, fx.service.id, created.lot.id, {
      reservedQuantity: 2,
      minStockAlert: 3,
    });
    expect(reserved, JSON.stringify(reserved)).toMatchObject({ ok: true });
    const afterReserve = await db.semenStockMovement.findMany({
      where: { inventoryId: created.lot.id },
      orderBy: { createdAt: 'asc' },
      select: { type: true, quantityDelta: true },
    });
    expect(afterReserve.map((row) => row.type)).toEqual(['RECEIVED', 'USED', 'RESERVED']);
    const finalLot = await db.technicianSemenInventory.findUniqueOrThrow({ where: { id: created.lot.id } });
    expect(finalLot).toMatchObject({ currentQuantity: 6, reservedQuantity: 2, usedQuantity: 2, minStockAlert: 3 });
  });
});
