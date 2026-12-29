import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  account: vi.fn(), owned: vi.fn(), rows: vi.fn(),
}));
vi.mock('../../shared/database/prisma.js', () => ({
  getPrisma: () => ({
    walletAccount: { findUnique: db.account },
    walletTransaction: { findFirst: db.owned, findMany: db.rows },
  }),
}));
import { getWalletPage } from './wallet.service.js';

describe('wallet history', () => {
  beforeEach(() => { vi.resetAllMocks(); });
  it('returns an empty history for a new account', async () => {
    db.account.mockResolvedValue(null);
    expect(await getWalletPage('user')).toEqual({ balanceBdt: '0.00', transactions: [], nextCursor: null });
    expect(db.rows).not.toHaveBeenCalled();
  });
  it('rejects a cursor outside the authenticated account', async () => {
    db.account.mockResolvedValue({ id: 'account' });
    db.owned.mockResolvedValue(null);
    await expect(getWalletPage('user', 'foreign')).rejects.toThrow('INVALID_WALLET_CURSOR');
    expect(db.owned).toHaveBeenCalledWith({ where: { id: 'foreign', accountId: 'account' }, select: { id: true } });
    expect(db.rows).not.toHaveBeenCalled();
  });
  it('pages in stable order and preserves decimal values', async () => {
    db.account.mockResolvedValue({ id: 'account', balanceBdt: { toFixed: () => '12.30' } });
    const row = (id: string) => ({ id, kind: 'CREDIT', reason: 'REFUND',
      amountBdt: { toFixed: () => '1.20' }, balanceAfterBdt: { toFixed: () => '12.30' },
      serviceRequestId: null, paymentId: null, createdAt: new Date('2026-12-20T00:00:00Z') });
    db.rows.mockResolvedValue([row('a'), row('b'), row('c')]);
    const result = await getWalletPage('user', undefined, 2);
    expect(result.nextCursor).toBe('b');
    expect(result.transactions).toHaveLength(2);
    expect(result.transactions[0]?.amountBdt).toBe('1.20');
    expect(db.rows).toHaveBeenCalledWith(expect.objectContaining({
      where: { accountId: 'account' }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 3,
    }));
  });
});
