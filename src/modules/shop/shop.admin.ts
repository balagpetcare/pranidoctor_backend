/**
 * Staff side of the shop: the orders, returns, questions, reviews, stock, settings and coupons that
 * cannot move without a person. Every handler goes through the existing admin guard
 * (`requireAdminApiActor`) and answers with the admin envelope (`jsonOk` / `jsonError`).
 *
 * Nothing here can delete a row a customer can see: a review is hidden, a question is answered,
 * a return is decided, an order moves forward or is cancelled with a reason.
 */
import { requireAdminApiActor } from '../../legacy/web/lib/admin-auth/api-guard.js';
import { jsonError, jsonOk } from '../../legacy/web/lib/api-response.js';
import { creditWallet } from '../service-flow/wallet.service.js';
import { notifyOrderStatus, notifyReturnDecision, notifyShopQuietly } from './shop.notify.js';
import { invalidateShopSettings, readShopSettings, writeShopSetting, type ShopSettings } from './shop.settings.js';
import { prisma, toNumber, type ShopKind } from './shop.shared.js';

type Ctx = { params: Promise<Record<string, string>> };

const STATUS_FLOW: Record<string, string[]> = {
  PLACED: ['CONFIRMED', 'CANCELLED'],
  CONFIRMED: ['PACKING', 'CANCELLED'],
  PACKING: ['ON_THE_WAY', 'CANCELLED'],
  ON_THE_WAY: ['DELIVERED'],
  DELIVERED: [],
  CANCELLED: [],
};

const STATUS_STAMP: Record<string, string> = {
  CONFIRMED: 'confirmedAt',
  PACKING: 'packingAt',
  ON_THE_WAY: 'onTheWayAt',
  DELIVERED: 'deliveredAt',
  CANCELLED: 'cancelledAt',
};

