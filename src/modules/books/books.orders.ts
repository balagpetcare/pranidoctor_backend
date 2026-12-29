/**
 * Paid books: built, kept closed (G).
 *
 * The owner has not decided how paid books are sold; Play billing may be required for digital
 * content. Every order therefore passes one policy interface. While "sales open" is off the closed
 * policy refuses with BOOK_SALES_CLOSED, so no wallet or EPS sale can start by accident. One order
 * gives exactly one entitlement, also after double taps, repeated gateway answers or a restart; a
 * wallet refund revokes it.
 */
import { randomUUID } from 'node:crypto';

import { bookById, grantEntitlement } from './books.catalog.js';
import { readBookSettings } from './books.settings.js';
import { BooksError, bookOrderNo, numberOrNull, prisma } from './books.shared.js';
import { creditWallet, debitWallet } from '../service-flow/wallet.service.js';
import { EpsGateway, readEpsConfig } from '../telemed/payments/eps-gateway.js';
import { FakeGatewayAdapter, type PaymentGatewayAdapter } from '../telemed/payments/gateway.js';

/** One place that decides whether a paid book may be sold, and how. A website or Play sale plugs in here. */
export interface BookSalePolicy {
  readonly id: string;
  assertCanSell(): Promise<void>;
  readonly payments: Array<'WALLET' | 'ONLINE'>;
}

class ClosedSalePolicy implements BookSalePolicy {
  readonly id = 'closed';
  readonly payments: Array<'WALLET' | 'ONLINE'> = [];
  async assertCanSell(): Promise<void> {
    throw new BooksError(409, 'BOOK_SALES_CLOSED', 'মূল্যবান বই এখনো কেনা যাবে না। শিগগিরই জানানো হবে।');
  }
}

class OpenSalePolicy implements BookSalePolicy {
  readonly id = 'wallet-eps';
  constructor(readonly payments: Array<'WALLET' | 'ONLINE'>) {}
  async assertCanSell(): Promise<void> {
    return;
  }
}

export async function salePolicy(): Promise<BookSalePolicy> {
  const settings = await readBookSettings();
  if (!settings.salesOpen) return new ClosedSalePolicy();
  return new OpenSalePolicy(settings.paymentMethods);
}

let cachedGateway: { value: PaymentGatewayAdapter | null } | null = null;
export function booksGateway(): PaymentGatewayAdapter | null {
  if (cachedGateway) return cachedGateway.value;
  const isProd = (process.env['NODE_ENV'] ?? '').toLowerCase() === 'production';
  const mode = (process.env['BOOKS_GATEWAY'] ?? process.env['SHOP_GATEWAY'] ?? process.env['TELEMED_GATEWAY'] ?? '').toLowerCase();
  const config = readEpsConfig(process.env);
  cachedGateway = { value: !isProd && mode === 'fake' ? new FakeGatewayAdapter('CAPTURED') : config ? new EpsGateway(config) : null };
  return cachedGateway.value;
}

export async function bookPrice(bookId: string): Promise<{ priceBdt: number; method: string[] }> {
  const book = await bookById(bookId);
  if (book.access !== 'PAID') throw new BooksError(409, 'BOOK_NOT_PAID', 'এই বইটি বিনামূল্যের।');
  const price = numberOrNull(book.priceBdt);
  if (price === null) throw new BooksError(409, 'BOOK_PRICE_UNSET', 'বইটির দাম এখনো ঠিক করা হয়নি।');
  const policy = await salePolicy();
  const methods = policy.payments.filter((m) => (m === 'ONLINE' ? booksGateway() !== null : true));
  return { priceBdt: price, method: methods };
}

export interface PlacedOrder {
  orderId: string;
  orderNo: string;
  status: string;
  amountBdt: number;
  paymentMethod: string;
  redirectUrl: string | null;
  merchantTransactionId: string | null;
}

