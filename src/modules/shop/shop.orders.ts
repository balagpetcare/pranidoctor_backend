/**
 * Buying: the server-side quote, order placement, order reads, cancellation, reorder,
 * review writing, returns, and the online payment step.
 *
 * Nothing here trusts a price from the phone. `quote()` is the only place a payable amount is
 * computed, and `placeOrder()` runs it again before writing.
 */
import { randomUUID } from 'node:crypto';

import { Prisma } from '../../generated/prisma/index.js';
import { creditWallet, debitWallet } from '../service-flow/wallet.service.js';
import { EpsGateway, readEpsConfig } from '../telemed/payments/eps-gateway.js';
import { FakeGatewayAdapter, type PaymentGatewayAdapter } from '../telemed/payments/gateway.js';
import { checkCoupon, maskPhone } from './shop.account.js';
import { notifyOrderStatus } from './shop.notify.js';
import { readShopSettings } from './shop.settings.js';
import {
  prisma,
  isPurchasable,
  medicineImageUrls,
  pickImageUrl,
  prescriptionRequired,
  stockFor,
  numberOrNull,
  toNumber,
  ShopError,
  type ShopKind,
  type StockState,
} from './shop.shared.js';

const round2 = (n: number): number => Math.round(n * 100) / 100;

export type CartLine = { kind: ShopKind; variantId: string; quantity: number };

export type QuoteLine = {
  kind: ShopKind;
  variantId: string;
  catalogId: string;
  name: string;
  pack: string | null;
  photo: string | null;
  unitPriceBdt: number;
  quantity: number;
  lineTotalBdt: number;
  stock: StockState;
  available: boolean;
  needsPrescription: boolean;
};

export type Quote = {
  lines: QuoteLine[];
  subtotalBdt: number;
  discountBdt: number;
  deliveryBdt: number;
  totalBdt: number;
  coupon: { code: string; titleBn: string; discountBdt: number } | null;
  delivery: { feeBdt: number | null; freeOverBdt: number | null; freeApplied: boolean };
  paymentMethods: Array<'COD' | 'WALLET' | 'ONLINE'>;
  blocked: Array<{ code: string; messageBn: string }>;
};

const MAX_LINES = 40;
const MAX_QTY = 20;

/**
 * One gateway, chosen the same way the telemed module chooses: the fake adapter in development when
 * SHOP_GATEWAY/TELEMED_GATEWAY is `fake`, else the EPS adapter when its sandbox config is present,
 * else nothing — and without a gateway the ONLINE payment method is simply not offered.
 */
let cachedGateway: { value: PaymentGatewayAdapter | null } | null = null;
export function shopGateway(): PaymentGatewayAdapter | null {
  if (cachedGateway) return cachedGateway.value;
  const isProd = (process.env['NODE_ENV'] ?? '').toLowerCase() === 'production';
  const mode = (process.env['SHOP_GATEWAY'] ?? process.env['TELEMED_GATEWAY'] ?? '').toLowerCase();
  const config = readEpsConfig(process.env);
  const value: PaymentGatewayAdapter | null =
    !isProd && mode === 'fake' ? new FakeGatewayAdapter('CAPTURED') : config ? new EpsGateway(config) : null;
  cachedGateway = { value };
  return value;
}

function paymentMethodsFor(settings: { paymentMethods: Array<'COD' | 'WALLET' | 'ONLINE'> }): Array<'COD' | 'WALLET' | 'ONLINE'> {
  const hasGateway = shopGateway() !== null;
  return settings.paymentMethods.filter((m) => (m === 'ONLINE' ? hasGateway : true));
}

// ---------------------------------------------------------------------------
// Quote
// ---------------------------------------------------------------------------

type LineInput = { kind: ShopKind; variantId: string; quantity: number };

export function normaliseLines(raw: unknown): LineInput[] {
  if (!Array.isArray(raw)) throw new ShopError(422, 'VALIDATION_ERROR', 'কার্টে কোনো পণ্য নেই।');
  const lines: LineInput[] = [];
  for (const item of raw.slice(0, MAX_LINES)) {
    if (typeof item !== 'object' || item === null) continue;
    const row = item as Record<string, unknown>;
    const kind = row['kind'] === 'MEDICINE' ? 'MEDICINE' : row['kind'] === 'PRODUCT' ? 'PRODUCT' : null;
    const variantId = typeof row['variantId'] === 'string' ? row['variantId'].trim() : '';
    const quantity = Number(row['quantity']);
    if (!kind || !variantId) continue;
    if (!Number.isInteger(quantity) || quantity < 1) continue;
    lines.push({ kind, variantId, quantity: Math.min(quantity, MAX_QTY) });
  }
  if (!lines.length) throw new ShopError(422, 'VALIDATION_ERROR', 'কার্টে কোনো পণ্য নেই।');
  return lines;
}

/**
 * Resolves each line against the live catalogue. A variant that lost our price is reported as
 * `NOT_FOR_SALE` and left out of `lines`; it is never priced at 0 and never ordered.
 */
