/**
 * The purchase gate: the cases that decide whether the shop can take money safely.
 *
 * Every test here fails if the server starts trusting the phone — a client price, a replayed
 * submit, another customer's address, another customer's prescription, a coupon past its
 * per-customer limit, a wallet that cannot cover the order, or a refund that never lands.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  db: {} as Record<string, any>,
  debitWallet: vi.fn(),
  creditWallet: vi.fn(),
  notifyOrderStatus: vi.fn(),
  settings: {
    deliveryFeeBdt: 60 as number | null,
    freeDeliveryMinBdt: 1000 as number | null,
    comparisonFreshnessDays: 30,
    showOtherSiteNames: true,
    returnWindowDays: 7 as number | null,
    paymentMethods: ['COD', 'WALLET'] as Array<'COD' | 'WALLET' | 'ONLINE'>,
    prescriptionMaxQuantity: 10,
  },
}));

vi.mock('../../shared/database/prisma.js', () => ({ getPrisma: () => mocks.db }));
vi.mock('../service-flow/wallet.service.js', () => ({
  debitWallet: mocks.debitWallet,
  creditWallet: mocks.creditWallet,
}));
vi.mock('./shop.settings.js', () => ({ readShopSettings: async () => mocks.settings }));
vi.mock('./shop.notify.js', () => ({ notifyOrderStatus: mocks.notifyOrderStatus }));

const { normaliseLines, placeOrder, quote, cancelOrder } = await import('./shop.orders.js');
const { checkCoupon, couponDiscount } = await import('./shop.account.js');
const { ShopError } = await import('./shop.shared.js');

const PRODUCT_VARIANT = {
  id: 'v1',
  packSize: '1',
  packUnit: 'kg',
  sellPriceBdt: '250.00',
  product: { id: 'c1', nameBn: 'গমের ভুসি', nameEn: 'Wheat bran', isActive: true, archivedAt: null, images: [] },
};

const MEDICINE_VARIANT = {
  id: 'm1',
  strength: '500 mg',
  packSize: '10',
  packUnit: 'tablet',
  priceSellBdt: '120.00',
  images: [],
  medicine: {
    id: 'cat1',
    brandName: 'টেস্ট অ্যান্টিবায়োটিক',
    isActive: true,
    reviewStatus: 'ACTIVE',
    prescriptionRequired: true,
    productType: 'MEDICINE',
    generic: null,
  },
};

const ADDRESS = {
  id: 'a1',
  userId: 'u1',
  recipientName: 'রহিম',
  phone: '01712345678',
  areaText: 'মিরপুর, ঢাকা',
  addressLine: 'বাড়ি ১২, রোড ৫',
  landmark: null,
  divisionId: 'd1',
  districtId: 'dis1',
  upazilaId: 'up1',
  unionId: null,
  deletedAt: null,
};

function mockDb() {
  const tx = {
    shopOrder: {
      create: vi.fn(async () => ({ id: 'order-1', orderNo: 'SH-20261223-1234' })),
      update: vi.fn(async () => ({})),
    },
    shopOrderItem: { createMany: vi.fn(async () => ({ count: 1 })) },
    shopOrderEvent: { create: vi.fn(async () => ({})) },
    shopCoupon: { findUnique: vi.fn(async () => null), update: vi.fn(async () => ({})) },
    shopCouponRedemption: { create: vi.fn(async () => ({})) },
  };
  mocks.db = {
    tx,
    $transaction: vi.fn(async (fn: (t: unknown) => Promise<unknown>) => fn(tx)),
    catalogProductVariant: { findMany: vi.fn(async () => [PRODUCT_VARIANT]) },
    catalogMedicineVariant: { findMany: vi.fn(async () => [MEDICINE_VARIANT]) },
    shopVariantStock: {
      findMany: vi.fn(async () => [
        { variantId: 'v1', state: 'IN_STOCK' },
        { variantId: 'm1', state: 'IN_STOCK' },
      ]),
    },
    shopAddress: { findFirst: vi.fn(async () => ADDRESS) },
    shopOrder: {
      findFirst: vi.fn(async () => null),
      findUnique: vi.fn(async () => null),
      findUniqueOrThrow: vi.fn(async () => null),
      update: vi.fn(async () => ({})),
    },
    shopOrderEvent: { create: vi.fn(async () => ({})) },
    telemedPrescription: { findFirst: vi.fn(async () => null) },
    shopCoupon: { findUnique: vi.fn(async () => null), update: vi.fn(async () => ({})) },
    shopCouponRedemption: { count: vi.fn(async () => 0) },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockDb();
  mocks.settings.paymentMethods = ['COD', 'WALLET'];
  mocks.debitWallet.mockResolvedValue({ ok: true });
  mocks.creditWallet.mockResolvedValue({ ok: true });
  mocks.notifyOrderStatus.mockResolvedValue(undefined);
});

describe('client input is never trusted', () => {
  it('drops every key a client sends beyond kind, variantId and quantity', () => {
    const lines = normaliseLines([
      { kind: 'PRODUCT', variantId: 'v1', quantity: 2, unitPriceBdt: 1, lineTotalBdt: 1, price: 1 },
    ]);
    expect(lines).toEqual([{ kind: 'PRODUCT', variantId: 'v1', quantity: 2 }]);
  });

  it('clamps quantity to the per-line ceiling and refuses non-positive or fractional counts', () => {
    const lines = normaliseLines([
      { kind: 'PRODUCT', variantId: 'v1', quantity: 999 },
      { kind: 'PRODUCT', variantId: 'v2', quantity: 0 },
      { kind: 'PRODUCT', variantId: 'v3', quantity: 1.5 },
      { kind: 'PRODUCT', variantId: 'v4', quantity: -3 },
    ]);
    expect(lines).toEqual([{ kind: 'PRODUCT', variantId: 'v1', quantity: 20 }]);
  });

  it('prices from the catalogue row, not from the request', async () => {
    const priced = await quote({
      userId: 'u1',
      rawLines: [{ kind: 'PRODUCT', variantId: 'v1', quantity: 2, unitPriceBdt: 1 }],
    });
    expect(priced.lines[0]?.unitPriceBdt).toBe(250);
    expect(priced.subtotalBdt).toBe(500);
    expect(priced.deliveryBdt).toBe(60);
    expect(priced.totalBdt).toBe(560);
  });

  it('reports a line whose variant lost its price, instead of pricing it at zero', async () => {
    // The row still exists — the price is gone. That is NOT_FOR_SALE, never a ৳ 0 line.
    mocks.db.catalogProductVariant.findMany.mockResolvedValue([
      { ...PRODUCT_VARIANT, sellPriceBdt: null },
    ]);
    const priced = await quote({
      userId: 'u1',
      rawLines: [{ kind: 'PRODUCT', variantId: 'v1', quantity: 1 }],
    });
    expect(priced.lines).toEqual([]);
    expect(priced.blocked.map((b) => b.code)).toContain('NOT_FOR_SALE');
    expect(priced.subtotalBdt).toBe(0);
  });

  it('refuses an unpriced product at order time, whatever the basket said', async () => {
    mocks.db.catalogProductVariant.findMany.mockResolvedValue([
      { ...PRODUCT_VARIANT, sellPriceBdt: null },
    ]);
    await expect(
      placeOrder({
        userId: 'u1',
        idempotencyKey: 'key-unpriced',
        rawLines: [{ kind: 'PRODUCT', variantId: 'v1', quantity: 1 }],
        addressId: 'a1',
        paymentMethod: 'COD',
      }),
    ).rejects.toMatchObject({ code: 'NOT_FOR_SALE' });
    expect(mocks.db.tx.shopOrder.create).not.toHaveBeenCalled();
  });

  it('refuses an unpriced medicine, with the same Bengali reason', async () => {
    mocks.db.catalogMedicineVariant.findMany.mockResolvedValue([
      { ...MEDICINE_VARIANT, priceSellBdt: null },
    ]);
    const priced = await quote({
      userId: 'u1',
      rawLines: [{ kind: 'MEDICINE', variantId: 'm1', quantity: 1 }],
    });
    expect(priced.lines).toEqual([]);
    expect(priced.blocked[0]?.code).toBe('NOT_FOR_SALE');
    expect(priced.blocked[0]?.messageBn).toContain('এখন পাওয়া যাচ্ছে না');
  });

  it('drops a line whose variant cannot be read at all as NOT_AVAILABLE', async () => {
    mocks.db.catalogProductVariant.findMany.mockResolvedValue([]);
    const priced = await quote({
      userId: 'u1',
      rawLines: [{ kind: 'PRODUCT', variantId: 'v1', quantity: 1 }],
    });
    expect(priced.lines).toEqual([]);
    expect(priced.blocked.map((b) => b.code)).toEqual(['NOT_AVAILABLE']);
  });
});

describe('placeOrder', () => {
  it('returns the existing order for a replayed submit instead of creating a second one', async () => {
    const first = await placeOrder({
      userId: 'u1',
      idempotencyKey: 'key-1',
      rawLines: [{ kind: 'PRODUCT', variantId: 'v1', quantity: 1 }],
      addressId: 'a1',
      paymentMethod: 'COD',
    });
    expect(first.orderId).toBe('order-1');
    expect(mocks.db.tx.shopOrder.create).toHaveBeenCalledTimes(1);

    mocks.db.shopOrder.findFirst.mockResolvedValue({ id: 'order-1' });
    mocks.db.shopOrder.findUniqueOrThrow.mockResolvedValue({
      id: 'order-1',
      orderNo: 'SH-20261223-1234',
      totalBdt: '310.00',
      paymentMethod: 'COD',
      paymentStatus: 'PENDING',
    });

    const replay = await placeOrder({
      userId: 'u1',
      idempotencyKey: 'key-1',
      rawLines: [{ kind: 'PRODUCT', variantId: 'v1', quantity: 1 }],
      addressId: 'a1',
      paymentMethod: 'COD',
    });
    expect(replay).toEqual(first);
    expect(mocks.db.tx.shopOrder.create).toHaveBeenCalledTimes(1);
    expect(mocks.notifyOrderStatus).toHaveBeenCalledTimes(1);
  });

  it("refuses another customer's address", async () => {
    mocks.db.shopAddress.findFirst.mockResolvedValue(null);
    await expect(
      placeOrder({
        userId: 'u1',
        idempotencyKey: 'key-2',
        rawLines: [{ kind: 'PRODUCT', variantId: 'v1', quantity: 1 }],
        addressId: 'someone-elses',
        paymentMethod: 'COD',
      }),
    ).rejects.toMatchObject({ code: 'ADDRESS_REQUIRED' });
    expect(mocks.db.shopAddress.findFirst).toHaveBeenCalledWith({
      where: { id: 'someone-elses', userId: 'u1', deletedAt: null },
    });
    expect(mocks.db.tx.shopOrder.create).not.toHaveBeenCalled();
  });

  it("refuses a prescription that belongs to someone else, or is not theirs to use", async () => {
    await expect(
      placeOrder({
        userId: 'u1',
        idempotencyKey: 'key-3',
        rawLines: [{ kind: 'MEDICINE', variantId: 'm1', quantity: 1 }],
        addressId: 'a1',
        paymentMethod: 'COD',
        prescriptionId: 'rx-someone-else',
      }),
    ).rejects.toMatchObject({ code: 'PRESCRIPTION_NOT_FOUND' });
    expect(mocks.db.telemedPrescription.findFirst).toHaveBeenCalledWith({
      where: { id: 'rx-someone-else', patientUserId: 'u1', status: 'SUBMITTED' },
      select: { data: true },
    });
  });

  it('refuses a prescription medicine over the per-order cap', async () => {
    mocks.db.telemedPrescription.findFirst.mockResolvedValue({
      data: { medicines: [{ catalogMedicineId: 'cat1' }] },
    });
    await expect(
      placeOrder({
        userId: 'u1',
        idempotencyKey: 'key-4',
        rawLines: [{ kind: 'MEDICINE', variantId: 'm1', quantity: 11 }],
        addressId: 'a1',
        paymentMethod: 'COD',
        prescriptionId: 'rx-1',
      }),
    ).rejects.toMatchObject({ code: 'QUANTITY_LIMIT' });
  });

  it('refuses when the total the customer saw no longer matches', async () => {
    await expect(
      placeOrder({
        userId: 'u1',
        idempotencyKey: 'key-5',
        rawLines: [{ kind: 'PRODUCT', variantId: 'v1', quantity: 1 }],
        addressId: 'a1',
        paymentMethod: 'COD',
        expectedTotalBdt: 200,
      }),
    ).rejects.toMatchObject({ code: 'PRICE_CHANGED', status: 409 });
    expect(mocks.db.tx.shopOrder.create).not.toHaveBeenCalled();
  });

  it('accepts the total the customer saw when the price has not moved', async () => {
    const placed = await placeOrder({
      userId: 'u1',
      idempotencyKey: 'key-6',
      rawLines: [{ kind: 'PRODUCT', variantId: 'v1', quantity: 1 }],
      addressId: 'a1',
      paymentMethod: 'COD',
      expectedTotalBdt: 310,
    });
    expect(placed.totalBdt).toBe(310);
  });

  it('writes nothing when the wallet cannot cover the order', async () => {
    mocks.debitWallet.mockResolvedValue({
      ok: false,
      httpStatus: 402,
      code: 'INSUFFICIENT_BALANCE',
      message: 'ওয়ালেটে পর্যাপ্ত টাকা নেই।',
    });
    await expect(
      placeOrder({
        userId: 'u1',
        idempotencyKey: 'key-7',
        rawLines: [{ kind: 'PRODUCT', variantId: 'v1', quantity: 1 }],
        addressId: 'a1',
        paymentMethod: 'WALLET',
      }),
    ).rejects.toMatchObject({ code: 'INSUFFICIENT_BALANCE', status: 402 });
    expect(mocks.db.tx.shopOrder.create).not.toHaveBeenCalled();
    expect(mocks.notifyOrderStatus).not.toHaveBeenCalled();
  });

  it('refuses a payment method the shop is not offering', async () => {
    await expect(
      placeOrder({
        userId: 'u1',
        idempotencyKey: 'key-8',
        rawLines: [{ kind: 'PRODUCT', variantId: 'v1', quantity: 1 }],
        addressId: 'a1',
        paymentMethod: 'ONLINE',
      }),
    ).rejects.toMatchObject({ code: 'PAYMENT_METHOD_UNAVAILABLE' });
  });
});

describe('coupons', () => {
  const base = {
    id: 'cp1',
    code: 'EID10',
    titleBn: 'ঈদ ছাড়',
    titleEn: 'Eid discount',
    kind: 'PERCENT',
    value: '10',
    minSubtotalBdt: '500',
    maxDiscountBdt: null,
    startsAt: null,
    endsAt: null,
    totalLimit: null,
    perCustomerLimit: 1,
    usedCount: 0,
    isActive: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  it('caps a percentage discount at the maximum and never past the subtotal', () => {
    expect(couponDiscount({ kind: 'PERCENT', value: '10', maxDiscountBdt: null }, 1000)).toBe(100);
    expect(couponDiscount({ kind: 'PERCENT', value: '10', maxDiscountBdt: '50' }, 1000)).toBe(50);
    expect(couponDiscount({ kind: 'AMOUNT', value: '900', maxDiscountBdt: null }, 300)).toBe(300);
  });

  it('refuses the third use when the per-customer limit is two', async () => {
    mocks.db.shopCoupon.findUnique.mockResolvedValue({ ...base, perCustomerLimit: 2 });
    mocks.db.shopCouponRedemption.count.mockResolvedValue(2);
    await expect(checkCoupon('u1', 'eid10', 1000)).rejects.toMatchObject({ code: 'COUPON_ALREADY_USED' });
  });

  it('refuses a coupon whose total budget is spent', async () => {
    mocks.db.shopCoupon.findUnique.mockResolvedValue({ ...base, totalLimit: 50, usedCount: 50 });
    await expect(checkCoupon('u1', 'EID10', 1000)).rejects.toMatchObject({ code: 'COUPON_USED_UP' });
  });

  it('refuses a coupon under its minimum subtotal', async () => {
    mocks.db.shopCoupon.findUnique.mockResolvedValue(base);
    await expect(checkCoupon('u1', 'EID10', 400)).rejects.toMatchObject({ code: 'COUPON_MIN_SUBTOTAL' });
  });

  it('returns the discount for a coupon the customer may still use', async () => {
    mocks.db.shopCoupon.findUnique.mockResolvedValue(base);
    mocks.db.shopCouponRedemption.count.mockResolvedValue(0);
    await expect(checkCoupon('u1', 'eid10', 1000)).resolves.toEqual({
      code: 'EID10',
      discountBdt: 100,
      titleBn: 'ঈদ ছাড়',
      titleEn: 'Eid discount',
    });
  });
});

describe('cancelOrder', () => {
  it('refunds a paid order to the wallet once, under the order-scoped key', async () => {
    mocks.db.shopOrder.findFirst.mockResolvedValue({
      id: 'order-1',
      orderNo: 'SH-20261223-1234',
      status: 'PLACED',
      paymentMethod: 'WALLET',
      paymentStatus: 'PAID',
      totalBdt: '310.00',
    });
    mocks.db.$transaction = vi.fn(async (fn: (t: unknown) => Promise<unknown>) =>
      fn({
        shopOrder: { update: vi.fn(async () => ({})) },
        shopOrderEvent: { create: vi.fn(async () => ({})) },
      }),
    );

    await expect(cancelOrder('u1', 'order-1', 'ভুলে অর্ডার')).resolves.toEqual({ status: 'CANCELLED' });
    expect(mocks.creditWallet).toHaveBeenCalledWith({
      userId: 'u1',
      amountBdt: 310,
      reason: 'REFUND',
      idempotencyKey: 'shop-refund:order-1',
      note: 'Shop order cancelled',
    });
    expect(mocks.notifyOrderStatus).toHaveBeenCalledWith({
      userId: 'u1',
      orderId: 'order-1',
      orderNo: 'SH-20261223-1234',
      status: 'CANCELLED',
    });
  });

  it('does not refund an unpaid order', async () => {
    mocks.db.shopOrder.findFirst.mockResolvedValue({
      id: 'order-2',
      orderNo: 'SH-20261223-9999',
      status: 'PLACED',
      paymentMethod: 'COD',
      paymentStatus: 'PENDING',
      totalBdt: '310.00',
    });
    await cancelOrder('u1', 'order-2', 'মন পরিবর্তন');
    expect(mocks.creditWallet).not.toHaveBeenCalled();
  });

  it('refuses to cancel an order that has already left the shop', async () => {
    mocks.db.shopOrder.findFirst.mockResolvedValue({
      id: 'order-3',
      orderNo: 'SH-20261223-8888',
      status: 'PACKING',
      paymentMethod: 'COD',
      paymentStatus: 'PENDING',
      totalBdt: '310.00',
    });
    await expect(cancelOrder('u1', 'order-3', 'দেরি')).rejects.toBeInstanceOf(ShopError);
  });

  it("reports an order that is not this customer's as missing", async () => {
    mocks.db.shopOrder.findFirst.mockResolvedValue(null);
    await expect(cancelOrder('u2', 'order-1', 'x')).rejects.toMatchObject({ code: 'ORDER_NOT_FOUND' });
    expect(mocks.db.shopOrder.findFirst).toHaveBeenCalledWith({
      where: { id: 'order-1', userId: 'u2' },
      select: expect.any(Object),
    });
  });
});