async function body(request: Request): Promise<Record<string, unknown>> {
  try {
    const parsed = (await request.json()) as unknown;
    return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

async function param(ctx: Ctx, key: string): Promise<string> {
  return (await ctx.params)[key] ?? '';
}

// ---------------------------------------------------------------------------
// Orders
// ---------------------------------------------------------------------------

export async function handleAdminShopOrdersList(request: Request): Promise<Response> {
  const guard = await requireAdminApiActor(request);
  if (!guard.ok) return guard.response;
  const url = new URL(request.url);
  const status = url.searchParams.get('status') ?? '';
  const q = (url.searchParams.get('q') ?? '').trim().slice(0, 60);
  const tab = url.searchParams.get('tab') ?? '';

  const where = {
    ...(STATUS_FLOW[status] ? { status } : {}),
    ...(tab === 'payment_issue' ? { paymentStatus: { in: ['PENDING', 'FAILED'] }, status: { not: 'CANCELLED' } } : {}),
    ...(q
      ? {
          OR: [
            { orderNo: { contains: q, mode: 'insensitive' as const } },
            { contactName: { contains: q, mode: 'insensitive' as const } },
            { contactPhone: { contains: q } },
          ],
        }
      : {}),
  };

  const [rows, counts] = await Promise.all([
    prisma().shopOrder.findMany({
      where,
      orderBy: { placedAt: 'desc' },
      take: 200,
      select: {
        id: true,
        orderNo: true,
        status: true,
        paymentMethod: true,
        paymentStatus: true,
        totalBdt: true,
        contactName: true,
        contactPhone: true,
        placedAt: true,
        _count: { select: { items: true } },
      },
    }),
    prisma().shopOrder.groupBy({ by: ['status'], _count: { _all: true } }),
  ]);

  return jsonOk({
    items: rows.map((row) => ({
      id: row.id,
      orderNo: row.orderNo,
      status: row.status,
      paymentMethod: row.paymentMethod,
      paymentStatus: row.paymentStatus,
      totalBdt: toNumber(row.totalBdt),
      contactName: row.contactName,
      // Staff need to call the customer about a delivery; the app never shows this number.
      contactPhone: row.contactPhone,
      itemCount: row._count.items,
      placedAt: row.placedAt.toISOString(),
    })),
    counts: Object.fromEntries(counts.map((c) => [c.status, c._count._all])),
  });
}

export async function handleAdminShopOrderGet(request: Request, ctx: Ctx): Promise<Response> {
  const guard = await requireAdminApiActor(request);
  if (!guard.ok) return guard.response;
  const id = await param(ctx, 'id');
  const row = await prisma().shopOrder.findUnique({
    where: { id },
    select: {
      id: true,
      orderNo: true,
      status: true,
      paymentMethod: true,
      paymentStatus: true,
      subtotalBdt: true,
      discountBdt: true,
      deliveryBdt: true,
      totalBdt: true,
      couponCode: true,
      contactName: true,
      contactPhone: true,
      note: true,
      staffNote: true,
      cancelReason: true,
      placedAt: true,
      address: true,
      items: {
        select: {
          id: true,
          kind: true,
          catalogId: true,
          variantId: true,
          nameBn: true,
          variantName: true,
          unitPriceBdt: true,
          quantity: true,
          lineTotalBdt: true,
          photoUrl: true,
          prescriptionId: true,
        },
      },
      events: { orderBy: { createdAt: 'asc' }, select: { status: true, note: true, actorKind: true, createdAt: true } },
      returns: { select: { id: true, orderItemId: true, reason: true, status: true, note: true, photoUrl: true, createdAt: true } },
      payments: { select: { id: true, provider: true, merchantTransactionId: true, amountBdt: true, status: true, createdAt: true } },
    },
  });
  if (!row) return jsonError('ORDER_NOT_FOUND', 'অর্ডারটি পাওয়া যায়নি', 404);
  return jsonOk({
    ...row,
    subtotalBdt: toNumber(row.subtotalBdt),
    discountBdt: toNumber(row.discountBdt),
    deliveryBdt: toNumber(row.deliveryBdt),
    totalBdt: toNumber(row.totalBdt),
    placedAt: row.placedAt.toISOString(),
    items: row.items.map((item) => ({
      ...item,
      unitPriceBdt: toNumber(item.unitPriceBdt),
      lineTotalBdt: toNumber(item.lineTotalBdt),
    })),
    events: row.events.map((e) => ({ ...e, createdAt: e.createdAt.toISOString() })),
    returns: row.returns.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() })),
    payments: row.payments.map((p) => ({ ...p, amountBdt: toNumber(p.amountBdt), createdAt: p.createdAt.toISOString() })),
    nextStatuses: STATUS_FLOW[row.status] ?? [],
  });
}

/** Moves an order forward, or cancels it with a reason. Staff never jump a step or reopen a closed order. */
export async function handleAdminShopOrderUpdate(request: Request, ctx: Ctx): Promise<Response> {
  const guard = await requireAdminApiActor(request);
  if (!guard.ok) return guard.response;
  const id = await param(ctx, 'id');
  const payload = await body(request);
  const status = String(payload['status'] ?? '').toUpperCase();
  const note = typeof payload['note'] === 'string' ? payload['note'].trim().slice(0, 500) : '';
  const staffNote = typeof payload['staffNote'] === 'string' ? payload['staffNote'].trim().slice(0, 500) : null;
  /** The only text from staff that reaches the customer's timeline. */
  const customerNote = typeof payload['customerNote'] === 'string' ? payload['customerNote'].trim().slice(0, 300) : '';

  const row = await prisma().shopOrder.findUnique({
    where: { id },
    select: { id: true, orderNo: true, userId: true, status: true, paymentStatus: true, totalBdt: true },
  });
  if (!row) return jsonError('ORDER_NOT_FOUND', 'অর্ডারটি পাওয়া যায়নি', 404);

  if (status && !(STATUS_FLOW[row.status] ?? []).includes(status)) {
    return jsonError('INVALID_TRANSITION', `${row.status} থেকে ${status} এ যাওয়া যায় না`, 409);
  }

  let refunded = false;
  if (status === 'CANCELLED' && row.paymentStatus === 'PAID') {
    const credited = await creditWallet({
      userId: row.userId,
      amountBdt: toNumber(row.totalBdt),
      reason: 'REFUND',
      idempotencyKey: `shop-refund:${row.id}`,
      note: 'Shop order cancelled by staff',
    });
    if (!credited.ok) return jsonError(credited.code, credited.message, credited.httpStatus);
    refunded = true;
  }

  const now = new Date();
  await prisma().$transaction(async (tx) => {
    await tx.shopOrder.update({
      where: { id: row.id },
      data: {
        ...(status ? { status } : {}),
        ...(status && STATUS_STAMP[status] ? { [STATUS_STAMP[status] as string]: now } : {}),
        ...(status === 'CANCELLED' && note ? { cancelReason: note } : {}),
        ...(refunded ? { paymentStatus: 'REFUNDED', refundedAt: now } : {}),
        ...(staffNote ? { staffNote } : {}),
      },
    });
    if (status) {
      await tx.shopOrderEvent.create({
        data: {
          orderId: row.id,
          status,
          note: note || staffNote || null,
          customerNote: customerNote || null,
          actorKind: 'STAFF',
        },
      });
    }
    if (refunded) {
      await tx.shopOrderEvent.create({ data: { orderId: row.id, status: 'REFUNDED', note: 'wallet', actorKind: 'SYSTEM' } });
    }
  });

  if (status) {
    await notifyOrderStatus({ userId: row.userId, orderId: row.id, orderNo: row.orderNo, status });
  }
  return jsonOk({ status: status || row.status, refunded });
}