async function resolveLines(lines: LineInput[]): Promise<{
  lines: QuoteLine[];
  blocked: Array<{ code: string; messageBn: string }>;
}> {
  const productIds = lines.filter((l) => l.kind === 'PRODUCT').map((l) => l.variantId);
  const medicineIds = lines.filter((l) => l.kind === 'MEDICINE').map((l) => l.variantId);

  const [products, medicines] = await Promise.all([
    productIds.length
      ? prisma().catalogProductVariant.findMany({
          where: { id: { in: productIds }, isActive: true },
          select: {
            id: true,
            packSize: true,
            packUnit: true,
            sellPriceBdt: true,
            product: {
              select: {
                id: true,
                nameBn: true,
                nameEn: true,
                isActive: true,
                archivedAt: true,
                images: { where: { variantId: null }, orderBy: [{ isCover: 'desc' }, { sortOrder: 'asc' }], take: 1, select: { publicUrl: true, sourceUrl: true } },
              },
            },
          },
        })
      : Promise.resolve([]),
    medicineIds.length
      ? prisma().catalogMedicineVariant.findMany({
          where: { id: { in: medicineIds } },
          select: {
            id: true,
            strength: true,
            packSize: true,
            packUnit: true,
            priceSellBdt: true,
            images: true,
            medicine: {
              select: {
                id: true,
                brandName: true,
                isActive: true,
                reviewStatus: true,
                prescriptionRequired: true,
                productType: true,
                generic: { select: { prescriptionRequired: true } },
              },
            },
          },
        })
      : Promise.resolve([]),
  ]);

  const [productStock, medicineStock] = await Promise.all([
    stockFor('PRODUCT', productIds),
    stockFor('MEDICINE', medicineIds),
  ]);

  const out: QuoteLine[] = [];
  const blocked: Array<{ code: string; messageBn: string }> = [];
  for (const line of lines) {
    if (line.kind === 'PRODUCT') {
      const row = products.find((p) => p.id === line.variantId);
      if (!row || !row.product.isActive || row.product.archivedAt) {
        blocked.push({ code: 'NOT_AVAILABLE', messageBn: 'একটি পণ্য আর পাওয়া যাচ্ছে না। ঝুড়ি থেকে সরিয়ে নিন।' });
        continue;
      }
      const price = numberOrNull(row.sellPriceBdt);
      if (price === null) {
        const name = (row.product.nameBn ?? '').trim() || row.product.nameEn;
        blocked.push({ code: 'NOT_FOR_SALE', messageBn: `"${name}" এখন পাওয়া যাচ্ছে না, তাই অর্ডার করা যাচ্ছে না।` });
        continue;
      }
      const state = productStock.get(row.id) ?? 'UNKNOWN';
      const unitPriceBdt = price;
      out.push({
        kind: 'PRODUCT',
        variantId: row.id,
        catalogId: row.product.id,
        name: (row.product.nameBn ?? '').trim() || row.product.nameEn,
        pack: [row.packSize?.trim(), row.packUnit?.trim()].filter(Boolean).join(' ') || null,
        photo: pickImageUrl(row.product.images, 1)[0] ?? null,
        unitPriceBdt,
        quantity: line.quantity,
        lineTotalBdt: round2(unitPriceBdt * line.quantity),
        stock: state,
        available: isPurchasable(state),
        needsPrescription: false,
      });
      continue;
    }
    const row = medicines.find((m) => m.id === line.variantId);
    if (!row || !row.medicine.isActive || row.medicine.reviewStatus !== 'ACTIVE') {
      blocked.push({ code: 'NOT_AVAILABLE', messageBn: 'একটি ওষুধ আর পাওয়া যাচ্ছে না। ঝুড়ি থেকে সরিয়ে নিন।' });
      continue;
    }
    const price = numberOrNull(row.priceSellBdt);
    if (price === null) {
      blocked.push({ code: 'NOT_FOR_SALE', messageBn: `"${row.medicine.brandName}" এখন পাওয়া যাচ্ছে না, তাই অর্ডার করা যাচ্ছে না।` });
      continue;
    }
    const state = medicineStock.get(row.id) ?? 'UNKNOWN';
    const unitPriceBdt = price;
    out.push({
      kind: 'MEDICINE',
      variantId: row.id,
      catalogId: row.medicine.id,
      name: row.medicine.brandName,
      pack: [row.strength?.trim(), [row.packSize?.trim(), row.packUnit?.trim()].filter(Boolean).join(' ')].filter(Boolean).join(' · ') || null,
      photo: medicineImageUrls(row.images, 1)[0] ?? null,
      unitPriceBdt,
      quantity: line.quantity,
      lineTotalBdt: round2(unitPriceBdt * line.quantity),
      stock: state,
      available: isPurchasable(state),
      needsPrescription: prescriptionRequired(row.medicine),
    });
  }
  return { lines: out, blocked };
}

export async function quote(input: {
  userId: string | null;
  rawLines: unknown;
  couponCode?: string | undefined;
}): Promise<Quote> {
  const resolved = await resolveLines(normaliseLines(input.rawLines));
  const lines = resolved.lines;
  if (!lines.length && !resolved.blocked.length) {
    throw new ShopError(422, 'CART_EMPTY', 'কার্টে যে পণ্যগুলো ছিল সেগুলো এখন পাওয়া যাচ্ছে না।');
  }

  const settings = await readShopSettings();
  const subtotalBdt = round2(lines.reduce((sum, l) => sum + l.lineTotalBdt, 0));

  let discountBdt = 0;
  let coupon: Quote['coupon'] = null;
  if (input.couponCode && input.userId) {
    const checked = await checkCoupon(input.userId, input.couponCode, subtotalBdt);
    discountBdt = checked.discountBdt;
    coupon = { code: checked.code, titleBn: checked.titleBn, discountBdt };
  }

  const freeApplied =
    settings.freeDeliveryMinBdt !== null && subtotalBdt - discountBdt >= settings.freeDeliveryMinBdt;
  const deliveryBdt = settings.deliveryFeeBdt === null || freeApplied ? 0 : settings.deliveryFeeBdt;
  const totalBdt = round2(Math.max(0, subtotalBdt - discountBdt) + deliveryBdt);

  const blocked: Quote['blocked'] = [...resolved.blocked];
  if (lines.some((l) => l.stock === 'OUT_OF_STOCK')) {
    blocked.push({ code: 'OUT_OF_STOCK', messageBn: 'কিছু পণ্য এখন মজুদে নেই। সরিয়ে নিয়ে আবার চেষ্টা করুন।' });
  }
  if (lines.some((l) => l.needsPrescription)) {
    blocked.push({ code: 'PRESCRIPTION_REQUIRED', messageBn: 'প্রেসক্রিপশন ছাড়া এই ওষুধ কেনা যায় না।' });
  }

  return {
    lines,
    subtotalBdt,
    discountBdt,
    deliveryBdt,
    totalBdt,
    coupon,
    delivery: { feeBdt: settings.deliveryFeeBdt, freeOverBdt: settings.freeDeliveryMinBdt ?? null, freeApplied },
    paymentMethods: paymentMethodsFor(settings),
    blocked,
  };
}

