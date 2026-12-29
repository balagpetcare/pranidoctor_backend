import { z } from 'zod';

import { SemenStockError } from './semen-stock.errors.js';
import type { ApplySemenMovementInput, SemenStockActor, SemenStockResult } from './semen-stock.types.js';
import { Prisma } from '../../generated/prisma/index.js';
import type { PrismaClient } from '../../generated/prisma/index.js';
import { getPrisma } from '../../shared/database/prisma.js';

const inputSchema = z.object({
  inventoryId: z.string().min(1), type: z.enum(['OPENING_BALANCE','RECEIVED','RESERVED','RELEASED','USED','CORRECTION','EXPIRED_WRITEOFF','TRANSFER','DAMAGED']),
  quantity: z.number().int().positive(), direction: z.enum(['IN','OUT']).optional(), reason: z.string().trim().min(1).max(500),
  actorUserId: z.string().min(1), actorRole: z.string().min(1).max(32), referenceType: z.string().max(48).optional(),
  referenceId: z.string().max(96).optional(), idempotencyKey: z.string().trim().min(1).max(128),
});
type InventoryWithOwner = Prisma.TechnicianSemenInventoryGetPayload<{ include: { aiTechnicianService: { include: { aiTechnician: { select: { userId: true } } } } } }>;
interface InventoryLockRow { id:string; aiTechnicianServiceId:string; currentQuantity:number; reservedQuantity:number; usedQuantity:number; isActive:boolean; expiryDate:Date|null; semenBatchId:string|null; ownerUserId:string }
type MovementRecord = Prisma.SemenStockMovementGetPayload<Record<string, never>>;
type InventoryRecord = Prisma.TechnicianSemenInventoryGetPayload<Record<string, never>>;
const signedDelta = (input: ApplySemenMovementInput): number => {
  if (input.type === 'RECEIVED' || input.type === 'OPENING_BALANCE') return input.quantity;
  if (input.type === 'USED' || input.type === 'EXPIRED_WRITEOFF' || input.type === 'DAMAGED') return -input.quantity;
  if (input.type === 'CORRECTION' || input.type === 'TRANSFER') return input.direction === 'IN' ? input.quantity : -input.quantity;
  return 0;
};
function resultFrom(movement: MovementRecord, inventory: InventoryRecord): SemenStockResult {
  return { movementId: movement.id, inventoryId: inventory.id, type: movement.type, quantityDelta: movement.quantityDelta, balanceAfter: movement.balanceAfter, currentQuantity: inventory.currentQuantity, reservedQuantity: inventory.reservedQuantity, availableQuantity: inventory.currentQuantity - inventory.reservedQuantity };
}
function assertOwn(actor: SemenStockActor, ownerUserId: string): void {
  if (actor.role !== 'ADMIN' && actor.role !== 'SUPER_ADMIN' && actor.userId !== ownerUserId) throw new SemenStockError('FORBIDDEN', 'Technicians may access only their own inventory.', 403);
}
interface SemenStockService {
  getInventory(inventoryId: string, actor: SemenStockActor, includeMovements?: boolean): Promise<{ inventoryId:string; currentQuantity:number; reservedQuantity:number; availableQuantity:number; usedQuantity:number; movements:unknown }>;
  applyMovement(raw: ApplySemenMovementInput, actor: SemenStockActor): Promise<SemenStockResult>;
  pickFefo(technicianUserId: string, bullId: string, quantity?: number): Promise<{ inventoryId:string; availableQuantity:number; expiryDate:Date|null }|null>;
}
export function createSemenStockService(prisma: PrismaClient = getPrisma()): SemenStockService {
  return {
    async getInventory(inventoryId: string, actor: SemenStockActor, includeMovements = false): Promise<{ inventoryId:string; currentQuantity:number; reservedQuantity:number; availableQuantity:number; usedQuantity:number; movements:unknown }> {
      const inventory = await prisma.technicianSemenInventory.findUnique({ where: { id: inventoryId }, include: { aiTechnicianService: { include: { aiTechnician: { select: { userId: true } } } }, ...(includeMovements ? { stockMovements: { orderBy: { createdAt: 'desc' } } } : {}) } });
      if (!inventory) throw new SemenStockError('INVENTORY_NOT_FOUND', 'Inventory was not found.', 404);
      assertOwn(actor, (inventory as InventoryWithOwner).aiTechnicianService.aiTechnician.userId);
      return { inventoryId: inventory.id, currentQuantity: inventory.currentQuantity, reservedQuantity: inventory.reservedQuantity, availableQuantity: inventory.currentQuantity - inventory.reservedQuantity, usedQuantity: inventory.usedQuantity, movements: includeMovements && 'stockMovements' in inventory ? inventory.stockMovements : undefined };
    },
    async applyMovement(raw: ApplySemenMovementInput, actor: SemenStockActor): Promise<SemenStockResult> {
      const parsed = inputSchema.safeParse(raw);
      if (!parsed.success) throw new SemenStockError(parsed.error.flatten().fieldErrors.reason ? 'REASON_REQUIRED' : 'INVALID_QUANTITY', 'Invalid semen movement input.', 422);
      const input = parsed.data;
      if (input.type === 'OPENING_BALANCE' && actor.role !== 'ADMIN' && actor.role !== 'SUPER_ADMIN') throw new SemenStockError('FORBIDDEN', 'Only admins may post opening balances.', 403);
      if (input.type === 'CORRECTION' && actor.role !== 'ADMIN' && actor.role !== 'SUPER_ADMIN') throw new SemenStockError('FORBIDDEN', 'Only admins may correct stock.', 403);
      return prisma.$transaction((tx) => applyMovementTx(tx, input, actor), { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
    },
    pickFefo(technicianUserId: string, bullId: string, quantity = 1): Promise<{ inventoryId:string; availableQuantity:number; expiryDate:Date|null }|null> {
      return pickFefoTx(prisma, technicianUserId, bullId, quantity);
    },
  };
}

/**
 * The movement body, without opening a transaction. Exported so the company-portal issue flow can post the
 * technician leg inside the same transaction as the company leg — one ledger, one writer, one commit.
 */
export async function applyMovementTx(tx: Prisma.TransactionClient, input: ApplySemenMovementInput, actor: SemenStockActor): Promise<SemenStockResult> {
  const existing = await tx.semenStockMovement.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
  if (existing) {
    if (existing.inventoryId !== input.inventoryId || existing.type !== input.type || existing.quantityDelta !== signedDelta(input) || existing.reason !== input.reason) throw new SemenStockError('IDEMPOTENCY_CONFLICT', 'The idempotency key belongs to a different operation.', 409);
    const current = await tx.technicianSemenInventory.findUnique({ where: { id: input.inventoryId } });
    if (!current) throw new SemenStockError('INVENTORY_NOT_FOUND', 'Inventory was not found.', 404);
    const owner = await tx.aiTechnicianService.findUnique({ where: { id: current.aiTechnicianServiceId }, select: { aiTechnician: { select: { userId: true } } } });
    if (!owner) throw new SemenStockError('INVENTORY_NOT_FOUND', 'Inventory owner was not found.', 404);
    assertOwn(actor, owner.aiTechnician.userId);
    return resultFrom(existing, current);
  }
  const locked = await tx.$queryRaw<InventoryLockRow[]>(Prisma.sql`SELECT i."id", i."aiTechnicianServiceId", i."currentQuantity", i."reservedQuantity", i."usedQuantity", i."isActive", i."expiryDate", i."semenBatchId", p."userId" AS "ownerUserId" FROM "TechnicianSemenInventory" i JOIN "AiTechnicianService" s ON s."id"=i."aiTechnicianServiceId" JOIN "AiTechnicianProfile" p ON p."id"=s."aiTechnicianId" WHERE i."id"=${input.inventoryId} FOR UPDATE`);
  const row = locked[0];
  if (!row) throw new SemenStockError('INVENTORY_NOT_FOUND', 'Inventory was not found.', 404);
  assertOwn(actor, row.ownerUserId);
  if (!row.isActive) throw new SemenStockError('INVENTORY_INACTIVE', 'Inventory is inactive.', 409);
  if (input.type === 'DAMAGED' && input.direction === 'IN') throw new SemenStockError('INVALID_QUANTITY', 'Damaged straws can only leave stock.', 422);
  if ((input.type === 'RESERVED' || input.type === 'USED') && row.expiryDate && row.expiryDate < new Date()) throw new SemenStockError('EXPIRED_BATCH', 'Expired semen inventory cannot be used or reserved.', 409);
  const available = row.currentQuantity - row.reservedQuantity;
  if ((input.type === 'RESERVED' || input.type === 'USED' || input.type === 'DAMAGED') && input.quantity > available) throw new SemenStockError('INSUFFICIENT_AVAILABLE_STOCK', 'Not enough available semen stock.', 409);
  if (input.type === 'RELEASED' && input.quantity > row.reservedQuantity) throw new SemenStockError('INSUFFICIENT_RESERVED_STOCK', 'Not enough reserved semen stock.', 409);
  if (input.type === 'USED' && input.referenceType === 'RESERVATION' && input.quantity > row.reservedQuantity) throw new SemenStockError('INSUFFICIENT_RESERVED_STOCK', 'Not enough reserved semen stock.', 409);
  const quantityDelta = signedDelta(input), nextCurrent = row.currentQuantity + quantityDelta;
  const nextReserved = row.reservedQuantity + (input.type === 'RESERVED' ? input.quantity : input.type === 'RELEASED' || (input.type === 'USED' && input.referenceType === 'RESERVATION') ? -input.quantity : 0);
  if (nextCurrent < 0) throw new SemenStockError('INSUFFICIENT_AVAILABLE_STOCK', 'Stock cannot become negative.', 409);
  if (nextReserved < 0 || nextReserved > nextCurrent) throw new SemenStockError('RESERVED_EXCEEDS_CURRENT', 'Reserved stock cannot exceed current stock.', 409);
  const updated = await tx.technicianSemenInventory.update({ where: { id: input.inventoryId }, data: { currentQuantity: nextCurrent, reservedQuantity: nextReserved, ...(input.type === 'USED' ? { usedQuantity: { increment: input.quantity } } : {}) } });
  const movement = await tx.semenStockMovement.create({ data: { inventoryId: input.inventoryId, type: input.type, quantityDelta, balanceAfter: nextCurrent, reason: input.reason, actorUserId: actor.userId, actorRole: actor.role, referenceType: input.referenceType ?? null, referenceId: input.referenceId ?? null, idempotencyKey: input.idempotencyKey } });
  return resultFrom(movement, updated);
}

async function pickFefoTx(prisma: PrismaClient, technicianUserId: string, bullId: string, quantity: number): Promise<{ inventoryId:string; availableQuantity:number; expiryDate:Date|null }|null> {
  const rows = await prisma.technicianSemenInventory.findMany({ where: { isActive: true, currentQuantity: { gte: quantity }, semenBatch: { bullId, expiresOn: { gt: new Date() } }, aiTechnicianService: { aiTechnician: { userId: technicianUserId } } }, orderBy: [{ expiryDate: 'asc' }, { createdAt: 'asc' }] });
  const row = rows.find((candidate) => candidate.currentQuantity - candidate.reservedQuantity >= quantity);
  return row ? { inventoryId: row.id, availableQuantity: row.currentQuantity - row.reservedQuantity, expiryDate: row.expiryDate } : null;
}

export const getSemenStockService = (): SemenStockService => createSemenStockService();