// ---------------------------------------------------------------------------
// Returns
// ---------------------------------------------------------------------------

export async function handleAdminShopReturnsList(request: Request): Promise<Response> {
  const guard = await requireAdminApiActor(request);
  if (!guard.ok) return guard.response;
  const status = new URL(request.url).searchParams.get('status') ?? '';
  const rows = await prisma().shopReturn.findMany({
    where: status ? { status } : {},
    orderBy: { createdAt: 'desc' },
    take: 200,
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
      order: { select: { orderNo: true, userId: true, contactName: true, contactPhone: true } },
    },
  });
  return jsonOk({
    items: rows.map((row) => ({
      ...row,
      refundBdt: row.refundBdt === null ? null : toNumber(row.refundBdt),
      createdAt: row.createdAt.toISOString(),
    })),
  });
}

/** Approving a return credits the wallet once; the idempotency key makes a double click harmless. */
export async function handleAdminShopReturnUpdate(request: Request, ctx: Ctx): Promise<Response> {
  const guard = await requireAdminApiActor(request);
  if (!guard.ok) return guard.response;
  const id = await param(ctx, 'id');
  const payload = await body(request);
  const decision = String(payload['status'] ?? '').toUpperCase();
  const note = typeof payload['note'] === 'string' ? payload['note'].trim().slice(0, 300) : '';
  if (decision !== 'APPROVED' && decision !== 'REJECTED') {
    return jsonError('VALIDATION_ERROR', 'সিদ্ধান্ত APPROVED অথবা REJECTED হবে', 422);
  }

  const row = await prisma().shopReturn.findUnique({
    where: { id },
    select: {
      id: true,
      userId: true,
      status: true,
      refundBdt: true,
      order: { select: { orderNo: true } },
    },
  });
  if (!row) return jsonError('RETURN_NOT_FOUND', 'আবেদনটি পাওয়া যায়নি', 404);
  if (row.status !== 'PENDING') return jsonError('ALREADY_DECIDED', 'এই আবেদনের সিদ্ধান্ত হয়ে গেছে', 409);

  let walletTxnId: string | null = null;
  if (decision === 'APPROVED' && row.refundBdt !== null) {
    const credited = await creditWallet({
      userId: row.userId,
      amountBdt: toNumber(row.refundBdt),
      reason: 'REFUND',
      idempotencyKey: `shop-return:${row.id}`,
      note: 'Shop return approved',
    });
    if (!credited.ok) return jsonError(credited.code, credited.message, credited.httpStatus);
    walletTxnId = `shop-return:${row.id}`;
  }

  await prisma().shopReturn.update({
    where: { id: row.id },
    data: {
      status: decision,
      decisionNote: note || null,
      decidedAt: new Date(),
      ...(walletTxnId ? { walletTxnId } : {}),
    },
  });

  await notifyReturnDecision({
    userId: row.userId,
    returnId: row.id,
    orderNo: row.order.orderNo,
    status: decision,
    note: note || null,
  });
  return jsonOk({ status: decision });
}

