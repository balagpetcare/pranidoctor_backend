import { describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ findMany: vi.fn(), updateMany: vi.fn() }));
vi.mock('../../../shared/database/prisma.js', () => ({
  getPrisma: () => ({ telemedConsultation: db }),
}));
import { reconcileScheduledPayments } from './payment-reconciliation.js';

describe('scheduled payment reconciliation', () => {
  it('claims pending payments and leaves unresolved gateway failures held for retry', async () => {
    const now = new Date('2026-12-17T06:00:00Z');
    const updatedAt = new Date(now.getTime() - 120_000);
    db.findMany.mockResolvedValue([
      { id: 'one', updatedAt, payment: { merchantTransactionId: 'm1' } },
      { id: 'two', updatedAt, payment: { merchantTransactionId: 'm2' } },
      { id: 'three', updatedAt, payment: { merchantTransactionId: 'm3' } },
    ]);
    db.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 })
      .mockResolvedValueOnce({ count: 1 });
    const applyPayment = vi.fn().mockRejectedValueOnce(new Error('gateway unavailable')).mockResolvedValueOnce({});
    await reconcileScheduledPayments({ applyPayment }, now);
    expect(applyPayment.mock.calls).toEqual([['m1'], ['m3']]);
    expect(db.updateMany.mock.calls[0]![0]).toEqual({
      where: { id: 'one', status: 'PENDING_PAYMENT', updatedAt }, data: { updatedAt: now },
    });
    expect(db.findMany.mock.calls[0]![0].where.status).toBe('PENDING_PAYMENT');
  });
});