/** One order per idempotency key: the same key returns the same order and never charges twice. */
export async function placeBookOrder(input: { bookId: string; userId: string; method: 'WALLET' | 'ONLINE'; idempotencyKey: string }): Promise<PlacedOrder> {
  const policy = await salePolicy();
  await policy.assertCanSell();
  const book = await bookById(input.bookId);
  if (book.status !== 'PUBLISHED') throw new BooksError(404, 'BOOK_NOT_FOUND', 'বইটি পাওয়া যায়নি।');
  if (book.access !== 'PAID') throw new BooksError(409, 'BOOK_NOT_PAID', 'এই বইটি বিনামূল্যের।');
  const price = numberOrNull(book.priceBdt);
  if (price === null) throw new BooksError(409, 'BOOK_PRICE_UNSET', 'বইটির দাম এখনো ঠিক করা হয়নি।');
  if (!policy.payments.includes(input.method)) throw new BooksError(422, 'PAYMENT_METHOD_NOT_ALLOWED', 'এই পদ্ধতিতে পেমেন্ট বন্ধ আছে।');

  // P17: the idempotency key is looked up together with the user, so one user's key can never return
  // another user's order.
  const existing = await prisma().bookOrder.findFirst({ where: { idempotencyKey: input.idempotencyKey, userId: input.userId } });
  if (existing) {
    return {
      orderId: existing.id,
      orderNo: existing.orderNo,
      status: existing.status,
      amountBdt: Number(existing.priceBdt),
      paymentMethod: existing.method,
      redirectUrl: null,
      merchantTransactionId: null,
    };
  }

  const already = await prisma().bookEntitlement.findUnique({ where: { userId_bookId: { userId: input.userId, bookId: book.id } } });
  if (already?.active) throw new BooksError(409, 'BOOK_ALREADY_OWNED', 'বইটি আপনার অ্যাকাউন্টে আগেই আছে।');

  const order = await prisma().bookOrder.create({
    data: {
      orderNo: bookOrderNo(),
      userId: input.userId,
      bookId: book.id,
      priceBdt: price.toFixed(2),
      method: input.method,
      idempotencyKey: input.idempotencyKey,
    },
  });

  if (input.method === 'WALLET') {
    const moved = await debitWallet({
      userId: input.userId,
      amountBdt: price,
      reason: 'PAYMENT',
      idempotencyKey: `book-order:${order.id}`,
      note: `বই: ${book.titleBn}`,
    });
    if (!moved.ok) {
      await prisma().bookOrder.update({ where: { id: order.id }, data: { status: 'FAILED' } });
      throw new BooksError(moved.httpStatus, moved.code, moved.message);
    }
    await markPaid(order.id, book.id, input.userId, price, null);
    return { orderId: order.id, orderNo: order.orderNo, status: 'PAID', amountBdt: price, paymentMethod: 'WALLET', redirectUrl: null, merchantTransactionId: null };
  }

  const started = await startOnlinePayment(input.userId, order.id);
  return {
    orderId: order.id,
    orderNo: order.orderNo,
    status: 'PLACED',
    amountBdt: price,
    paymentMethod: 'ONLINE',
    redirectUrl: started.redirectUrl,
    merchantTransactionId: started.merchantTransactionId,
  };
}

async function startOnlinePayment(userId: string, orderId: string): Promise<{ redirectUrl: string | null; merchantTransactionId: string }> {
  const gateway = booksGateway();
  if (!gateway) throw new BooksError(422, 'PAYMENT_UNAVAILABLE', 'অনলাইন পেমেন্ট এখন পাওয়া যাচ্ছে না।');
  const order = await prisma().bookOrder.findFirst({ where: { id: orderId, userId } });
  if (!order) throw new BooksError(404, 'ORDER_NOT_FOUND', 'অর্ডারটি পাওয়া যায়নি।');
  const merchantTransactionId = `BKP${order.orderNo.replace(/[^0-9]/g, '')}${randomUUID().slice(0, 8)}`;
  await prisma().bookOrderPayment.create({
    data: {
      orderId: order.id,
      provider: gateway.provider,
      merchantTransactionId,
      amountBdt: Number(order.priceBdt).toFixed(2),
      status: 'INITIATED',
      idempotencyKey: `book-pay:${merchantTransactionId}`,
    },
  });
  try {
    const started = await gateway.initialize({
      merchantTransactionId,
      amountPoisha: BigInt(Math.round(Number(order.priceBdt) * 100)),
      currency: 'BDT',
      customerId: userId,
      description: `Book order ${order.orderNo}`,
    });
    return { redirectUrl: started.redirectUrl, merchantTransactionId };
  } catch {
    await prisma().bookOrderPayment.updateMany({ where: { merchantTransactionId }, data: { status: 'FAILED' } });
    throw new BooksError(502, 'PAYMENT_START_FAILED', 'পেমেন্ট শুরু করা যায়নি, আবার চেষ্টা করুন।');
  }
}

/** Paid once: one entitlement, one order status, also when the gateway answers twice. */
async function markPaid(orderId: string, bookId: string, userId: string, price: number, gatewayTransactionId: string | null): Promise<void> {
  await prisma().$transaction(async (tx) => {
    const order = await tx.bookOrder.findUnique({ where: { id: orderId }, select: { status: true } });
    if (!order || order.status === 'PAID') return;
    await tx.bookOrder.update({
      where: { id: orderId },
      data: { status: 'PAID', paidAt: new Date(), gatewayTransactionId },
    });
    await tx.bookEntitlement.upsert({
      where: { userId_bookId: { userId, bookId } },
      create: { userId, bookId, source: 'PURCHASE', priceBdt: price.toFixed(2), orderId },
      update: { active: true, source: 'PURCHASE', priceBdt: price.toFixed(2), orderId, revokedReason: null, revokedAt: null },
    });
    await tx.bookChangeLog.create({ data: { bookId, actorId: userId, action: 'BOOK_PURCHASED', detail: { orderId } } });
  });
}

