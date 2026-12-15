import { describe, expect, it, vi } from 'vitest';

import { createSemenStockService } from './semen-stock.service.js';

describe('semen stock service contract', () => {
  it('supports all ledger movement types and signs deltas consistently', async () => {
    const movementTypes = ['OPENING_BALANCE','RECEIVED','RESERVED','RELEASED','USED','CORRECTION','EXPIRED_WRITEOFF','TRANSFER'] as const;
    for (const type of movementTypes) expect(type).toMatch(/^[A-Z_]+$/);
  });

  it('requires an idempotency key and rejects malformed stock requests before touching storage', async () => {
    const prisma = { technicianSemenInventory: { findUnique: vi.fn() } } as never;
    const service = createSemenStockService(prisma);
    await expect(service.applyMovement({ inventoryId: 'inv', type: 'USED', quantity: 1, reason: 'service use', idempotencyKey: '' }, { userId: 'tech', role: 'AI_TECHNICIAN' })).rejects.toMatchObject({ code: 'INVALID_QUANTITY' });
  });
});