// ---------------------------------------------------------------------------
// Place an order
// ---------------------------------------------------------------------------

export type PlaceOrderInput = {
  userId: string;
  idempotencyKey: string;
  rawLines: unknown;
  addressId: string;
  couponCode?: string | undefined;
  paymentMethod: 'COD' | 'WALLET' | 'ONLINE';
  note?: string | undefined;
  prescriptionId?: string | undefined;
  /** The total the customer saw. A different one means the price moved; the order is refused. */
  expectedTotalBdt?: number | undefined;
};

function orderNo(date: Date): string {
  const ymd = `${date.getUTCFullYear()}${String(date.getUTCMonth() + 1).padStart(2, '0')}${String(date.getUTCDate()).padStart(2, '0')}`;
  return `SH-${ymd}-${Math.floor(1000 + Math.random() * 9000)}`;
}

/** Which of these medicines a submitted prescription of this customer actually covers. */
async function prescriptionCoverage(userId: string, prescriptionId: string | undefined): Promise<Set<string>> {
  if (!prescriptionId) return new Set();
  const row = await prisma().telemedPrescription.findFirst({
    where: { id: prescriptionId, patientUserId: userId, status: 'SUBMITTED' },
    select: { data: true },
  });
  if (!row) throw new ShopError(422, 'PRESCRIPTION_NOT_FOUND', 'প্রেসক্রিপশনটি পাওয়া যায়নি।');
  const data = (row.data ?? {}) as { medicines?: Array<{ catalogMedicineId?: string }> };
  const ids = Array.isArray(data.medicines) ? data.medicines.map((m) => m.catalogMedicineId).filter((v): v is string => Boolean(v)) : [];
  return new Set(ids);
}

async function existingOrder(userId: string, idempotencyKey: string) {
  return prisma().shopOrder.findFirst({ where: { idempotencyKey, userId }, select: { id: true } });
}