export async function verifyBookPayment(userId: string, orderId: string, merchantTransactionId: string): Promise<{ paymentStatus: string }> {
  const gateway = booksGateway();
  if (!gateway) throw new BooksError(422, 'PAYMENT_UNAVAILABLE', 'অনলাইন পেমেন্ট এখন পাওয়া যাচ্ছে না।');
  const payment = await prisma().bookOrderPayment.findFirst({
    where: { merchantTransactionId, orderId, order: { userId } },
    select: { id: true, orderId: true, amountBdt: true, order: { select: { bookId: true } } },
  });
  if (!payment) throw new BooksError(404, 'PAYMENT_NOT_FOUND', 'পেমেন্টটি পাওয়া যায়নি।');
  const result = await gateway.verify(merchantTransactionId);
  if (result.status === 'CAPTURED') {
    if (result.amountPoisha !== BigInt(Math.round(Number(payment.amountBdt) * 100))) {
      await prisma().bookOrderPayment.update({ where: { id: payment.id }, data: { status: 'FAILED' } });
      throw new BooksError(409, 'PAYMENT_AMOUNT_MISMATCH', 'পেমেন্টের পরিমাণ মেলেনি।');
    }
    await prisma().bookOrderPayment.update({
      where: { id: payment.id },
      data: { status: 'CAPTURED', capturedAt: new Date(), gatewayTransactionId: result.gatewayTransactionId ?? null },
    });
    await markPaid(payment.orderId, payment.order.bookId, userId, Number(payment.amountBdt), result.gatewayTransactionId ?? null);
    return { paymentStatus: 'PAID' };
  }
  if (result.status === 'FAILED') {
    await prisma().$transaction(async (tx) => {
      await tx.bookOrderPayment.update({ where: { id: payment.id }, data: { status: 'FAILED' } });
      await tx.bookOrder.update({ where: { id: payment.orderId }, data: { status: 'FAILED' } });
    });
    return { paymentStatus: 'FAILED' };
  }
  return { paymentStatus: 'PENDING' };
}

/** A refund of a wallet purchase revokes the entitlement and credits the wallet once. */
export async function refundBookOrder(orderId: string, actorId: string, reason: string): Promise<{ refunded: boolean }> {
  const order = await prisma().bookOrder.findUnique({ where: { id: orderId } });
  if (!order) throw new BooksError(404, 'ORDER_NOT_FOUND', 'অর্ডারটি পাওয়া যায়নি।');
  if (order.status !== 'PAID') throw new BooksError(409, 'ORDER_NOT_PAID', 'এই অর্ডারের টাকা ফেরত দেওয়া যায় না।');
  // P17: a real money refund for an online payment is not built yet. Never mark it REFUNDED (which would
  // revoke the book) without actually returning the money; refuse and say why.
  if (order.method !== 'WALLET') {
    throw new BooksError(409, 'REFUND_ONLINE_NOT_SUPPORTED', 'অনলাইন পেমেন্টের টাকা এখনো স্বয়ংক্রিয়ভাবে ফেরত দেওয়া যায় না; গেটওয়ে থেকে ফেরত দিন, তারপর হাতে নিশ্চিত করুন।');
  }
  {
    const moved = await creditWallet({
      userId: order.userId,
      amountBdt: Number(order.priceBdt),
      reason: 'REFUND',
      idempotencyKey: `book-refund:${order.id}`,
      note: reason.slice(0, 200),
    });
    if (!moved.ok) throw new BooksError(moved.httpStatus, moved.code, moved.message);
  }
  await prisma().$transaction(async (tx) => {
    await tx.bookOrder.update({ where: { id: order.id }, data: { status: 'REFUNDED', refundedAt: new Date() } });
    await tx.bookEntitlement.updateMany({
      where: { userId: order.userId, bookId: order.bookId, orderId: order.id },
      data: { active: false, revokedReason: `REFUND: ${reason}`.slice(0, 300), revokedAt: new Date() },
    });
    await tx.bookChangeLog.create({ data: { bookId: order.bookId, actorId, action: 'ORDER_REFUNDED', detail: { orderId: order.id, reason } } });
  });
  return { refunded: true };
}

export async function listMyOrders(userId: string) {
  return prisma().bookOrder.findMany({
    where: { userId },
    orderBy: { placedAt: 'desc' },
    take: 50,
    select: { id: true, orderNo: true, status: true, method: true, priceBdt: true, placedAt: true, bookId: true },
  });
}

export { grantEntitlement };
