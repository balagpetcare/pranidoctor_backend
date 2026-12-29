import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  create: vi.fn(), findUnique: vi.fn(), findFirst: vi.fn(), updateMany: vi.fn(),
  transaction: vi.fn(), accountUpsert: vi.fn(), accountUpdate: vi.fn(), walletEntry: vi.fn(), ledgerEntry: vi.fn(),
  initialize: vi.fn(), verify: vi.fn(),
}));
vi.mock('../../push/inbox-push.queue.js', () => ({ enqueueInboxPush: vi.fn() }));
vi.mock('../../../shared/database/prisma.js', () => ({
  getPrisma: () => ({
    walletTopUp: { create: mocks.create, findUnique: mocks.findUnique, findFirst: mocks.findFirst, updateMany: mocks.updateMany },
    $transaction: mocks.transaction,
  }),
}));
import { WalletTopUpService } from './wallet-topup.js';

describe('wallet top ups', () => {
  const row = { id: 'top1', userId: 'user1', merchantTransactionId: 'WU123', amountPoisha: 5000n, status: 'PENDING' };
  const service = new WalletTopUpService({
    provider: 'EPS', capabilities: { refundApi: false, webhook: false },
    initialize: mocks.initialize, verify: mocks.verify,
  });
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.findUnique.mockResolvedValue(row);
    mocks.findFirst.mockResolvedValue(row);
    mocks.create.mockResolvedValue(row);
    mocks.initialize.mockResolvedValue({ redirectUrl: 'https://sandboxpg.eps.com.bd/pay' });
    mocks.verify.mockResolvedValue({ merchantTransactionId: 'WU123', status: 'CAPTURED', amountPoisha: 5000n, currency: 'BDT' });
    mocks.updateMany.mockResolvedValue({ count: 1 });
    mocks.accountUpsert.mockResolvedValue({ id: 'account1' });
    mocks.accountUpdate.mockResolvedValue({ balanceBdt: 50 });
    mocks.transaction.mockImplementation(async (fn) => fn({
      walletTopUp: { updateMany: mocks.updateMany },
      walletAccount: { upsert: mocks.accountUpsert, update: mocks.accountUpdate },
      walletTransaction: { create: mocks.walletEntry },
      telemedLedgerEntry: { create: mocks.ledgerEntry },
      notification: { createMany: vi.fn() },
    }));
  });
  it('rejects invalid amounts before initializing payment', async () => {
    for (const amount of ['0', '-50', '50000.01', 'abc', 50]) {
      await expect(service.start('user1', amount)).rejects.toMatchObject({ code: 'INVALID_AMOUNT' });
    }
    expect(mocks.create).not.toHaveBeenCalled();
  });
  it('checks ownership when verifying a top up', async () => {
    mocks.findFirst.mockResolvedValue(null);
    await expect(service.verifyForUser('top1', 'other')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(mocks.findFirst).toHaveBeenCalledWith({ where: { id: 'top1', userId: 'other' } });
    expect(mocks.transaction).not.toHaveBeenCalled();
  });
  it('credits only a verified matching transaction using a stable idempotency key', async () => {
    expect(await service.apply('WU123')).toEqual({ id: 'top1', status: 'CREDITED' });
    expect(mocks.accountUpsert).toHaveBeenCalledWith(expect.objectContaining({ where: { userId: 'user1' } }));
    expect(mocks.walletEntry).toHaveBeenCalledWith({ data: expect.objectContaining({ idempotencyKey: 'telemed-topup:top1' }) });
    expect(mocks.ledgerEntry).toHaveBeenCalledTimes(2);
  });
  it('never credits a mismatched payment', async () => {
    mocks.verify.mockResolvedValue({ merchantTransactionId: 'other', status: 'CAPTURED', amountPoisha: 5000n, currency: 'BDT' });
    await expect(service.apply('WU123')).rejects.toMatchObject({ code: 'PAYMENT_AMOUNT_MISMATCH' });
    expect(mocks.transaction).not.toHaveBeenCalled();
  });
});
