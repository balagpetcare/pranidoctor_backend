import { Prisma } from '../../generated/prisma/index.js';
import { getPrisma } from '../../shared/database/prisma.js';

import { ruleForRequest } from '../partner-payouts/commission.service.js';
import { resolveFees } from '../partner-payouts/payout.rules.js';

import { getPaymentProvider } from './payment-provider.js';
import { fail, ok, type FlowResult } from './result.js';
import { getPolicy } from './settings.service.js';
import { creditWallet, debitWallet } from './wallet.service.js';

const dec = (n: number): Prisma.Decimal => new Prisma.Decimal((Math.round(n * 100) / 100).toFixed(2));

export type PaymentOutcome = {
  paymentId: string;
  captured: boolean;
  redirectUrl?: string;
};

/** Sum of money currently held or settled for a request (refunded payments excluded). */
export async function paidTotal(serviceRequestId: string): Promise<number> {
  const agg = await getPrisma().servicePayment.aggregate({
    where: { serviceRequestId, status: { in: ['CAPTURED', 'SETTLED'] } },
    _sum: { amountBdt: true },
  });
  return Number(agg._sum.amountBdt ?? 0);
}

/**
 * Starts an online payment. Fee rates are snapshotted on the row so a later policy change never
 * alters what this payment's provider earns.
 */
export async function startPayment(args: {
  serviceRequestId: string;
  customerUserId: string;
  amountBdt: number;
  method: 'WALLET' | 'GATEWAY';
}): Promise<FlowResult<PaymentOutcome>> {
  const prisma = getPrisma();
  const policy = await getPolicy();
  // An admin commission rule, when one matches, replaces the service policy rates for this payment.
  const fees = resolveFees(args.amountBdt, await ruleForRequest(args.serviceRequestId), policy);
  if (fees.amountBdt <= 0) return fail(422, 'INVALID_AMOUNT', 'পেমেন্টের পরিমাণ সঠিক নয়।');

  const attempt = await prisma.servicePayment.count({ where: { serviceRequestId: args.serviceRequestId } });
  const payment = await prisma.servicePayment.create({
    data: {
      serviceRequestId: args.serviceRequestId,
      customerUserId: args.customerUserId,
      amountBdt: dec(fees.amountBdt),
      method: args.method,
      status: 'PENDING',
      processingPct: dec(fees.processingPct),
      platformPct: dec(fees.platformPct),
      processingFeeBdt: dec(fees.processingFeeBdt),
      platformFeeBdt: dec(fees.platformFeeBdt),
      providerNetBdt: dec(fees.providerNetBdt),
      idempotencyKey: `pay:${args.serviceRequestId}:${attempt}:${Date.now()}`,
    },
  });

  const markFailed = async (): Promise<void> => {
    await prisma.servicePayment.update({ where: { id: payment.id }, data: { status: 'FAILED' } });
  };
  const markCaptured = async (provider: string | null, externalId: string | null): Promise<void> => {
    await prisma.servicePayment.update({
      where: { id: payment.id },
      data: { status: 'CAPTURED', capturedAt: new Date(), provider, externalId },
    });
  };

  if (args.method === 'WALLET') {
    const debit = await debitWallet({
      userId: args.customerUserId,
      amountBdt: fees.amountBdt,
      reason: 'PAYMENT',
      idempotencyKey: `walletpay:${payment.id}`,
      serviceRequestId: args.serviceRequestId,
      paymentId: payment.id,
    });
    if (!debit.ok) {
      await markFailed();
      return debit;
    }
    await markCaptured('wallet', null);
    return ok({ paymentId: payment.id, captured: true });
  }

  const provider = getPaymentProvider();
  const charge = await provider.createCharge({
    paymentId: payment.id,
    serviceRequestId: args.serviceRequestId,
    customerUserId: args.customerUserId,
    amountBdt: fees.amountBdt,
  });
  if (charge.status === 'FAILED') {
    await markFailed();
    return fail(503, 'PAYMENT_UNAVAILABLE', 'অনলাইন পেমেন্ট এখন চালু নেই। ওয়ালেট দিয়ে পেমেন্ট করুন বা পরে চেষ্টা করুন।');
  }
  if (charge.status === 'PENDING') {
    await prisma.servicePayment.update({
      where: { id: payment.id },
      data: { provider: provider.name, externalId: charge.externalId },
    });
    return ok({ paymentId: payment.id, captured: false, redirectUrl: charge.redirectUrl });
  }
  await markCaptured(provider.name, charge.externalId);
  return ok({ paymentId: payment.id, captured: true });
}

/** Called by a gateway webhook / return handler once the customer has paid. Returns the request id. */
export async function captureByExternalId(externalId: string): Promise<string | null> {
  const prisma = getPrisma();
  const p = await prisma.servicePayment.findFirst({ where: { externalId, status: 'PENDING' } });
  if (!p) return null;
  const res = await prisma.servicePayment.updateMany({
    where: { id: p.id, status: 'PENDING' },
    data: { status: 'CAPTURED', capturedAt: new Date() },
  });
  return res.count === 1 ? p.serviceRequestId : null;
}

/**
 * Full refund of every captured (not yet settled) payment of a request into the customer's wallet.
 * Safe to call repeatedly: the wallet credit is keyed by payment id.
 */
export async function refundRequestPayments(serviceRequestId: string): Promise<number> {
  const prisma = getPrisma();
  const payments = await prisma.servicePayment.findMany({ where: { serviceRequestId, status: 'CAPTURED' } });
  let total = 0;
  for (const p of payments) {
    const amount = Number(p.amountBdt);
    const credit = await creditWallet({
      userId: p.customerUserId,
      amountBdt: amount,
      reason: 'REFUND',
      idempotencyKey: `refund:${p.id}`,
      serviceRequestId,
      paymentId: p.id,
      note: 'সেবার টাকা ফেরত',
    });
    if (!credit.ok) throw new Error(`wallet refund failed: ${credit.code}`);
    await prisma.servicePayment.updateMany({
      where: { id: p.id, status: 'CAPTURED' },
      data: { status: 'REFUNDED', refundedBdt: p.amountBdt, refundedAt: new Date() },
    });
    total += amount;
  }
  return Math.round(total * 100) / 100;
}

/** Releases captured money to the provider (earnings = providerNetBdt of SETTLED rows). */
export async function settleRequestPayments(serviceRequestId: string): Promise<number> {
  const now = new Date();
  const res = await getPrisma().servicePayment.updateMany({
    where: { serviceRequestId, status: 'CAPTURED' },
    data: { status: 'SETTLED', settledAt: now },
  });
  return res.count;
}

export async function providerEarnings(providerRequestIds: string[]): Promise<{ grossBdt: number; netBdt: number; feesBdt: number }> {
  if (providerRequestIds.length === 0) return { grossBdt: 0, netBdt: 0, feesBdt: 0 };
  const agg = await getPrisma().servicePayment.aggregate({
    where: { serviceRequestId: { in: providerRequestIds }, status: 'SETTLED' },
    _sum: { amountBdt: true, providerNetBdt: true, processingFeeBdt: true, platformFeeBdt: true },
  });
  const gross = Number(agg._sum.amountBdt ?? 0);
  const net = Number(agg._sum.providerNetBdt ?? 0);
  return { grossBdt: gross, netBdt: net, feesBdt: Math.round((gross - net) * 100) / 100 };
}