export async function placeOrder(input: PlaceOrderInput): Promise<{
  orderId: string;
  orderNo: string;
  totalBdt: number;
  paymentMethod: string;
  paymentStatus: string;
  redirectUrl: string | null;
  /** Set for an online payment: the id the phone hands back to `verifyOnlinePayment`. */
  merchantTransactionId: string | null;
}> {
  const key = input.idempotencyKey.trim();
  if (!key) throw new ShopError(422, 'IDEMPOTENCY_KEY_REQUIRED', 'অর্ডার নম্বর তৈরি হয়নি, আবার চেষ্টা করুন।');

  const duplicate = await existingOrder(input.userId, key);
  if (duplicate) {
    const row = await prisma().shopOrder.findUniqueOrThrow({ where: { id: duplicate.id } });
    return {
      orderId: row.id,
      orderNo: row.orderNo,
      totalBdt: toNumber(row.totalBdt),
      paymentMethod: row.paymentMethod,
      paymentStatus: row.paymentStatus,
      redirectUrl: null,
      merchantTransactionId: null,
    };
  }

  const address = await prisma().shopAddress.findFirst({
    where: { id: input.addressId, userId: input.userId, deletedAt: null },
  });
  if (!address) throw new ShopError(422, 'ADDRESS_REQUIRED', 'ডেলিভারির ঠিকানা বেছে নিন।');

  const priced = await quote({ userId: input.userId, rawLines: input.rawLines, couponCode: input.couponCode });
  const hardBlock = priced.blocked.find(
    (b) => b.code === 'OUT_OF_STOCK' || b.code === 'NOT_FOR_SALE' || b.code === 'NOT_AVAILABLE',
  );
  if (hardBlock) throw new ShopError(409, hardBlock.code, hardBlock.messageBn);
  if (!priced.lines.length) throw new ShopError(422, 'CART_EMPTY', 'কার্টে কোনো পণ্য নেই।');

  const settings = await readShopSettings();
  if (
    input.expectedTotalBdt !== undefined &&
    Number.isFinite(input.expectedTotalBdt) &&
    Math.abs(input.expectedTotalBdt - priced.totalBdt) >= 0.01
  ) {
    throw new ShopError(409, 'PRICE_CHANGED', 'দাম বদলেছে। কার্টটি আবার দেখে নিন।', {
      totalBdt: priced.totalBdt,
      expectedBdt: input.expectedTotalBdt,
    });
  }
  const needs = priced.lines.filter((l) => l.needsPrescription);
  if (needs.length) {
    const covered = await prescriptionCoverage(input.userId, input.prescriptionId);
    const missing = needs.filter((l) => !covered.has(l.catalogId));
    if (missing.length) {
      throw new ShopError(409, 'PRESCRIPTION_REQUIRED', 'প্রেসক্রিপশন ছাড়া এই ওষুধ কেনা যায় না।', {
        items: missing.map((m) => ({ name: m.name, variantId: m.variantId })),
      });
    }
    const over = needs.filter((l) => l.quantity > settings.prescriptionMaxQuantity);
    if (over.length) {
      throw new ShopError(422, 'QUANTITY_LIMIT', `প্রেসক্রিপশনের ওষুধ সর্বোচ্চ ${settings.prescriptionMaxQuantity}টি কেনা যায়।`);
    }
  }

  if (!paymentMethodsFor(settings).includes(input.paymentMethod)) {
    throw new ShopError(422, 'PAYMENT_METHOD_UNAVAILABLE', 'এই পেমেন্ট পদ্ধতিটি এখন পাওয়া যাচ্ছে না।');
  }

  const now = new Date();
  let walletTxnId: string | null = null;
  let paymentStatus: 'PENDING' | 'PAID' = 'PENDING';

  if (input.paymentMethod === 'WALLET') {
    const moved = await debitWallet({
      userId: input.userId,
      amountBdt: priced.totalBdt,
      reason: 'PAYMENT',
      idempotencyKey: `shop-order:${key}`,
      note: `Shop order ${priced.totalBdt.toFixed(2)} BDT`,
    });
    if (!moved.ok) throw new ShopError(moved.httpStatus, moved.code, moved.message);
    walletTxnId = `shop-order:${key}`;
    paymentStatus = 'PAID';
  }

  let created: { id: string; orderNo: string };
  try {
    created = await prisma().$transaction(async (tx) => {
      let order: { id: string; orderNo: string } | null = null;
      for (let attempt = 0; attempt < 5 && !order; attempt += 1) {
        try {
          order = await tx.shopOrder.create({
            data: {
              orderNo: orderNo(now),
              userId: input.userId,
              paymentMethod: input.paymentMethod,
              paymentStatus,
              idempotencyKey: key,
              subtotalBdt: priced.subtotalBdt.toFixed(2),
              discountBdt: priced.discountBdt.toFixed(2),
              deliveryBdt: priced.deliveryBdt.toFixed(2),
              totalBdt: priced.totalBdt.toFixed(2),
              couponCode: priced.coupon?.code ?? null,
              address: {
                recipientName: address.recipientName,
                phone: address.phone,
                areaText: address.areaText,
                addressLine: address.addressLine,
                landmark: address.landmark,
                divisionId: address.divisionId,
                districtId: address.districtId,
                upazilaId: address.upazilaId,
                unionId: address.unionId,
                // F7: the snapshot holds the new address facts so the staff order page can show them.
                cityCorporation: address.cityCorporation,
                wardNo: address.wardNo,
                latitude: address.latitude,
                longitude: address.longitude,
                accuracyM: address.accuracyM,
                locationTakenAt: address.locationTakenAt,
              },
              contactName: address.recipientName,
              contactPhone: address.phone,
              landmark: address.landmark,
              note: input.note?.trim() || null,
              walletTxnId,
            },
            select: { id: true, orderNo: true },
          });
        } catch (error) {
          // A clashing short order number is retried; anything else is a real failure.
          if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') continue;
          throw error;
        }
      }
      if (!order) throw new ShopError(500, 'ORDER_NUMBER_FAILED', 'অর্ডার তৈরি হয়নি, আবার চেষ্টা করুন।');

      await tx.shopOrderItem.createMany({
        data: priced.lines.map((line) => ({
          orderId: order.id,
          kind: line.kind,
          variantId: line.variantId,
          catalogId: line.catalogId,
          nameBn: line.name,
          variantName: line.pack ?? line.name,
          unitPriceBdt: line.unitPriceBdt.toFixed(2),
          quantity: line.quantity,
          lineTotalBdt: line.lineTotalBdt.toFixed(2),
          photoUrl: line.photo,
          prescriptionId: line.needsPrescription ? (input.prescriptionId ?? null) : null,
        })),
      });

      await tx.shopOrderEvent.create({
        data: { orderId: order.id, status: 'PLACED', actorKind: 'CUSTOMER', actorId: input.userId },
      });
      if (paymentStatus === 'PAID') {
        await tx.shopOrderEvent.create({
          data: { orderId: order.id, status: 'PAYMENT_PAID', note: 'wallet', actorKind: 'SYSTEM' },
        });
      }

      if (priced.coupon) {
        const coupon = await tx.shopCoupon.findUnique({ where: { code: priced.coupon.code }, select: { id: true } });
        if (coupon) {
          await tx.shopCouponRedemption.create({
            data: { couponId: coupon.id, userId: input.userId, orderId: order.id, amountBdt: priced.discountBdt.toFixed(2) },
          });
          await tx.shopCoupon.update({ where: { id: coupon.id }, data: { usedCount: { increment: 1 } } });
        }
      }
      return order;
    });
  } catch (error) {
    // The unique idempotency key is the last line of defence against a double tap.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      const again = await existingOrder(input.userId, key);
      if (again) {
        const row = await prisma().shopOrder.findUniqueOrThrow({ where: { id: again.id } });
        return {
          orderId: row.id,
          orderNo: row.orderNo,
          totalBdt: toNumber(row.totalBdt),
          paymentMethod: row.paymentMethod,
          paymentStatus: row.paymentStatus,
          redirectUrl: null,
          merchantTransactionId: null,
        };
      }
    }
    throw error;
  }

  let redirectUrl: string | null = null;
  let merchantTransactionId: string | null = null;
  if (input.paymentMethod === 'ONLINE') {
    const started = await startOnlinePayment(input.userId, created.id);
    redirectUrl = started.redirectUrl;
    merchantTransactionId = started.merchantTransactionId;
  }

  await notifyOrderStatus({
    userId: input.userId,
    orderId: created.id,
    orderNo: created.orderNo,
    status: 'PLACED',
  });

  return {
    orderId: created.id,
    orderNo: created.orderNo,
    totalBdt: priced.totalBdt,
    paymentMethod: input.paymentMethod,
    paymentStatus,
    redirectUrl,
    merchantTransactionId,
  };
}