// ---------------------------------------------------------------------------
// Questions and reviews
// ---------------------------------------------------------------------------

export async function handleAdminShopQuestionsList(request: Request): Promise<Response> {
  const guard = await requireAdminApiActor(request);
  if (!guard.ok) return guard.response;
  const url = new URL(request.url);
  const only = url.searchParams.get('filter') ?? 'unanswered';
  const rows = await prisma().shopQuestion.findMany({
    where: only === 'unanswered' ? { answer: null, isHidden: false } : {},
    orderBy: { createdAt: 'asc' },
    take: 200,
    select: { id: true, kind: true, catalogId: true, question: true, answer: true, isHidden: true, createdAt: true },
  });
  return jsonOk({ items: rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() })) });
}

export async function handleAdminShopQuestionUpdate(request: Request, ctx: Ctx): Promise<Response> {
  const guard = await requireAdminApiActor(request);
  if (!guard.ok) return guard.response;
  const id = await param(ctx, 'id');
  const payload = await body(request);
  const answer = typeof payload['answer'] === 'string' ? payload['answer'].trim().slice(0, 2000) : '';
  const hide = payload['isHidden'] === true;
  if (!answer && !hide && payload['isHidden'] !== false) {
    return jsonError('VALIDATION_ERROR', 'উত্তর লিখুন', 422);
  }
  const found = await prisma().shopQuestion.findUnique({ where: { id }, select: { id: true } });
  if (!found) return jsonError('QUESTION_NOT_FOUND', 'প্রশ্নটি পাওয়া যায়নি', 404);
  await prisma().shopQuestion.update({
    where: { id },
    data: {
      ...(answer ? { answer, answeredAt: new Date(), answeredByUserId: guard.actor.id } : {}),
      ...(payload['isHidden'] !== undefined ? { isHidden: payload['isHidden'] === true } : {}),
    },
  });
  return jsonOk({ updated: true });
}

export async function handleAdminShopReviewUpdate(request: Request, ctx: Ctx): Promise<Response> {
  const guard = await requireAdminApiActor(request);
  if (!guard.ok) return guard.response;
  const id = await param(ctx, 'id');
  const hide = (await body(request))['isHidden'] === true;
  const found = await prisma().shopReview.findUnique({ where: { id }, select: { id: true } });
  if (!found) return jsonError('REVIEW_NOT_FOUND', 'মতামতটি পাওয়া যায়নি', 404);
  await prisma().shopReview.update({ where: { id }, data: { isHidden: hide } });
  return jsonOk({ isHidden: hide });
}

export async function handleAdminShopReviewsList(request: Request): Promise<Response> {
  const guard = await requireAdminApiActor(request);
  if (!guard.ok) return guard.response;
  const hidden = new URL(request.url).searchParams.get('filter') ?? 'visible';
  const rows = await prisma().shopReview.findMany({
    where: hidden === 'hidden' ? { isHidden: true } : { isHidden: false },
    orderBy: { createdAt: 'desc' },
    take: 100,
    select: { id: true, kind: true, catalogId: true, rating: true, body: true, isHidden: true, createdAt: true },
  });
  return jsonOk({ items: rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() })) });
}

// ---------------------------------------------------------------------------
// Own stock
// ---------------------------------------------------------------------------

