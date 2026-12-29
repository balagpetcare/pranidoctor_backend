import { Prisma } from '../../generated/prisma/index.js';
import { getPrisma } from '../../shared/database/prisma.js';

import { fail, ok, type FlowResult } from './result.js';

export type WalletReason = 'REFUND' | 'TOPUP' | 'ADMIN_ADJUST' | 'PAYMENT';

export type WalletMove = {
  userId: string;
  amountBdt: number;
  reason: WalletReason;
  /** Same key = same effect; retries never double-apply. */
  idempotencyKey: string;
  serviceRequestId?: string | null;
  paymentId?: string | null;
  note?: string | null;
};

export type WalletMoveResult = { balanceBdt: number; duplicate: boolean };

const round2 = (n: number): number => Math.round(n * 100) / 100;
const dec = (n: number): Prisma.Decimal => new Prisma.Decimal(round2(n).toFixed(2));

async function move(kind: 'CREDIT' | 'DEBIT', m: WalletMove): Promise<FlowResult<WalletMoveResult>> {
  if (!Number.isFinite(m.amountBdt) || m.amountBdt <= 0) return fail(422, 'INVALID_AMOUNT', 'পরিমাণ সঠিক নয়।');
  const prisma = getPrisma();
  try {
    return await prisma.$transaction(async (tx) => {
      const existing = await tx.walletTransaction.findUnique({ where: { idempotencyKey: m.idempotencyKey } });
      if (existing) return ok({ balanceBdt: Number(existing.balanceAfterBdt), duplicate: true });

      const account = await tx.walletAccount.upsert({
        where: { userId: m.userId },
        create: { userId: m.userId },
        update: {},
      });
      const amount = dec(m.amountBdt);
      if (kind === 'DEBIT') {
        const res = await tx.walletAccount.updateMany({
          where: { id: account.id, balanceBdt: { gte: amount } },
          data: { balanceBdt: { decrement: amount } },
        });
        if (res.count === 0) return fail(402, 'INSUFFICIENT_WALLET', 'ওয়ালেটে পর্যাপ্ত টাকা নেই।');
      } else {
        await tx.walletAccount.update({ where: { id: account.id }, data: { balanceBdt: { increment: amount } } });
      }
      const after = await tx.walletAccount.findUniqueOrThrow({ where: { id: account.id } });
      await tx.walletTransaction.create({
        data: {
          accountId: account.id,
          kind,
          reason: m.reason,
          amountBdt: amount,
          balanceAfterBdt: after.balanceBdt,
          idempotencyKey: m.idempotencyKey,
          serviceRequestId: m.serviceRequestId ?? null,
          paymentId: m.paymentId ?? null,
          note: m.note ?? null,
        },
      });
      return ok({ balanceBdt: Number(after.balanceBdt), duplicate: false });
    });
  } catch (e) {
    // A concurrent retry with the same key lost the unique-index race: it already applied.
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
      const existing = await prisma.walletTransaction.findUnique({ where: { idempotencyKey: m.idempotencyKey } });
      if (existing) return ok({ balanceBdt: Number(existing.balanceAfterBdt), duplicate: true });
    }
    throw e;
  }
}

export const creditWallet = (m: WalletMove): Promise<FlowResult<WalletMoveResult>> => move('CREDIT', m);
export const debitWallet = (m: WalletMove): Promise<FlowResult<WalletMoveResult>> => move('DEBIT', m);

export type WalletView = {
  balanceBdt: number;
  transactions: {
    id: string;
    kind: string;
    reason: string;
    amountBdt: number;
    balanceAfterBdt: number;
    note: string | null;
    serviceRequestId: string | null;
    createdAt: string;
  }[];
};

export async function getWallet(userId: string, limit = 30): Promise<WalletView> {
  const acc = await getPrisma().walletAccount.findUnique({
    where: { userId },
    include: { transactions: { orderBy: { createdAt: 'desc' }, take: Math.min(100, limit) } },
  });
  return {
    balanceBdt: acc ? Number(acc.balanceBdt) : 0,
    transactions: (acc?.transactions ?? []).map((t) => ({
      id: t.id,
      kind: t.kind,
      reason: t.reason,
      amountBdt: Number(t.amountBdt),
      balanceAfterBdt: Number(t.balanceAfterBdt),
      note: t.note,
      serviceRequestId: t.serviceRequestId,
      createdAt: t.createdAt.toISOString(),
    })),
  };
}


/** Cursor pagination over the authenticated user's append-only wallet history. */
export async function getWalletPage(userId: string, cursor?: string, limit = 30) {
  const db = getPrisma();
  const account = await db.walletAccount.findUnique({ where: { userId } });
  if (!account) return { balanceBdt: '0.00', transactions: [], nextCursor: null };
  if (cursor) {
    const owned = await db.walletTransaction.findFirst({ where: { id: cursor, accountId: account.id }, select: { id: true } });
    if (!owned) throw new Error('INVALID_WALLET_CURSOR');
  }
  const rows = await db.walletTransaction.findMany({
    where: { accountId: account.id },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: limit + 1,
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
  });
  const page = rows.slice(0, limit);
  return {
    balanceBdt: account.balanceBdt.toFixed(2),
    transactions: page.map(t => ({
      id: t.id, kind: t.kind, reason: t.reason, amountBdt: t.amountBdt.toFixed(2),
      balanceAfterBdt: t.balanceAfterBdt.toFixed(2), serviceRequestId: t.serviceRequestId,
      paymentId: t.paymentId, createdAt: t.createdAt.toISOString(),
    })),
    nextCursor: rows.length > limit ? page[page.length - 1]!.id : null,
  };
}