// ---------------------------------------------------------------------------
// Online payment
// ---------------------------------------------------------------------------

async function startOnlinePayment(
  userId: string,
  orderId: string,
): Promise<{ redirectUrl: string | null; merchantTransactionId: string }> {
  const gateway = shopGateway();
  if (!gateway) {
    throw new ShopError(422, 'PAYMENT_UNAVAILABLE', 'অনলাইন পেমেন্ট এখন পাওয়া যাচ্ছে না।');
  }
  const order = await prisma().shopOrder.findFirst({ where: { id: orderId, userId }, select: { id: true, orderNo: true, totalBdt: true } });
  if (!order) throw new ShopError(404, 'ORDER_NOT_FOUND', 'অর্ডারটি পাওয়া যায়নি।');

  const merchantTransactionId = `SHP${order.orderNo.replace(/[^0-9]/g, '')}${randomUUID().slice(0, 8)}`;
  const amountPoisha = BigInt(Math.round(toNumber(order.totalBdt) * 100));
  const payment = await prisma().shopOrderPayment.create({
    data: {
      orderId: order.id,
      provider: gateway.provider,
      merchantTransactionId,
      amountBdt: toNumber(order.totalBdt).toFixed(2),
      status: 'INITIATED',
      idempotencyKey: `shop-pay:${merchantTransactionId}`,
    },
    select: { id: true },
  });
  try {
    const started = await gateway.initialize({
      merchantTransactionId,
      amountPoisha,
      currency: 'BDT',
      customerId: userId,
      description: `Shop order ${order.orderNo}`,
    });
    return { redirectUrl: started.redirectUrl, merchantTransactionId };
  } catch (error) {
    await prisma().shopOrderPayment.update({
      where: { id: payment.id },
      data: { status: 'FAILED' },
    });
    throw new ShopError(502, 'PAYMENT_START_FAILED', 'পেমেন্ট শুরু করা যায়নি, আবার চেষ্টা করুন।');
  }
}

/**
 * A second attempt to pay for an order that is still unpaid: moving from cash to online, or paying
 * again after the customer closed the payment window. Nothing is charged until the gateway says so,
 * and an already paid order is refused rather than charged twice.
 */
export async function restartOnlinePayment(
  userId: string,
  orderId: string,
): Promise<{ redirectUrl: string | null; merchantTransactionId: string }> {
  const order = await prisma().shopOrder.findFirst({
    where: { id: orderId, userId },
    select: { id: true, status: true, paymentStatus: true },
  });
  if (!order) throw new ShopError(404, 'ORDER_NOT_FOUND', 'অর্ডারটি পাওয়া যায়নি।');
  if (order.paymentStatus === 'PAID') {
    throw new ShopError(409, 'ALREADY_PAID', 'এই অর্ডারের টাকা আগেই দেওয়া হয়েছে।');
  }
  if (order.status === 'CANCELLED') {
    throw new ShopError(409, 'NOT_CANCELLABLE', 'বাতিল হওয়া অর্ডারে টাকা দেওয়া যায় না।');
  }
  await prisma().shopOrder.update({
    where: { id: order.id },
    data: { paymentMethod: 'ONLINE', paymentStatus: 'UNPAID' },
  });
  return startOnlinePayment(userId, orderId);
}

