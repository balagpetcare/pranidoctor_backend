/**
 * Paying for a package or a monthly bill: online inside the app (EPS), or a manual transfer the admin confirms.
 *
 * Every path ends in `settleInvoice`, which runs under a row lock and changes an invoice to PAID once. Doctor time is
 * added only there, so a double tap, a repeated gateway answer or a restart never adds a second month.
 */
import { randomBytes, randomUUID } from 'node:crypto';

import { Prisma, type PartnerInvoice } from '../../generated/prisma/index.js';
import { getPrisma } from '../../shared/database/prisma.js';
import { EpsGateway, readEpsConfig } from '../telemed/payments/eps-gateway.js';
import { FakeGatewayAdapter, type PaymentGatewayAdapter } from '../telemed/payments/gateway.js';

import { notifyPartner } from './partner-package.notify.js';
import { cleanTrxRef, dhakaDateKey, nextPackagePeriod, type ManualMethod } from './partner-package.rules.js';
import { getPackageSettings } from './partner-package.settings.js';

type Tx = Prisma.TransactionClient;
export type PackageResult<T> = { ok: true; data: T } | { ok: false; httpStatus: number; code: string; message: string };
export const fail = (httpStatus: number, code: string, message: string): PackageResult<never> => ({ ok: false, httpStatus, code, message });
const ok = <T>(data: T): PackageResult<T> => ({ ok: true, data });

export const PACKAGE_PAYMENT_PREFIX = 'PP';
const RECHECK_WINDOW_MS = 48 * 3600_000;

let gateway: PaymentGatewayAdapter | null | undefined;
export function packageGateway(): PaymentGatewayAdapter | null {
  if (gateway !== undefined) return gateway;
  const isProd = (process.env['NODE_ENV'] ?? '').toLowerCase() === 'production';
  const config = readEpsConfig(process.env);
  if (!isProd && (process.env['TELEMED_GATEWAY'] ?? '').toLowerCase() === 'fake') gateway = new FakeGatewayAdapter('CAPTURED');
  else if (!config) gateway = null;
  else {
    gateway = new EpsGateway(config, {
      customerLookup: async (userId) => {
        const user = await getPrisma().user.findUnique({ where: { id: userId }, select: { email: true, phone: true } });
        return user ? { ...(user.email ? { email: user.email } : {}), ...(user.phone ? { phone: user.phone } : {}) } : null;
      },
    });
  }
  return gateway;
}

export function newInvoiceNo(now: Date): string {
  return `PKG-${dhakaDateKey(now).slice(2, 7).replace('-', '')}-${randomBytes(4).toString('hex').toUpperCase()}`;
}

const toPoisha = (amount: Prisma.Decimal): bigint => BigInt(amount.mul(100).toFixed(0));

async function lockInvoice(tx: Tx, id: string, userId?: string): Promise<PartnerInvoice | null> {
  await tx.$queryRaw`SELECT id FROM "PartnerInvoice" WHERE id = ${id} FOR UPDATE`;
  return tx.partnerInvoice.findFirst({ where: { id, ...(userId ? { userId } : {}) } });
}