/** The shop's own stock. The imported `stockStatus` column is never read or written here. */
export async function handleAdminShopStockList(request: Request): Promise<Response> {
  const guard = await requireAdminApiActor(request);
  if (!guard.ok) return guard.response;
  const url = new URL(request.url);
  const q = (url.searchParams.get('q') ?? '').trim().slice(0, 60);
  const only = url.searchParams.get('filter') ?? '';
  const rows = await prisma().shopVariantStock.findMany({
    where: {
      ...(url.searchParams.get('state') ? { state: url.searchParams.get('state') as string } : {}),
      ...(q ? { variantId: { contains: q } } : {}),
      ...(only === 'low' ? { state: { in: ['LIMITED', 'OUT_OF_STOCK'] } } : {}),
    },
    orderBy: { updatedAt: 'desc' },
    take: 200,
    select: { id: true, kind: true, variantId: true, state: true, note: true, updatedAt: true },
  });
  return jsonOk({
    items: rows.map((r) => ({ ...r, updatedAt: r.updatedAt.toISOString() })),
  });
}

export async function handleAdminShopStockUpdate(request: Request): Promise<Response> {
  const guard = await requireAdminApiActor(request);
  if (!guard.ok) return guard.response;
  const payload = await body(request);
  const kind = String(payload['kind'] ?? '').toUpperCase();
  const variantId = typeof payload['variantId'] === 'string' ? payload['variantId'].trim() : '';
  const state = String(payload['state'] ?? '').toUpperCase();
  const note = typeof payload['note'] === 'string' ? payload['note'].trim().slice(0, 300) : null;
  if (kind !== 'PRODUCT' && kind !== 'MEDICINE') {
    return jsonError('VALIDATION_ERROR', 'ধরন PRODUCT অথবা MEDICINE হবে', 422);
  }
  if (!variantId) return jsonError('VALIDATION_ERROR', 'ভ্যারিয়েন্ট আইডি দিন', 422);
  if (!['IN_STOCK', 'LIMITED', 'OUT_OF_STOCK', 'UNKNOWN'].includes(state)) {
    return jsonError('VALIDATION_ERROR', 'স্টক অবস্থা সঠিক নয়', 422);
  }

  const validated = await (kind === 'PRODUCT'
    ? prisma().catalogProductVariant.findUnique({ where: { id: variantId }, select: { productId: true } })
    : prisma().catalogMedicineVariant.findUnique({ where: { id: variantId }, select: { medicineId: true } }));
  if (!validated) return jsonError('VARIANT_NOT_FOUND', 'ভ্যারিয়েন্টটি পাওয়া যায়নি', 404);

  const previous = await prisma().shopVariantStock.findUnique({
    where: { kind_variantId: { kind, variantId } },
    select: { state: true },
  });
  await prisma().shopVariantStock.upsert({
    where: { kind_variantId: { kind, variantId } },
    create: { kind, variantId, state, note, updatedByUserId: guard.actor.id },
    update: { state, note, updatedByUserId: guard.actor.id },
  });

  // Going from not-buyable to buyable is what a "back in stock" alert means; it is announced once.
  const wasOut = !previous || previous.state === 'OUT_OF_STOCK' || previous.state === 'UNKNOWN';
  const nowIn = state === 'IN_STOCK' || state === 'LIMITED';
  let notified = 0;
  if (wasOut && nowIn) {
    const alerts = await prisma().shopStockAlert.findMany({
      where: { kind: kind as ShopKind, variantId },
      select: { userId: true },
      take: 500,
    });
    const name = await variantName(kind as ShopKind, variantId);
    for (const alert of alerts) {
      await notifyShopQuietly({
        userId: alert.userId,
        kind: 'back_in_stock',
        title: 'আবার মজুদে এসেছে',
        body: name,
        dedupeKey: `stock:${kind}:${variantId}:${Date.now()}`,
        metadata: { kind, variantId },
      });
      notified += 1;
    }
    await prisma().shopStockAlert.deleteMany({ where: { kind: kind as ShopKind, variantId } });
  }

  return jsonOk({ state, notified });
}

async function variantName(kind: ShopKind, variantId: string): Promise<string> {
  if (kind === 'PRODUCT') {
    const variant = await prisma().catalogProductVariant.findUnique({
      where: { id: variantId },
      select: { productId: true },
    });
    if (!variant) return 'পণ্যটি';
    const row = await prisma().catalogProduct.findUnique({ where: { id: variant.productId }, select: { nameBn: true, nameEn: true } });
    return (row?.nameBn ?? '').trim() || row?.nameEn || 'পণ্যটি';
  }
  const variant = await prisma().catalogMedicineVariant.findUnique({
    where: { id: variantId },
    select: { medicineId: true },
  });
  if (!variant) return 'ওষুধটি';
  const row = await prisma().catalogMedicine.findUnique({ where: { id: variant.medicineId }, select: { brandName: true } });
  return row?.brandName ?? 'ওষুধটি';
}

