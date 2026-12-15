import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadEnvironment } from '../../shared/config/load-env.js';
import { loadConfig } from '../../shared/config/config.loader.js';
import { createPrismaClient, disconnectPrisma } from '../../shared/database/prisma.js';
import { Prisma, type PrismaClient } from '../../generated/prisma/index.js';
import { createSemenStockService } from './semen-stock.service.js';

loadEnvironment();
const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();
if (!testDatabaseUrl) throw new Error('Semen-stock integration tests require TEST_DATABASE_URL; DATABASE_URL is never used.');
const testDatabase = new URL(testDatabaseUrl);
const testDatabaseName = decodeURIComponent(testDatabase.pathname.replace(/^\//, '').split('/')[0] ?? '');
if (!['localhost', '127.0.0.1', '::1'].includes(testDatabase.hostname.toLowerCase()) || !testDatabaseName.endsWith('_test')) {
  throw new Error('Refusing semen-stock integration tests: TEST_DATABASE_URL must use a local host and database name ending in _test.');
}
const config = loadConfig();
const databaseConfig = { ...config, database: { ...config.database, url: testDatabaseUrl } };
let prisma: PrismaClient;
let service: ReturnType<typeof createSemenStockService>;
const suffix = randomUUID().replaceAll('-', '').slice(0, 12);
const actors: Array<{ userId: string; role: string }> = [];
let userIds: string[] = [];
let profileIds: string[] = [];
let serviceIds: string[] = [];
let inventoryIds: string[] = [];

async function clearTestTables() {
  await prisma.$executeRaw`TRUNCATE TABLE "SemenStockMovement", "TechnicianSemenInventory", "AiTechnicianService", "AiTechnicianProfile", "User" CASCADE`;
}

async function makeInventory(opts: { quantity?: number; reserved?: number; active?: boolean; expiry?: Date | null } = {}) {
  const user = await prisma.user.create({ data: { email: `stock-${suffix}-${actors.length}@test.local`, passwordHash: 'test-hash', role: 'AI_TECHNICIAN' } });
  userIds.push(user.id); actors.push({ userId: user.id, role: 'AI_TECHNICIAN' });
  const profile = await prisma.aiTechnicianProfile.create({ data: { userId: user.id } }); profileIds.push(profile.id);
  const svc = await prisma.aiTechnicianService.create({ data: { aiTechnicianId: profile.id, title: 'Integration test semen', animalType: 'CATTLE', basePrice: new Prisma.Decimal(100), status: 'ACTIVE' } }); serviceIds.push(svc.id);
  const row = await prisma.technicianSemenInventory.create({ data: { aiTechnicianServiceId: svc.id, currentQuantity: opts.quantity ?? 10, reservedQuantity: opts.reserved ?? 0, isActive: opts.active ?? true, expiryDate: opts.expiry === undefined ? new Date(Date.now() + 86400000 * 30) : opts.expiry } });
  inventoryIds.push(row.id);
  return { row, actor: actors.at(-1)! };
}
const movement = (inventoryId: string, type: any, quantity: number, key: string, extra: Record<string, unknown> = {}) => ({ inventoryId, type, quantity, actorUserId: 'provided-by-service', actorRole: 'AI_TECHNICIAN', reason: 'integration test movement', idempotencyKey: key, ...extra });

beforeAll(async () => {
  prisma = createPrismaClient({ config: databaseConfig });
  service = createSemenStockService(prisma);
  await clearTestTables();
});

afterAll(async () => {
  await clearTestTables();
  await disconnectPrisma();
});

describe('semen stock service (dedicated local test database)', () => {
  it('handles every movement type with ledger-consistent balances', async () => {
    const { row, actor } = await makeInventory({ quantity: 20 });
    const operations: Array<[any, number, any]> = [
      ['RECEIVED', 3, {}], ['RESERVED', 2, {}], ['RELEASED', 1, {}], ['USED', 1, {}],
      ['CORRECTION', 2, { direction: 'IN' }], ['TRANSFER', 1, { direction: 'OUT' }], ['EXPIRED_WRITEOFF', 1, {}],
    ];
    let last: any;
    for (const [type, quantity, rest] of operations) {
      const opActor = type === 'CORRECTION' ? { userId: actor.userId, role: 'ADMIN' } : actor;
      last = await service.applyMovement(movement(row.id, type, quantity, `${suffix}-${type}`, rest) as any, opActor);
    }
    expect(last.currentQuantity).toBe(22);
    const admin = { userId: actor.userId, role: 'ADMIN' };
    const opening = await makeInventory({ quantity: 0 });
    await service.applyMovement(movement(opening.row.id, 'OPENING_BALANCE', 4, `${suffix}-OPENING`) as any, admin);
    expect((await service.getInventory(opening.row.id, admin)).currentQuantity).toBe(4);
  });

  it('replays the original result once, conflicts on changed payload, and accepts a different key', async () => {
    const { row, actor } = await makeInventory({ quantity: 5 });
    const input = movement(row.id, 'USED', 1, `${suffix}-idem`);
    const first = await service.applyMovement(input as any, actor);
    const replay = await service.applyMovement(input as any, actor);
    expect(replay).toEqual(first);
    expect(await prisma.semenStockMovement.count({ where: { inventoryId: row.id } })).toBe(1);
    await expect(service.applyMovement({ ...input, quantity: 2 } as any, actor)).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });
    await service.applyMovement({ ...input, idempotencyKey: `${suffix}-idem-2` } as any, actor);
    expect(await prisma.semenStockMovement.count({ where: { inventoryId: row.id } })).toBe(2);
  });

  it('isolates technician ownership and rejects insufficient, over-reserved, negative, inactive, and expired stock', async () => {
    const a = await makeInventory({ quantity: 5 });
    const b = await makeInventory({ quantity: 3 });
    await expect(service.applyMovement(movement(b.row.id, 'USED', 1, `${suffix}-foreign`) as any, a.actor)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(service.applyMovement(movement(a.row.id, 'USED', 6, `${suffix}-short`) as any, a.actor)).rejects.toMatchObject({ code: 'INSUFFICIENT_AVAILABLE_STOCK' });
    await expect(service.applyMovement(movement(a.row.id, 'RESERVED', 6, `${suffix}-reserve`) as any, a.actor)).rejects.toMatchObject({ code: 'INSUFFICIENT_AVAILABLE_STOCK' });
    const reserved = await makeInventory({ quantity: 2, reserved: 2 });
    await expect(service.applyMovement(movement(reserved.row.id, 'CORRECTION', 1, `${suffix}-reserved`, { direction: 'OUT' }) as any, { userId: reserved.actor.userId, role: 'ADMIN' })).rejects.toMatchObject({ code: 'RESERVED_EXCEEDS_CURRENT' });
    await expect(prisma.technicianSemenInventory.update({ where: { id: a.row.id }, data: { currentQuantity: -1 } })).rejects.toThrow();
    const inactive = await makeInventory({ quantity: 3, active: false });
    await expect(service.applyMovement(movement(inactive.row.id, 'USED', 1, `${suffix}-inactive`) as any, inactive.actor)).rejects.toMatchObject({ code: 'INVENTORY_INACTIVE' });
    const expired = await makeInventory({ quantity: 3, expiry: new Date(Date.now() - 86400000) });
    for (const type of ['RESERVED', 'USED']) await expect(service.applyMovement(movement(expired.row.id, type, 1, `${suffix}-exp-${type}`) as any, expired.actor)).rejects.toMatchObject({ code: 'EXPIRED_BATCH' });
  });

  it('rejects direct movement UPDATE/DELETE and invalid movement rows via database protections', async () => {
    const { row, actor } = await makeInventory({ quantity: 4 });
    const posted = await service.applyMovement(movement(row.id, 'USED', 1, `${suffix}-trigger`) as any, actor);
    await expect(prisma.semenStockMovement.update({ where: { id: posted.movementId }, data: { reason: 'mutated' } })).rejects.toThrow();
    await expect(prisma.semenStockMovement.delete({ where: { id: posted.movementId } })).rejects.toThrow();
    await expect(prisma.semenStockMovement.create({ data: { inventoryId: row.id, type: 'RECEIVED', quantityDelta: -1, balanceAfter: 3, reason: 'invalid row', actorUserId: actor.userId, actorRole: actor.role, idempotencyKey: `${suffix}-bad` } })).rejects.toThrow();
    await expect(prisma.semenStockMovement.create({ data: { inventoryId: row.id, type: 'USED', quantityDelta: -1, balanceAfter: -1, reason: 'invalid row', actorUserId: actor.userId, actorRole: actor.role, idempotencyKey: `${suffix}-bad2` } })).rejects.toThrow();
  });

  it('serializes 20 concurrent USED operations against five available units', async () => {
    const { row, actor } = await makeInventory({ quantity: 5 });
    const results = await Promise.allSettled(Array.from({ length: 20 }, (_, i) => service.applyMovement(movement(row.id, 'USED', 1, `${suffix}-race-${i}`) as any, actor)));
    expect(results.filter((x) => x.status === 'fulfilled')).toHaveLength(5);
    expect(results.filter((x) => x.status === 'rejected' && (x.reason as { code?: string }).code === 'INSUFFICIENT_AVAILABLE_STOCK')).toHaveLength(15);
    expect(await prisma.technicianSemenInventory.findUnique({ where: { id: row.id } })).toMatchObject({ currentQuantity: 0 });
  });
});