/** A doctor picks a package. One open package invoice at a time; picking another one replaces it. */
export async function choosePackage(userId: string, code: string, now = new Date()): Promise<PackageResult<{ invoiceId: string }>> {
  return getPrisma().$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId} FOR UPDATE`;
    const doctor = await tx.doctorProfile.findUnique({ where: { userId }, select: { id: true, providerStatus: true } });
    if (!doctor || doctor.providerStatus !== 'ACTIVE') return fail(409, 'NOT_APPROVED', 'অনুমোদন পাওয়ার পর প্যাকেজ নেওয়া যাবে।');
    const pack = await tx.partnerPackage.findUnique({ where: { code } });
    if (!pack || !pack.isActive || pack.kind !== 'DOCTOR') return fail(404, 'PACKAGE_NOT_FOUND', 'এই প্যাকেজটি এখন নেওয়া যাচ্ছে না।');
    if (pack.maxDistricts !== null) {
      const districts = await tx.doctorProfileArea.count({ where: { doctorId: doctor.id } });
      if (districts > pack.maxDistricts) {
        const bn = (n: number) => n.toLocaleString('bn-BD');
        return fail(409, 'TOO_MANY_DISTRICTS',
          `আপনার এলাকায় ${bn(districts)}টি জেলা আছে, এই প্যাকেজে ${bn(pack.maxDistricts)}টি। জেলা কমান অথবা বড় প্যাকেজ নিন।`);
      }
    }
    const sub = await tx.partnerSubscription.findUnique({ where: { kind_providerId: { kind: 'DOCTOR', providerId: doctor.id } } });
    const amount = sub?.customFeeBdt ?? pack.priceBdt;
    const open = await tx.partnerInvoice.findMany({
      where: { kind: 'DOCTOR', providerId: doctor.id, type: 'PACKAGE', status: { in: ['DUE', 'SUBMITTED'] } },
    });
    if (open.some((i) => i.status === 'SUBMITTED')) return fail(409, 'PAYMENT_IN_REVIEW', 'আপনার আগের পেমেন্ট যাচাই হচ্ছে। যাচাই শেষ হলে নতুন প্যাকেজ নিন।');
    const same = open.find((i) => i.packageId === pack.id && i.amountBdt.equals(amount));
    if (same) return ok({ invoiceId: same.id });
    await tx.partnerInvoice.updateMany({ where: { id: { in: open.map((i) => i.id) } }, data: { status: 'CANCELLED' } });
    const invoice = await tx.partnerInvoice.create({
      data: { invoiceNo: newInvoiceNo(now), type: 'PACKAGE', kind: 'DOCTOR', providerId: doctor.id, userId, packageId: pack.id, amountBdt: amount },
    });
    return ok({ invoiceId: invoice.id });
  });
}

export type Settlement = { method: string; reviewedById?: string; reviewNote?: string | null; trxRef?: string | null };

/** DUE, SUBMITTED or CANCELLED → PAID. A cancelled invoice counts too: its checkout page may still have been open. */
export async function settleInvoice(tx: Tx, id: string, how: Settlement, now = new Date()): Promise<PartnerInvoice | null> {
  const invoice = await lockInvoice(tx, id);
  if (!invoice || invoice.status === 'PAID' || invoice.status === 'WAIVED') return null;
  let period = { start: invoice.periodStart, end: invoice.periodEnd };
  if (invoice.type === 'PACKAGE') {
    const key = { kind: invoice.kind, providerId: invoice.providerId };
    // One subscription row can receive two different invoices at once, so its own row is locked as well.
    await tx.partnerSubscription.upsert({ where: { kind_providerId: key }, create: { ...key, userId: invoice.userId }, update: {} });
    await tx.$queryRaw`SELECT id FROM "PartnerSubscription" WHERE kind = ${invoice.kind}::"ProviderKind" AND "providerId" = ${invoice.providerId} FOR UPDATE`;
    const [sub, pack] = await Promise.all([
      tx.partnerSubscription.findUniqueOrThrow({ where: { kind_providerId: key } }),
      invoice.packageId ? tx.partnerPackage.findUnique({ where: { id: invoice.packageId } }) : null,
    ]);
    period = nextPackagePeriod(now, sub.visibleUntil, pack?.durationMonths ?? 1);
    await tx.partnerSubscription.update({ where: { id: sub.id }, data: { visibleUntil: period.end, packageId: invoice.packageId } });
  }
  return tx.partnerInvoice.update({
    where: { id },
    data: {
      status: 'PAID',
      paidAt: now,
      method: how.method,
      periodStart: period.start,
      periodEnd: period.end,
      ...(how.reviewedById ? { reviewedById: how.reviewedById } : {}),
      ...(how.reviewNote !== undefined ? { reviewNote: how.reviewNote } : {}),
      ...(how.trxRef ? { trxRef: how.trxRef } : {}),
    },
  });
}

export async function notifyPaid(invoice: PartnerInvoice): Promise<void> {
  const until = invoice.type === 'PACKAGE' && invoice.periodEnd ? dhakaDateKey(invoice.periodEnd).split('-').reverse().join('/') : null;
  await notifyPartner({
    userId: invoice.userId,
    key: `paid:${invoice.id}`,
    title: 'পেমেন্ট পাওয়া গেছে',
    body: until ? `আপনার প্যাকেজ ${until} পর্যন্ত চালু থাকবে।` : 'আপনার মাসিক বিল পরিশোধ হয়েছে।',
  });
}

export type Checkout = { redirectUrl: string; returnUrl: string | null };

export async function startOnlinePayment(userId: string, invoiceId: string): Promise<PackageResult<Checkout>> {
  const adapter = packageGateway();
  if (!adapter || !(await getPackageSettings()).onlinePayment) return fail(422, 'PAYMENT_UNAVAILABLE', 'অনলাইন পেমেন্ট এখন চালু নেই।');
  const prisma = getPrisma();
  const invoice = await prisma.partnerInvoice.findFirst({ where: { id: invoiceId, userId } });
  if (!invoice) return fail(404, 'INVOICE_NOT_FOUND', 'বিলটি পাওয়া যায়নি।');
  if (invoice.status !== 'DUE') return fail(409, 'INVOICE_NOT_DUE', 'এই বিলে এখন টাকা দেওয়ার দরকার নেই।');
  const merchantTransactionId = PACKAGE_PAYMENT_PREFIX + randomUUID().replace(/-/g, '').slice(0, 24).toUpperCase();
  await prisma.partnerInvoicePayment.create({
    data: { invoiceId, provider: adapter.provider, merchantTransactionId, amountBdt: invoice.amountBdt },
  });
  try {
    const started = await adapter.initialize({
      merchantTransactionId,
      amountPoisha: toPoisha(invoice.amountBdt),
      currency: 'BDT',
      customerId: userId,
      description: `PraniDoctor partner ${invoice.invoiceNo}`,
    });
    return ok({ redirectUrl: started.redirectUrl, returnUrl: started.returnUrl ?? null });
  } catch (error) {
    console.error('[partner-packages] payment start failed', error);
    await prisma.partnerInvoicePayment.updateMany({ where: { merchantTransactionId }, data: { status: 'FAILED' } });
    return fail(502, 'PAYMENT_START_FAILED', 'পেমেন্ট শুরু করা যায়নি। আবার চেষ্টা করুন।');
  }
}

/** Asks the gateway server to server. The browser return page is never taken as proof. */
export async function applyPackagePayment(merchantTransactionId: string, now = new Date()): Promise<string> {
  const prisma = getPrisma();
  const payment = await prisma.partnerInvoicePayment.findUnique({ where: { merchantTransactionId } });
  const adapter = packageGateway();
  if (!payment || !adapter) return 'NOT_FOUND';
  if (payment.status !== 'INITIATED') return payment.status;
  const result = await adapter.verify(merchantTransactionId);
  if (result.status === 'PENDING') return 'INITIATED';
  if (result.status === 'FAILED') {
    await prisma.partnerInvoicePayment.updateMany({ where: { id: payment.id, status: 'INITIATED' }, data: { status: 'FAILED' } });
    return 'FAILED';
  }
  if (result.amountPoisha !== toPoisha(payment.amountBdt) || result.merchantTransactionId !== merchantTransactionId) {
    console.error('[partner-packages] captured amount does not match', { merchantTransactionId });
    return 'AMOUNT_MISMATCH';
  }
  const done = await prisma.$transaction(async (tx) => {
    const claimed = await tx.partnerInvoicePayment.updateMany({
      where: { id: payment.id, status: 'INITIATED' },
      data: { status: 'CAPTURED', capturedAt: now, gatewayTransactionId: result.gatewayTransactionId ?? null },
    });
    if (!claimed.count) return { status: 'CAPTURED', invoice: null };
    const invoice = await settleInvoice(tx, payment.invoiceId, { method: adapter.provider }, now);
    if (invoice) return { status: 'CAPTURED', invoice };
    // The invoice was settled another way first. The money did arrive, so the admin must see it.
    await tx.partnerInvoicePayment.update({ where: { id: payment.id }, data: { status: 'DUPLICATE' } });
    return { status: 'DUPLICATE', invoice: null };
  });
  if (done.invoice) await notifyPaid(done.invoice);
  return done.status;
}

export async function verifyInvoicePayments(userId: string, invoiceId: string): Promise<PackageResult<{ status: string }>> {
  const prisma = getPrisma();
  const payments = await prisma.partnerInvoicePayment.findMany({
    where: { invoiceId, invoice: { userId }, status: 'INITIATED' },
    orderBy: { createdAt: 'desc' },
    take: 5,
  });
  try {
    for (const p of payments) await applyPackagePayment(p.merchantTransactionId);
  } catch (error) {
    console.error('[partner-packages] payment check failed', error);
    return fail(502, 'PAYMENT_CHECK_FAILED', 'পেমেন্টের খবর নেওয়া যায়নি। একটু পরে আবার দেখুন।');
  }
  const invoice = await prisma.partnerInvoice.findFirst({ where: { id: invoiceId, userId }, select: { status: true } });
  return invoice ? ok({ status: invoice.status }) : fail(404, 'INVOICE_NOT_FOUND', 'বিলটি পাওয়া যায়নি।');
}

/** Payments whose app was closed before it came back from the checkout page. */
export async function recheckOpenPayments(now = new Date()): Promise<void> {
  const rows = await getPrisma().partnerInvoicePayment.findMany({
    where: { status: 'INITIATED', createdAt: { gte: new Date(now.getTime() - RECHECK_WINDOW_MS), lte: new Date(now.getTime() - 3 * 60_000) } },
    orderBy: { createdAt: 'desc' },
    take: 50,
  });
  for (const row of rows) {
    await applyPackagePayment(row.merchantTransactionId).catch((error) => console.error('[partner-packages] recheck failed', error));
  }
}

export async function submitManualPayment(
  userId: string,
  invoiceId: string,
  input: { method: ManualMethod; trxRef: string; payerNumber?: string | undefined },
  now = new Date(),
): Promise<PackageResult<{ status: string }>> {
  const trxRef = cleanTrxRef(input.trxRef);
  if (!trxRef) return fail(422, 'INVALID_TRX', 'ট্রানজেকশন নম্বরটি ঠিক নয়।');
  const settings = await getPackageSettings();
  if (!settings.manualAccounts.some((a) => a.method === input.method)) return fail(422, 'METHOD_NOT_ALLOWED', 'এই মাধ্যমে এখন টাকা নেওয়া হচ্ছে না।');
  try {
    return await getPrisma().$transaction(async (tx) => {
      const invoice = await lockInvoice(tx, invoiceId, userId);
      if (!invoice) return fail(404, 'INVOICE_NOT_FOUND', 'বিলটি পাওয়া যায়নি।');
      if (invoice.status !== 'DUE') return fail(409, 'INVOICE_NOT_DUE', 'এই বিলে এখন টাকা দেওয়ার দরকার নেই।');
      await tx.partnerInvoice.update({
        where: { id: invoiceId },
        data: { status: 'SUBMITTED', method: input.method, trxRef, payerNumber: input.payerNumber ?? null, submittedAt: now, reviewNote: null },
      });
      return ok({ status: 'SUBMITTED' });
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      return fail(409, 'TRX_USED', 'এই ট্রানজেকশন নম্বরটি আগে ব্যবহার করা হয়েছে।');
    }
    throw error;
  }
}
