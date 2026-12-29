/**
 * The super-admin correction of one technician's lot.
 *
 * A correction used to write `TechnicianSemenInventory.currentQuantity` directly, so a super admin could move a
 * balance with nothing in `SemenStockMovement` to explain it — the same class of hole as the legacy mobile
 * inventory endpoint, one plane up. It now posts a signed `CORRECTION` through `applyMovementTx`, which means the
 * balance, the movement and the audit trail are written in one transaction and the append-only trigger protects
 * the result.
 */
import { z } from 'zod';

import { getPrisma } from '../../shared/database/prisma.js';

import { recordAdminAudit } from './portal-audit.js';
import { applyMovementTx } from '../semen-stock/semen-stock.service.js';
import { SemenStockError } from '../semen-stock/semen-stock.errors.js';

const schema = z.object({
  quantity: z.number().int().min(-100000).max(100000),
  reason: z.string().trim().min(10).max(500),
});

const fail = (status: number, code: string, message: string) => ({ ok: false as const, status, code, message });

export async function correctSemenStock(
  actor: { id: string; role: string },
  inventoryId: string,
  input: unknown,
  request?: Request,
) {
  if (actor.role !== 'ADMIN' && actor.role !== 'SUPER_ADMIN') {
    return fail(403, 'FORBIDDEN', 'Only an admin can correct stock.');
  }
  const parsed = schema.safeParse(input);
  if (!parsed.success || parsed.data.quantity === 0) {
    return fail(422, 'INVALID_INPUT', 'A non-zero quantity and a reason of at least 10 characters are required.');
  }

  try {
    const result = await getPrisma().$transaction((tx) =>
      applyMovementTx(
        tx,
        {
          inventoryId,
          type: 'CORRECTION',
          quantity: Math.abs(parsed.data.quantity),
          direction: parsed.data.quantity > 0 ? 'IN' : 'OUT',
          reason: parsed.data.reason,
          actorUserId: actor.id,
          actorRole: actor.role,
          referenceType: 'ADMIN_CORRECTION',
          referenceId: inventoryId,
          idempotencyKey: `admin-correction-${inventoryId}-${Date.now()}-${Math.abs(parsed.data.quantity)}`,
        },
        { userId: actor.id, role: actor.role },
      ),
    );

    await recordAdminAudit({
      actorUserId: actor.id,
      actorRole: actor.role,
      action: 'SEMEN_STOCK_CORRECT',
      targetType: 'TechnicianSemenInventory',
      targetId: result.inventoryId,
      reason: parsed.data.reason,
      after: {
        movementId: result.movementId,
        quantityDelta: result.quantityDelta,
        balanceAfter: result.balanceAfter,
        currentQuantity: result.currentQuantity,
        reservedQuantity: result.reservedQuantity,
      },
      ...(request ? { request } : {}),
    });

    return {
      ok: true as const,
      value: {
        id: result.inventoryId,
        currentQuantity: result.currentQuantity,
        reservedQuantity: result.reservedQuantity,
        movementId: result.movementId,
        balanceAfter: result.balanceAfter,
      },
    };
  } catch (error) {
    if (error instanceof SemenStockError) {
      if (error.code === 'INVENTORY_NOT_FOUND') return fail(404, 'NOT_FOUND', 'Stock was not found.');
      if (error.code === 'RESERVED_EXCEEDS_CURRENT') {
        return fail(409, 'STOCK_CONFLICT', 'The correction would leave reserved stock above the current balance.');
      }
      return fail(error.status, error.code, error.message);
    }
    throw error;
  }
}
