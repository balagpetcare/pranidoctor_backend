import { beforeEach, describe, expect, it, vi } from 'vitest';

const lockRow = {
  id: 'lot-1',
  aiTechnicianServiceId: 'svc-1',
  currentQuantity: 10,
  reservedQuantity: 3,
  usedQuantity: 0,
  isActive: true,
  expiryDate: null,
  semenBatchId: null,
  ownerUserId: 'owner-1',
};
const tx = {
  $queryRaw: vi.fn(),
  semenStockMovement: { findUnique: vi.fn(), create: vi.fn() },
  technicianSemenInventory: { update: vi.fn() },
  aiTechnicianService: { findUnique: vi.fn() },
};
const prisma = { $transaction: vi.fn(), technicianSemenInventory: { findUnique: vi.fn() } };
vi.mock('../../shared/database/prisma.js', () => ({ getPrisma: () => prisma }));
vi.mock('./portal-audit.js', () => ({ recordAdminAudit: vi.fn().mockResolvedValue(undefined) }));

import { correctSemenStock } from './semen-stock-admin.service.js';
import { recordAdminAudit } from './portal-audit.js';

const reason = 'Physical count correction';

beforeEach(() => {
  vi.clearAllMocks();
  prisma.$transaction.mockImplementation(async (fn: (client: typeof tx) => unknown) => fn(tx));
  tx.$queryRaw.mockResolvedValue([lockRow]);
  tx.semenStockMovement.findUnique.mockResolvedValue(null);
  tx.semenStockMovement.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({
    id: 'movement-1',
    ...data,
  }));
  tx.technicianSemenInventory.update.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({
    ...lockRow,
    currentQuantity: data['currentQuantity'] as number,
    reservedQuantity: data['reservedQuantity'] as number,
  }));
  tx.aiTechnicianService.findUnique.mockResolvedValue({ aiTechnician: { userId: 'owner-1' } });
});

describe('semen stock correction', () => {
  it('denies non-admin roles', async () => {
    expect(await correctSemenStock({ id: 'u', role: 'SUPPORT' }, 'lot-1', { quantity: 2, reason })).toMatchObject({
      ok: false,
      status: 403,
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('requires a non-zero quantity and a real reason', async () => {
    expect(await correctSemenStock({ id: 'a', role: 'ADMIN' }, 'lot-1', { quantity: 0, reason })).toMatchObject({
      ok: false,
      status: 422,
    });
    expect(await correctSemenStock({ id: 'a', role: 'ADMIN' }, 'lot-1', { quantity: 2, reason: 'no' })).toMatchObject({
      ok: false,
      status: 422,
    });
  });

  it('posts a signed CORRECTION movement instead of writing the balance', async () => {
    const result = await correctSemenStock({ id: 'admin-1', role: 'ADMIN' }, 'lot-1', { quantity: 4, reason });

    expect(result).toMatchObject({ ok: true, value: { movementId: 'movement-1', balanceAfter: 14, currentQuantity: 14 } });
    expect(tx.semenStockMovement.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        inventoryId: 'lot-1',
        type: 'CORRECTION',
        quantityDelta: 4,
        balanceAfter: 14,
        actorRole: 'ADMIN',
      }),
    });
    expect(recordAdminAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'SEMEN_STOCK_CORRECT', targetId: 'lot-1', reason }),
    );
  });

  it('posts a negative delta for a downward correction', async () => {
    tx.technicianSemenInventory.update.mockResolvedValue({ ...lockRow, currentQuantity: 6 });

    const result = await correctSemenStock({ id: 'admin-1', role: 'ADMIN' }, 'lot-1', { quantity: -4, reason });

    expect(result).toMatchObject({ ok: true });
    expect(tx.semenStockMovement.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ quantityDelta: -4, balanceAfter: 6 }),
    });
  });

  it('isolates missing inventory and keeps reserved stock from overtaking the balance', async () => {
    tx.$queryRaw.mockResolvedValue([]);
    expect(await correctSemenStock({ id: 'a', role: 'ADMIN' }, 'other', { quantity: 2, reason })).toMatchObject({
      ok: false,
      status: 404,
      code: 'NOT_FOUND',
    });

    tx.$queryRaw.mockResolvedValue([lockRow]);
    expect(await correctSemenStock({ id: 'a', role: 'ADMIN' }, 'lot-1', { quantity: -8, reason })).toMatchObject({
      ok: false,
      status: 409,
      code: 'STOCK_CONFLICT',
    });
  });
});
