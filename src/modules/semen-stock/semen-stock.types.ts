import { z } from 'zod';

import type { SemenStockMovementType } from '../../generated/prisma/index.js';

export interface SemenStockActor { userId: string; role: string; }
export interface ApplySemenMovementInput {
  inventoryId: string;
  type: SemenStockMovementType;
  quantity: number;
  direction?: 'IN' | 'OUT' | undefined;
  reason: string;
  actorUserId?: string | undefined;
  actorRole?: string | undefined;
  referenceType?: string | undefined;
  referenceId?: string | undefined;
  idempotencyKey: string;
}
export interface SemenStockResult {
  movementId: string;
  inventoryId: string;
  type: SemenStockMovementType;
  quantityDelta: number;
  balanceAfter: number;
  currentQuantity: number;
  reservedQuantity: number;
  availableQuantity: number;
}
export const movementBodySchema = z.object({
  type: z.enum(['RECEIVED','RESERVED','RELEASED','USED','CORRECTION','EXPIRED_WRITEOFF','TRANSFER','DAMAGED']),
  quantity: z.number().int().positive(), direction: z.enum(['IN','OUT']).optional().or(z.undefined()), reason: z.string().trim().min(1).max(500),
  referenceType: z.string().max(48).optional().or(z.undefined()), referenceId: z.string().max(96).optional().or(z.undefined()),
});
export const correctionBodySchema = z.object({ quantity: z.number().int().refine((value) => value !== 0), direction: z.enum(['IN','OUT']), reason: z.string().trim().min(10).max(500) });