// ---------------------------------------------------------------------------
// Settings and coupons
// ---------------------------------------------------------------------------

export async function handleAdminShopSettingsGet(request: Request): Promise<Response> {
  const guard = await requireAdminApiActor(request);
  if (!guard.ok) return guard.response;
  invalidateShopSettings();
  const settings = await readShopSettings();
  return jsonOk(settings);
}

export async function handleAdminShopSettingsUpdate(request: Request): Promise<Response> {
  const guard = await requireAdminApiActor(request);
  if (!guard.ok) return guard.response;
  const payload = await body(request);

  const numberOrNull = (key: string, max: number): number | null | undefined => {
    if (!(key in payload)) return undefined;
    const raw = payload[key];
    if (raw === null || raw === '') return null;
    const value = Number(raw);
    if (!Number.isFinite(value) || value < 0 || value > max) throw new Error(`${key} is not a valid number`);
    return Math.round(value * 100) / 100;
  };

  try {
    const delivery = numberOrNull('deliveryFeeBdt', 100_000);
    if (delivery !== undefined) await writeShopSetting('deliveryFeeBdt', delivery);
    const freeOver = numberOrNull('freeDeliveryMinBdt', 1_000_000);
    if (freeOver !== undefined) await writeShopSetting('freeDeliveryMinBdt', freeOver);
    const window = numberOrNull('returnWindowDays', 365);
    if (window !== undefined) await writeShopSetting('returnWindowDays', window);
    const freshness = numberOrNull('comparisonFreshnessDays', 365);
    if (freshness !== undefined && freshness !== null) await writeShopSetting('comparisonFreshnessDays', freshness);
    const cap = numberOrNull('prescriptionMaxQuantity', 100);
    if (cap !== undefined && cap !== null) await writeShopSetting('prescriptionMaxQuantity', cap);
    if (typeof payload['showOtherSiteNames'] === 'boolean') {
      await writeShopSetting('showOtherSiteNames', payload['showOtherSiteNames']);
    }
    if (Array.isArray(payload['paymentMethods'])) {
      const methods = (payload['paymentMethods'] as unknown[]).filter(
        (m): m is string => m === 'COD' || m === 'WALLET' || m === 'ONLINE',
      );
      if (!methods.length) throw new Error('at least one payment method is required');
      await writeShopSetting('paymentMethods', methods);
    }
  } catch (error) {
    return jsonError('VALIDATION_ERROR', error instanceof Error ? error.message : 'মান সঠিক নয়', 422);
  }

  invalidateShopSettings();
  const settings = await readShopSettings();
  return jsonOk(settings satisfies ShopSettings);
}

export async function handleAdminShopCouponsList(request: Request): Promise<Response> {
  const guard = await requireAdminApiActor(request);
  if (!guard.ok) return guard.response;
  const rows = await prisma().shopCoupon.findMany({ orderBy: { createdAt: 'desc' }, take: 200 });
  const counts = rows.length
    ? await prisma().shopCouponRedemption.groupBy({
        by: ['couponId'],
        where: { couponId: { in: rows.map((r) => r.id) } },
        _count: { _all: true },
      })
    : [];
  const redemptions = new Map(counts.map((c) => [c.couponId, c._count._all]));
  return jsonOk({
    items: rows.map((row) => ({
      id: row.id,
      code: row.code,
      titleBn: row.titleBn,
      titleEn: row.titleEn,
      kind: row.kind,
      value: toNumber(row.value),
      minSubtotalBdt: toNumber(row.minSubtotalBdt),
      maxDiscountBdt: row.maxDiscountBdt === null ? null : toNumber(row.maxDiscountBdt),
      startsAt: row.startsAt ? row.startsAt.toISOString() : null,
      endsAt: row.endsAt ? row.endsAt.toISOString() : null,
      totalLimit: row.totalLimit,
      perCustomerLimit: row.perCustomerLimit,
      usedCount: row.usedCount,
      redemptions: redemptions.get(row.id) ?? 0,
      isActive: row.isActive,
    })),
  });
}