/** Verifies with the gateway itself, server to server; the return URL is never trusted. */
export async function verifyOnlinePayment(userId: string, orderId: string, merchantTransactionId: string): Promise<{ paymentStatus: string }> {
  const gateway = shopGateway();
  if (!gateway) throw new ShopError(422, 'PAYMENT_UNAVAILABLE', 'অনলাইন পেমেন্ট এখন পাওয়া যাচ্ছে না।');
  const payment = await prisma().shopOrderPayment.findFirst({
    where: { merchantTransactionId, orderId, order: { userId } },
    select: { id: true, orderId: true, amountBdt: true },
  });
  if (!payment) throw new ShopError(404, 'PAYMENT_NOT_FOUND', 'পেমেন্টটি পাওয়া যায়নি।');

  const result = await gateway.verify(merchantTransactionId);
  if (result.status === 'CAPTURED') {
    // The gateway's own amount must match what we asked for; a mismatch is never accepted.
    const expected = BigInt(Math.round(toNumber(payment.amountBdt) * 100));
    if (result.amountPoisha !== expected) {
      await prisma().shopOrderPayment.update({ where: { id: payment.id }, data: { status: 'FAILED' } });
      throw new ShopError(409, 'PAYMENT_AMOUNT_MISMATCH', 'পেমেন্টের পরিমাণ মেলেনি।');
    }
    await prisma().$transaction(async (tx) => {
      await tx.shopOrderPayment.update({
        where: { id: payment.id },
        data: { status: 'CAPTURED', capturedAt: new Date(), gatewayTransactionId: result.gatewayTransactionId ?? null },
      });
      await tx.shopOrder.update({ where: { id: payment.orderId }, data: { paymentStatus: 'PAID' } });
      await tx.shopOrderEvent.create({
        data: { orderId: payment.orderId, status: 'PAYMENT_PAID', note: 'online', actorKind: 'SYSTEM' },
      });
    });
    return { paymentStatus: 'PAID' };
  }
  if (result.status === 'FAILED') {
    await prisma().$transaction(async (tx) => {
      await tx.shopOrderPayment.update({ where: { id: payment.id }, data: { status: 'FAILED' } });
      await tx.shopOrder.update({ where: { id: payment.orderId }, data: { paymentStatus: 'FAILED' } });
      await tx.shopOrderEvent.create({
        data: { orderId: payment.orderId, status: 'PAYMENT_FAILED', actorKind: 'SYSTEM' },
      });
    });
    return { paymentStatus: 'FAILED' };
  }
  return { paymentStatus: 'PENDING' };
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

const ACTIVE_STATUSES = ['PLACED', 'CONFIRMED', 'PACKING', 'ON_THE_WAY'] as const;
const FINISHED_STATUSES = ['DELIVERED', 'CANCELLED'] as const;

export type OrderSummary = {
  id: string;
  orderNo: string;
  status: string;
  paymentStatus: string;
  paymentMethod: string;
  totalBdt: number;
  itemCount: number;
  placedAt: string;
  firstPhoto: string | null;
  firstItemName: string | null;
  /// Up to three, for the strip of thumbnails the orders list draws.
  photos: string[];
  canCancel: boolean;
  canReview: boolean;
};

export async function listOrders(
  userId: string,
  tab: 'all' | 'active' | 'finished',
  page: number,
  limit: number,
): Promise<{ items: OrderSummary[]; page: number; hasMore: boolean; activeCount: number }> {
  const take = Math.min(30, Math.max(1, limit));
  const skip = (Math.max(1, page) - 1) * take;
  const statuses = tab === 'active' ? [...ACTIVE_STATUSES] : tab === 'finished' ? [...FINISHED_STATUSES] : null;

  const [rows, activeCount] = await Promise.all([
    prisma().shopOrder.findMany({
      where: { userId, ...(statuses ? { status: { in: statuses } } : {}) },
      orderBy: { placedAt: 'desc' },
      skip,
      take,
      select: {
        id: true,
        orderNo: true,
        status: true,
        paymentStatus: true,
        paymentMethod: true,
        totalBdt: true,
        placedAt: true,
        items: { select: { nameBn: true, photoUrl: true, orderId: true, id: true }, take: 6 },
        _count: { select: { items: true } },
        returns: { select: { id: true }, take: 1 },
      },
    }),
    prisma().shopOrder.count({ where: { userId, status: { in: [...ACTIVE_STATUSES] } } }),
  ]);

  return {
    items: rows.map((row) => ({
      id: row.id,
      orderNo: row.orderNo,
      status: row.status,
      paymentStatus: row.paymentStatus,
      paymentMethod: row.paymentMethod,
      totalBdt: toNumber(row.totalBdt),
      itemCount: row._count.items,
      placedAt: row.placedAt.toISOString(),
      firstPhoto: row.items[0]?.photoUrl ?? null,
      firstItemName: row.items[0]?.nameBn ?? null,
      photos: row.items
        .map((item) => item.photoUrl)
        .filter((url): url is string => Boolean(url))
        .slice(0, 3),
      canCancel: row.status === 'PLACED' || row.status === 'CONFIRMED',
      canReview: row.status === 'DELIVERED' && row.returns.length === 0,
    })),
    page: Math.max(1, page),
    hasMore: rows.length === take,
    activeCount,
  };
}

export type OrderDetail = {
  id: string;
  orderNo: string;
  status: string;
  paymentStatus: string;
  paymentMethod: string;
  subtotalBdt: number;
  discountBdt: number;
  deliveryBdt: number;
  totalBdt: number;
  couponCode: string | null;
  placedAt: string;
  contactName: string;
  contactPhoneMasked: string;
  areaText: string;
  addressLine: string;
  landmark: string | null;
  note: string | null;
  cancelReason: string | null;
  canCancel: boolean;
  items: Array<{
    id: string;
    kind: ShopKind;
    catalogId: string;
    name: string;
    pack: string | null;
    photo: string | null;
    unitPriceBdt: number;
    quantity: number;
    lineTotalBdt: number;
    reviewed: boolean;
    returnStatus: string | null;
  }>;
  history: Array<{ status: string; note: string | null; at: string }>;
  /** The last three payment attempts, so the phone can verify one without trusting a return URL. */
  payments: Array<{
    merchantTransactionId: string;
    status: string;
    amountBdt: number;
    createdAt: string;
  }>;
};

export async function orderDetail(userId: string, orderId: string): Promise<OrderDetail> {
  const row = await prisma().shopOrder.findFirst({
    where: { id: orderId, userId },
    select: {
      id: true,
      orderNo: true,
      status: true,
      paymentStatus: true,
      paymentMethod: true,
      subtotalBdt: true,
      discountBdt: true,
      deliveryBdt: true,
      totalBdt: true,
      couponCode: true,
      placedAt: true,
      contactName: true,
      contactPhone: true,
      landmark: true,
      note: true,
      cancelReason: true,
      items: {
        select: {
          id: true,
          kind: true,
          catalogId: true,
          nameBn: true,
          variantName: true,
          photoUrl: true,
          unitPriceBdt: true,
          quantity: true,
          lineTotalBdt: true,
          review: { select: { id: true } },
        },
      },
      events: { orderBy: { createdAt: 'asc' }, select: { status: true, customerNote: true, createdAt: true } },
      returns: { select: { orderItemId: true, status: true } },
      payments: {
        orderBy: { createdAt: 'desc' },
        take: 3,
        select: { merchantTransactionId: true, status: true, amountBdt: true, createdAt: true },
      },
      address: true,
    },
  });
  if (!row) throw new ShopError(404, 'ORDER_NOT_FOUND', 'অর্ডারটি পাওয়া যায়নি।');

  const snapshot = (row.address ?? {}) as { areaText?: string; addressLine?: string };
  const returnByItem = new Map(row.returns.map((r) => [r.orderItemId, r.status]));

  return {
    id: row.id,
    orderNo: row.orderNo,
    status: row.status,
    paymentStatus: row.paymentStatus,
    paymentMethod: row.paymentMethod,
    subtotalBdt: toNumber(row.subtotalBdt),
    discountBdt: toNumber(row.discountBdt),
    deliveryBdt: toNumber(row.deliveryBdt),
    totalBdt: toNumber(row.totalBdt),
    couponCode: row.couponCode,
    placedAt: row.placedAt.toISOString(),
    contactName: row.contactName,
    contactPhoneMasked: maskPhone(row.contactPhone),
    areaText: snapshot.areaText ?? '',
    addressLine: snapshot.addressLine ?? '',
    landmark: row.landmark,
    note: row.note,
    cancelReason: row.cancelReason,
    canCancel: row.status === 'PLACED' || row.status === 'CONFIRMED',
    items: row.items.map((item) => ({
      id: item.id,
      kind: item.kind === 'MEDICINE' ? 'MEDICINE' : 'PRODUCT',
      catalogId: item.catalogId,
      name: item.nameBn,
      pack: item.variantName,
      photo: item.photoUrl,
      unitPriceBdt: toNumber(item.unitPriceBdt),
      quantity: item.quantity,
      lineTotalBdt: toNumber(item.lineTotalBdt),
      reviewed: item.review !== null,
      returnStatus: returnByItem.get(item.id) ?? null,
    })),
    history: row.events.map((e) => ({ status: e.status, note: e.customerNote, at: e.createdAt.toISOString() })),
    payments: row.payments.map((p) => ({
      merchantTransactionId: p.merchantTransactionId,
      status: p.status,
      amountBdt: toNumber(p.amountBdt),
      createdAt: p.createdAt.toISOString(),
    })),
  };
}

export async function cancelOrder(userId: string, orderId: string, reason: string): Promise<{ status: string }> {
  const row = await prisma().shopOrder.findFirst({
    where: { id: orderId, userId },
    select: { id: true, orderNo: true, status: true, paymentMethod: true, paymentStatus: true, totalBdt: true },
  });
  if (!row) throw new ShopError(404, 'ORDER_NOT_FOUND', 'অর্ডারটি পাওয়া যায়নি।');
  if (row.status !== 'PLACED' && row.status !== 'CONFIRMED') {
    throw new ShopError(409, 'NOT_CANCELLABLE', 'এই অর্ডারটি এখন বাতিল করা যায় না।');
  }

  // A paid order is refunded to the wallet before the status moves, so money and state never disagree.
  let refunded = false;
  if (row.paymentStatus === 'PAID') {
    const credited = await creditWallet({
      userId,
      amountBdt: toNumber(row.totalBdt),
      reason: 'REFUND',
      idempotencyKey: `shop-refund:${row.id}`,
      note: 'Shop order cancelled',
    });
    if (!credited.ok) throw new ShopError(credited.httpStatus, credited.code, credited.message);
    refunded = true;
  }

  await prisma().$transaction(async (tx) => {
    await tx.shopOrder.update({
      where: { id: row.id },
      data: {
        status: 'CANCELLED',
        cancelledAt: new Date(),
        cancelReason: reason.trim().slice(0, 300) || null,
        ...(refunded ? { paymentStatus: 'REFUNDED', refundedAt: new Date() } : {}),
      },
    });
    await tx.shopOrderEvent.create({
      data: { orderId: row.id, status: 'CANCELLED', note: reason.trim().slice(0, 300) || null, actorKind: 'CUSTOMER', actorId: userId },
    });
    if (refunded) {
      await tx.shopOrderEvent.create({ data: { orderId: row.id, status: 'REFUNDED', note: 'wallet', actorKind: 'SYSTEM' } });
    }
  });
  await notifyOrderStatus({ userId, orderId: row.id, orderNo: row.orderNo, status: 'CANCELLED' });
  return { status: 'CANCELLED' };
}

/** "আবার কিনুন": today's price for what still exists, and a named list of what does not. */
export async function reorder(userId: string, orderId: string): Promise<{
  lines: QuoteLine[];
  gone: Array<{ name: string; reasonBn: string }>;
}> {
  const row = await prisma().shopOrder.findFirst({
    where: { id: orderId, userId },
    select: { items: { select: { kind: true, variantId: true, quantity: true, nameBn: true } } },
  });
  if (!row) throw new ShopError(404, 'ORDER_NOT_FOUND', 'অর্ডারটি পাওয়া যায়নি।');
  if (!row.items.length) throw new ShopError(422, 'CART_EMPTY', 'এই অর্ডারে কোনো পণ্য ছিল না।');

  const wanted = row.items.slice(0, MAX_LINES).map((i) => ({
    kind: (i.kind === 'MEDICINE' ? 'MEDICINE' : 'PRODUCT') as ShopKind,
    variantId: i.variantId,
    quantity: i.quantity,
  }));
  const resolved = await resolveLines(wanted);
  const lines = resolved.lines;
  const found = new Set(lines.map((l) => l.variantId));
  const gone: Array<{ name: string; reasonBn: string }> = [];
  for (const item of row.items) {
    if (found.has(item.variantId)) continue;
    gone.push({ name: item.nameBn, reasonBn: 'এই পণ্যটি এখন পাওয়া যাচ্ছে না' });
    if (gone.length >= 20) break;
  }
  return { lines, gone };
}

// ---------------------------------------------------------------------------
// Reviews (S20) and returns (S21)
// ---------------------------------------------------------------------------

export async function writeReview(input: {
  userId: string;
  orderItemId: string;
  rating: number;
  body?: string | undefined;
  photoUrls?: string[] | undefined;
}): Promise<{ id: string }> {
  const item = await prisma().shopOrderItem.findFirst({
    where: { id: input.orderItemId, order: { userId: input.userId } },
    select: { id: true, orderId: true, kind: true, catalogId: true, order: { select: { status: true } } },
  });
  if (!item) throw new ShopError(404, 'ORDER_ITEM_NOT_FOUND', 'অর্ডারের পণ্যটি পাওয়া যায়নি।');
  if (item.order.status !== 'DELIVERED') {
    throw new ShopError(409, 'NOT_DELIVERED', 'পণ্য হাতে পাওয়ার পরেই মতামত দেওয়া যায়।');
  }
  if (input.rating < 1 || input.rating > 5) throw new ShopError(422, 'VALIDATION_ERROR', 'রেটিং ১ থেকে ৫ এর মধ্যে দিন।');
  const photos = (input.photoUrls ?? [])
    .filter((u) => typeof u === 'string' && (u.startsWith('https://') || u.startsWith('/api/mobile/uploads/')))
    .slice(0, 4);

  try {
    const created = await prisma().shopReview.create({
      data: {
        orderItemId: item.id,
        orderId: item.orderId,
        userId: input.userId,
        kind: item.kind,
        catalogId: item.catalogId,
        rating: input.rating,
        body: input.body?.trim().slice(0, 2000) || null,
        photoUrls: photos,
      },
      select: { id: true },
    });
    return created;
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw new ShopError(409, 'ALREADY_REVIEWED', 'এই পণ্যের মতামত আগেই দেওয়া হয়েছে।');
    }
    throw error;
  }
}

