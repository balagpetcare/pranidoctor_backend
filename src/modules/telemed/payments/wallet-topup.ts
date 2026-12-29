import { enqueueInboxPush } from '../../push/inbox-push.queue.js';
import { storeTelemedNotice, telemedNoticeId } from '../notifications/telemed-notice.js';
import { randomUUID } from 'node:crypto';
import { Prisma } from '../../../generated/prisma/index.js';
import { getPrisma } from '../../../shared/database/prisma.js';
import { bdtToPoisha, poishaToBdt, walletTopUpJournal } from '../ledger/journal.js';
import type { PaymentGatewayAdapter } from './gateway.js';

export class TopUpError extends Error {
  constructor(public readonly code: 'INVALID_AMOUNT' | 'NOT_FOUND' | 'PAYMENT_AMOUNT_MISMATCH') {
    super(code);
  }
}

export class WalletTopUpService {
  constructor(private readonly gateway: PaymentGatewayAdapter) {}

  async start(userId: string, rawAmount: unknown) {
    if (typeof rawAmount !== 'string' || !/^\d{1,5}(\.\d{1,2})?$/.test(rawAmount)) throw new TopUpError('INVALID_AMOUNT');
    const amountPoisha = bdtToPoisha(rawAmount);
    if (amountPoisha < 5000n || amountPoisha > 5000000n) throw new TopUpError('INVALID_AMOUNT');
    const merchantTransactionId = 'WU' + randomUUID().replace(/-/g, '').slice(0, 24).toUpperCase();
    const row = await getPrisma().walletTopUp.create({ data: { userId, amountPoisha, merchantTransactionId } });
    const payment = await this.gateway.initialize({
      merchantTransactionId, amountPoisha, currency: 'BDT', customerId: userId, description: 'PraniDoctor wallet top up',
    });
    return { id: row.id, redirectUrl: payment.redirectUrl, returnUrl: payment.returnUrl ?? null, amountBdt: poishaToBdt(amountPoisha) };
  }

  async verifyForUser(id: string, userId: string) {
    const row = await getPrisma().walletTopUp.findFirst({ where: { id, userId } });
    if (!row) throw new TopUpError('NOT_FOUND');
    return this.apply(row.merchantTransactionId);
  }

  async apply(merchantTransactionId: string) {
    const prisma = getPrisma();
    const row = await prisma.walletTopUp.findUnique({ where: { merchantTransactionId } });
    if (!row) throw new TopUpError('NOT_FOUND');
    if (row.status !== 'PENDING') return { id: row.id, status: row.status };
    const result = await this.gateway.verify(merchantTransactionId);
    if (result.status === 'PENDING') return { id: row.id, status: 'PENDING' };
    if (result.status === 'FAILED') {
      const changed = await prisma.walletTopUp.updateMany({ where: { id: row.id, status: 'PENDING' }, data: { status: 'FAILED' } });
      if (!changed.count) return { id: row.id, status: (await prisma.walletTopUp.findUniqueOrThrow({ where: { id: row.id } })).status };
      return { id: row.id, status: 'FAILED' };
    }
    if (result.amountPoisha !== row.amountPoisha || result.currency !== 'BDT' ||
        result.merchantTransactionId !== merchantTransactionId) throw new TopUpError('PAYMENT_AMOUNT_MISMATCH');
    const applied = await prisma.$transaction(async tx => {
      const changed = await tx.walletTopUp.updateMany({
        where: { id: row.id, status: 'PENDING' },
        data: { status: 'CREDITED', gatewayTransactionId: result.gatewayTransactionId ?? null },
      });
      if (!changed.count) {
        const current = await tx.walletTopUp.findUniqueOrThrow({ where: { id: row.id } });
        return { id: row.id, status: current.status };
      }
      const account = await tx.walletAccount.upsert({
        where: { userId: row.userId }, create: { userId: row.userId }, update: {},
      });
      const amount = new Prisma.Decimal(poishaToBdt(row.amountPoisha));
      const after = await tx.walletAccount.update({
        where: { id: account.id }, data: { balanceBdt: { increment: amount } },
      });
      await tx.walletTransaction.create({ data: {
        accountId: account.id, kind: 'CREDIT', reason: 'TOPUP', amountBdt: amount,
        balanceAfterBdt: after.balanceBdt, idempotencyKey: `telemed-topup:${row.id}`, note: `Wallet top up ${row.id}`,
      } });
      for (const line of walletTopUpJournal(row.amountPoisha).lines) {
        await tx.telemedLedgerEntry.create({ data: {
          journalId: `topup:${row.id}`, account: line.account, debitPoisha: line.debitPoisha,
          creditPoisha: line.creditPoisha, memo: line.memo ?? null,
        } });
      }
      await storeTelemedNotice(tx, 'wallet_topup', row.id, row.userId);
      return { id: row.id, status: 'CREDITED' };
    });
    if (applied.status === 'CREDITED') await enqueueInboxPush(telemedNoticeId('wallet_topup', row.id));
    return applied;
  }

  async reconcile(): Promise<void> {
    const rows = await getPrisma().walletTopUp.findMany({
      where: { status: 'PENDING' }, orderBy: { updatedAt: 'asc' }, take: 100,
      select: { id: true, merchantTransactionId: true },
    });
    for (const row of rows) {
      try {
        const result = await this.apply(row.merchantTransactionId);
        if (result.status === 'PENDING') await getPrisma().walletTopUp.update({ where: { id: row.id }, data: { updatedAt: new Date() } });
      } catch {
        await getPrisma().walletTopUp.updateMany({ where: { id: row.id, status: 'PENDING' }, data: { updatedAt: new Date() } });
      }
    }
  }
}