/** Creating a coupon; the code is the identity, so a duplicate is refused rather than merged. */
export async function handleAdminShopCouponCreate(request: Request): Promise<Response> {
  const guard = await requireAdminApiActor(request);
  if (!guard.ok) return guard.response;
  const payload = await body(request);
  const code = String(payload['code'] ?? '').trim().toUpperCase();
  const titleBn = String(payload['titleBn'] ?? '').trim();
  const titleEn = String(payload['titleEn'] ?? '').trim();
  const kind = String(payload['kind'] ?? '').toUpperCase();
  const value = Number(payload['value']);

  if (!/^[A-Z0-9-]{3,40}$/.test(code)) return jsonError('VALIDATION_ERROR', 'কুপন কোড ৩–৪০ অক্ষরের হবে (A-Z, 0-9, -)', 422);
  if (titleBn.length < 2 || titleEn.length < 2) return jsonError('VALIDATION_ERROR', 'শিরোনাম দুটি ভাষায় দিন', 422);
  if (kind !== 'PERCENT' && kind !== 'AMOUNT') return jsonError('VALIDATION_ERROR', 'ধরন PERCENT অথবা AMOUNT হবে', 422);
  if (!Number.isFinite(value) || value <= 0) return jsonError('VALIDATION_ERROR', 'মান শূন্যের বেশি হবে', 422);
  if (kind === 'PERCENT' && value > 100) return jsonError('VALIDATION_ERROR', 'শতকরা ১০০ এর বেশি হতে পারে না', 422);

  const existing = await prisma().shopCoupon.findUnique({ where: { code }, select: { id: true } });
  if (existing) return jsonError('COUPON_EXISTS', 'এই কোডে একটি কুপন আছে', 409);

  const date = (key: string): Date | null => {
    const raw = payload[key];
    if (typeof raw !== 'string' || !raw) return null;
    const parsed = new Date(raw);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  };
  const intOrNull = (key: string): number | null => {
    const raw = payload[key];
    if (raw === null || raw === undefined || raw === '') return null;
    const value = Number(raw);
    return Number.isInteger(value) && value > 0 ? value : null;
  };

  const created = await prisma().shopCoupon.create({
    data: {
      code,
      titleBn: titleBn.slice(0, 120),
      titleEn: titleEn.slice(0, 120),
      kind,
      value: value.toFixed(2),
      minSubtotalBdt: Math.max(0, Number(payload['minSubtotalBdt'] ?? 0) || 0).toFixed(2),
      maxDiscountBdt: payload['maxDiscountBdt'] === null || payload['maxDiscountBdt'] === undefined || payload['maxDiscountBdt'] === ''
        ? null
        : Math.max(0, Number(payload['maxDiscountBdt']) || 0).toFixed(2),
      startsAt: date('startsAt'),
      endsAt: date('endsAt'),
      totalLimit: intOrNull('totalLimit'),
      perCustomerLimit: intOrNull('perCustomerLimit') ?? 1,
      isActive: payload['isActive'] !== false,
    },
    select: { id: true, code: true },
  });
  return jsonOk(created, { status: 201 });
}

export async function handleAdminShopCouponUpdate(request: Request, ctx: Ctx): Promise<Response> {
  const guard = await requireAdminApiActor(request);
  if (!guard.ok) return guard.response;
  const id = await param(ctx, 'id');
  const payload = await body(request);
  const found = await prisma().shopCoupon.findUnique({ where: { id }, select: { id: true } });
  if (!found) return jsonError('COUPON_NOT_FOUND', 'কুপনটি পাওয়া যায়নি', 404);
  await prisma().shopCoupon.update({
    where: { id },
    data: { ...(typeof payload['isActive'] === 'boolean' ? { isActive: payload['isActive'] } : {}) },
  });
  return jsonOk({ updated: true });
}