export type ReturnView = {
  id: string;
  orderId: string;
  orderNo: string;
  itemName: string;
  reason: string;
  note: string | null;
  photoUrl: string | null;
  status: string;
  refundBdt: number | null;
  decisionNote: string | null;
  createdAt: string;
};

const RETURN_REASONS = new Set(['DAMAGED', 'WRONG_ITEM', 'EXPIRED', 'NOT_AS_DESCRIBED', 'OTHER']);

export async function createReturn(input: {
  userId: string;
  orderItemId: string;
  reason: string;
  note?: string | undefined;
  photoUrl?: string | undefined;
}): Promise<{ id: string; status: string }> {
  const item = await prisma().shopOrderItem.findFirst({
    where: { id: input.orderItemId, order: { userId: input.userId } },
    select: {
      id: true,
      orderId: true,
      lineTotalBdt: true,
      order: { select: { status: true, deliveredAt: true, orderNo: true } },
    },
  });
  if (!item) throw new ShopError(404, 'ORDER_ITEM_NOT_FOUND', 'অর্ডারের পণ্যটি পাওয়া যায়নি।');
  if (!RETURN_REASONS.has(input.reason)) throw new ShopError(422, 'VALIDATION_ERROR', 'কারণটি বেছে নিন।');
  if (item.order.status !== 'DELIVERED') {
    throw new ShopError(409, 'NOT_DELIVERED', 'পণ্য হাতে পাওয়ার পরেই ফেরতের আবেদন করা যায়।');
  }

  const settings = await readShopSettings();
  if (settings.returnWindowDays !== null && item.order.deliveredAt) {
    const deadline = new Date(item.order.deliveredAt.getTime() + settings.returnWindowDays * 86_400_000);
    if (Date.now() > deadline.getTime()) {
      throw new ShopError(409, 'RETURN_WINDOW_CLOSED', `ফেরতের সময় (${settings.returnWindowDays} দিন) শেষ হয়েছে।`);
    }
  }

  const existing = await prisma().shopReturn.findFirst({ where: { orderItemId: item.id }, select: { id: true, status: true } });
  if (existing) throw new ShopError(409, 'RETURN_EXISTS', 'এই পণ্যের জন্য একটি আবেদন আগেই করা হয়েছে।');

  const photo = input.photoUrl && (input.photoUrl.startsWith('https://') || input.photoUrl.startsWith('/api/mobile/uploads/')) ? input.photoUrl : null;
  const created = await prisma().shopReturn.create({
    data: {
      orderId: item.orderId,
      orderItemId: item.id,
      userId: input.userId,
      reason: input.reason,
      note: input.note?.trim().slice(0, 2000) || null,
      photoUrl: photo,
      refundBdt: toNumber(item.lineTotalBdt).toFixed(2),
    },
    select: { id: true, status: true },
  });
  return created;
}

export async function listReturns(userId: string): Promise<ReturnView[]> {
  const rows = await prisma().shopReturn.findMany({
    where: { userId },
    orderBy: { createdAt: 'desc' },
    take: 50,
    select: {
      id: true,
      orderId: true,
      orderItemId: true,
      reason: true,
      note: true,
      photoUrl: true,
      status: true,
      refundBdt: true,
      decisionNote: true,
      createdAt: true,
      order: { select: { orderNo: true, items: { select: { id: true, nameBn: true } } } },
    },
  });
  return rows.map((row) => ({
    id: row.id,
    orderId: row.orderId,
    orderNo: row.order.orderNo,
    itemName: row.order.items.find((i) => i.id === row.orderItemId)?.nameBn ?? '',
    reason: row.reason,
    note: row.note,
    photoUrl: row.photoUrl,
    status: row.status,
    refundBdt: row.refundBdt === null ? null : toNumber(row.refundBdt),
    decisionNote: row.decisionNote,
    createdAt: row.createdAt.toISOString(),
  }));
}

