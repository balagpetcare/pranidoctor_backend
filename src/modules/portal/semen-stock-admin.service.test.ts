import { beforeEach, describe, expect, it, vi } from 'vitest';
const prisma = { technicianSemenInventory: { findUnique: vi.fn(), update: vi.fn() }, $transaction: vi.fn() };
vi.mock('../../shared/database/prisma.js', () => ({ getPrisma: () => prisma }));
vi.mock('./portal-audit.js', () => ({ recordAdminAudit: vi.fn().mockResolvedValue(undefined) }));
import { correctSemenStock } from './semen-stock-admin.service.js';
import { recordAdminAudit } from './portal-audit.js';
const row = { id: 'lot-1', currentQuantity: 10, reservedQuantity: 3 };
beforeEach(() => { vi.clearAllMocks(); prisma.$transaction.mockImplementation(async (fn: any) => fn({ technicianSemenInventory: prisma.technicianSemenInventory })); prisma.technicianSemenInventory.findUnique.mockResolvedValue(row); prisma.technicianSemenInventory.update.mockResolvedValue({ ...row, currentQuantity: 14 }); });
describe('semen stock correction', () => {
  it('denies non-admin roles', async () => { expect(await correctSemenStock({ id: 'u', role: 'SUPPORT' }, 'lot-1', { quantity: 2, reason: 'Physical count correction' })).toMatchObject({ ok: false, status: 403 }); });
  it('requires a non-empty reason and non-zero quantity', async () => { expect(await correctSemenStock({ id: 'a', role: 'ADMIN' }, 'lot-1', { quantity: 0, reason: 'no' })).toMatchObject({ ok: false, status: 422 }); });
  it('isolates missing inventory and audits a successful correction', async () => { prisma.technicianSemenInventory.findUnique.mockResolvedValue(null); expect(await correctSemenStock({ id: 'a', role: 'ADMIN' }, 'other', { quantity: 2, reason: 'Physical count correction' })).toMatchObject({ ok: false, status: 404 }); prisma.technicianSemenInventory.findUnique.mockResolvedValue(row); expect(await correctSemenStock({ id: 'a', role: 'ADMIN' }, 'lot-1', { quantity: 4, reason: 'Physical count correction' })).toMatchObject({ ok: true }); expect(recordAdminAudit).toHaveBeenCalledWith(expect.objectContaining({ action: 'SEMEN_STOCK_CORRECT', targetId: 'lot-1' })); });
});
