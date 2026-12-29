/**
 * /api/mobile/shop — every shop route in one Express router, mounted in `src/server.ts`.
 *
 * Auth: the same mobile JWT the rest of `/api/mobile` uses. Reads are open so a guest can browse
 * (H03); anything that touches a customer's own data requires the bearer token.
 */
import express, { type Request, type Response } from 'express';

import { UserRole, UserStatus } from '../../generated/prisma/index.js';
import { assertJwtSessionActive, touchJwtSession } from '../auth/session-guard.helper.js';
import { verifyMobileJwt } from '../auth/tokens/mobile-jwt.js';
import {
  addStockAlert,
  addWishlist,
  checkCoupon,
  createAddress,
  deleteAddress,
  listAddresses,
  listAreas,
  listCoupons,
  listPrescriptions,
  listUnions,
  listWishlist,
  nearestAreas,
  removeStockAlert,
  removeWishlist,
  setDefaultAddress,
  shoppingOverview,
  updateAddress,
  type AddressInput,
} from './shop.account.js';
import {
  ANIMAL_BN,
  ANIMAL_EN,
  ANIMAL_KEYS,
  animalKeyOf,
  getDepartment,
  listDepartments,
  listProducts,
  listReviews,
  productById,
  ratingMap,
  searchDepartments,
  type ListQuery,
} from './shop.catalog.js';
import {
  cancelOrder,
  createReturn,
  listOrders,
  listReturns,
  orderDetail,
  placeOrder,
  quote,
  reorder,
  restartOnlinePayment,
  verifyOnlinePayment,
  writeReview,
} from './shop.orders.js';
import { readShopSettings } from './shop.settings.js';
import { bodyObject, isPurchasable, prisma, queryBool, queryNumber, queryString, sendError, sendOk, ShopError, type ShopKind, type StockState } from './shop.shared.js';

const router = express.Router();

/** Express 5 types a route param as string | string[]; a single segment is always a string. */
const param = (req: Request, key: string): string => {
  const raw = req.params[key];
  return Array.isArray(raw) ? (raw[0] ?? '') : (raw ?? '');
};

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------

function bearer(req: Request): string | null {
  return /^Bearer\s+(.+)$/i.exec(req.headers.authorization?.trim() ?? '')?.[1]?.trim() ?? null;
}

async function userIdFrom(req: Request): Promise<string> {
  const token = bearer(req);
  if (!token) throw new ShopError(401, 'UNAUTHORIZED', 'আবার লগইন করুন।');
  const payload = await verifyMobileJwt(token);
  if (!payload) throw new ShopError(401, 'UNAUTHORIZED', 'আবার লগইন করুন।');
  if ((await assertJwtSessionActive(payload, 'mobile')) === 'revoked') {
    throw new ShopError(401, 'UNAUTHORIZED', 'আবার লগইন করুন।');
  }
  const user = await prisma().user.findUnique({ where: { id: payload.sub }, select: { id: true, role: true, status: true } });
  if (!user || user.role !== UserRole.CUSTOMER || user.status !== UserStatus.ACTIVE) {
    throw new ShopError(403, 'FORBIDDEN', 'এই কাজটি করার অনুমতি নেই।');
  }
  await touchJwtSession(payload);
  return user.id;
}

/** Reads work without a token; when one is present its owner is used for the personal parts. */
async function optionalUserId(req: Request): Promise<string | null> {
  if (!bearer(req)) return null;
  try {
    return await userIdFrom(req);
  } catch {
    return null;
  }
}

/** One wrapper for every handler: same envelope, same error shape, no stack in the reply. */
function handle(fn: (req: Request, res: Response) => Promise<void>) {
  return async (req: Request, res: Response): Promise<void> => {
    try {
      await fn(req, res);
    } catch (error) {
      sendError(res, error);
    }
  };
}

const kindParam = (req: Request): ShopKind => {
  const raw = param(req, 'kind').toUpperCase();
  if (raw !== 'PRODUCT' && raw !== 'MEDICINE') throw new ShopError(422, 'VALIDATION_ERROR', 'পণ্যের ধরন সঠিক নয়।');
  return raw;
};

const listQuery = (req: Request): ListQuery => ({
  department: queryString(req, 'department'),
  sub: queryString(req, 'sub'),
  q: queryString(req, 'q'),
  animal: queryString(req, 'animal'),
  brand: queryString(req, 'brand'),
  minPrice: queryNumber(req, 'minPrice'),
  maxPrice: queryNumber(req, 'maxPrice'),
  inStockOnly: queryBool(req, 'inStock'),
  sort: queryString(req, 'sort'),
  page: queryNumber(req, 'page'),
  limit: queryNumber(req, 'limit'),
});

// ---------------------------------------------------------------------------
// S01 shop home
// ---------------------------------------------------------------------------

/**
 * Everything S01 draws, in one call: every department, three shelves, the eight animals, the
 * prescription card, the customer's own counts and the delivery line.
 * A shelf with no rows is left out of the reply, so the app can simply not draw it.
 *
 * A shelf is ordered by the catalogue default: `AVAILABLE` with a photo first, then the rest, so a
 * shelf is never made only of rows the customer cannot buy.
 */
router.get(
  '/home',
  handle(async (req, res) => {
    const userId = await optionalUserId(req);
    const [departments, settings, newest, cheap, medicines, overview, prescriptions] = await Promise.all([
      listDepartments(),
      readShopSettings(),
      listProducts({ sort: 'newest', limit: 8, page: 1 }),
      listProducts({ sort: 'price_asc', limit: 8, page: 1 }),
      listProducts({ department: 'medicine', sort: 'newest', limit: 8, page: 1 }),
      userId ? shoppingOverview(userId) : Promise.resolve(null),
      userId ? listPrescriptions(userId) : Promise.resolve([]),
    ]);

    const shelves = [
      { key: 'new', titleBn: 'নতুন এসেছে', rows: newest.items },
      { key: 'cheap', titleBn: 'কম দামে', rows: cheap.items },
      { key: 'medicine', titleBn: 'ওষুধ ও ভিটামিন', rows: medicines.items },
    ].filter((shelf) => shelf.rows.length > 0);

    const buyable = prescriptions
      .map((p) => ({ id: p.id, serial: p.serial, doctorName: p.doctorName, medicines: p.medicines.filter((m) => m.priceBdt !== null) }))
      .filter((p) => p.medicines.length > 0);

    sendOk(res, {
      departments: departments
        .filter(visibleDepartment)
        .map((d) => ({ key: d.key, nameBn: d.nameBn, nameEn: d.nameEn, drawing: d.drawing, count: d.count })),
      animals: ANIMAL_KEYS.map((key) => ({ key, nameBn: ANIMAL_BN[key], nameEn: ANIMAL_EN[key] })),
      shelves,
      prescription: buyable[0] ?? null,
      overview,
      delivery: { feeBdt: settings.deliveryFeeBdt, freeOverBdt: settings.freeDeliveryMinBdt },
      paymentMethods: settings.paymentMethods,
    });
  }),
);

/** B1: eleven departments always show, even empty. `other` shows only when it holds something. */
function visibleDepartment(d: { key: string; count: number }): boolean {
  return d.key !== 'other' || d.count > 0;
}

// ---------------------------------------------------------------------------
// S02 / S03 departments
// ---------------------------------------------------------------------------

router.get(
  '/departments',
  handle(async (req, res) => {
    // `?animal=` narrows every count to that animal, so S03 can draw only what that animal has.
    const departments = await listDepartments(animalKeyOf(queryString(req, 'animal')));
    sendOk(res, {
      items: departments
        .filter(visibleDepartment)
        .map((d) => ({
          key: d.key,
          nameBn: d.nameBn,
          nameEn: d.nameEn,
          drawing: d.drawing,
          count: d.count,
          subs: d.subs.filter((s) => s.count > 0),
        })),
    });
  }),
);

router.get(
  '/departments/:key',
  handle(async (req, res) => {
    const department = await getDepartment(param(req, 'key'));
    sendOk(res, {
      key: department.key,
      nameBn: department.nameBn,
      nameEn: department.nameEn,
      drawing: department.drawing,
      count: department.count,
      subs: department.subs.filter((s) => s.count > 0),
    });
  }),
);

// ---------------------------------------------------------------------------
// S04 search
// ---------------------------------------------------------------------------

router.get(
  '/search',
  handle(async (req, res) => {
    const q = (queryString(req, 'q') ?? '').trim();
    if (q.length < 2) throw new ShopError(422, 'QUERY_TOO_SHORT', 'অন্তত দুই অক্ষর লিখুন।');
    const userId = await optionalUserId(req);
    const [departments, products] = await Promise.all([
      searchDepartments(q),
      listProducts({ q, limit: 20, page: queryNumber(req, 'page') ?? 1 }),
    ]);
    if (userId) {
      await prisma().shopSearchTerm.upsert({
        where: { userId_term: { userId, term: q.slice(0, 120) } },
        create: { userId, term: q.slice(0, 120) },
        update: { createdAt: new Date() },
      });
    }
    sendOk(res, { query: q, departments, products });
  }),
);

router.get(
  '/search/recent',
  handle(async (req, res) => {
    const userId = await userIdFrom(req);
    const rows = await prisma().shopSearchTerm.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, take: 8, select: { term: true } });
    sendOk(res, { items: rows.map((r) => r.term) });
  }),
);

router.delete(
  '/search/recent',
  handle(async (req, res) => {
    const userId = await userIdFrom(req);
    const term = queryString(req, 'term');
    if (!term) throw new ShopError(422, 'VALIDATION_ERROR', 'শব্দটি দিন।');
    await prisma().shopSearchTerm.deleteMany({ where: { userId, term } });
    sendOk(res, { removed: true });
  }),
);

// ---------------------------------------------------------------------------
// S05 / S06 list and filters
// ---------------------------------------------------------------------------

router.get(
  '/products',
  handle(async (req, res) => {
    sendOk(res, await listProducts(listQuery(req)));
  }),
);

/** S06 sheet: the same filters the list honours, plus the values that exist in the current result. */
router.get(
  '/filters',
  handle(async (req, res) => {
    const page = await listProducts({ ...listQuery(req), limit: 40 });
    const subs = req.query['department']
      ? (await getDepartment(String(req.query['department']))).subs.filter((s) => s.count > 0)
      : [];
    sendOk(res, {
      animals: page.animals,
      brands: page.brands,
      priceRange: page.priceRange,
      subs,
      total: page.total,
    });
  }),
);

// ---------------------------------------------------------------------------
// S07 / S09 / S10 one product
// ---------------------------------------------------------------------------

router.get(
  '/products/:kind/:id',
  handle(async (req, res) => {
    const wanted = typeof req.query['variantId'] === 'string' ? req.query['variantId'] : undefined;
    const detail = await productById(kindParam(req), param(req, 'id'), wanted);
    const userId = await optionalUserId(req);
    const [wishlisted, alerts] = userId
      ? await Promise.all([
          prisma().shopWishlistItem.findFirst({ where: { userId, kind: detail.kind, catalogId: detail.id }, select: { variantId: true } }),
          prisma().shopStockAlert.findFirst({ where: { userId, kind: detail.kind, catalogId: detail.id }, select: { variantId: true } }),
        ])
      : [null, null];
    sendOk(res, { ...detail, wishlistedVariantId: wishlisted?.variantId ?? null, alertVariantId: alerts?.variantId ?? null });
  }),
);

router.get(
  '/products/:kind/:id/reviews',
  handle(async (req, res) => {
    sendOk(res, await listReviews(kindParam(req), param(req, 'id'), queryNumber(req, 'page') ?? 1, queryNumber(req, 'limit') ?? 20));
  }),
);

router.post(
  '/products/:kind/:id/price-report',
  handle(async (req, res) => {
    const userId = await optionalUserId(req);
    const body = bodyObject(req);
    const note = typeof body['note'] === 'string' ? body['note'].trim().slice(0, 300) : null;
    await prisma().shopPriceReport.create({
      data: {
        kind: kindParam(req),
        variantId: typeof body['variantId'] === 'string' ? body['variantId'] : (param(req, 'id')),
        sourceId: typeof body['sourceId'] === 'string' ? body['sourceId'] : null,
        userId,
        note,
      },
    });
    sendOk(res, { received: true }, 201);
  }),
);

router.get(
  '/products/:kind/:id/questions',
  handle(async (req, res) => {
    const rows = await prisma().shopQuestion.findMany({
      where: { kind: kindParam(req), catalogId: param(req, 'id'), isHidden: false },
      orderBy: { createdAt: 'desc' },
      take: 20,
      select: { id: true, question: true, answer: true, answeredAt: true, createdAt: true },
    });
    sendOk(res, {
      items: rows.map((r) => ({
        id: r.id,
        question: r.question,
        answer: r.answer,
        answeredAt: r.answeredAt ? r.answeredAt.toISOString() : null,
        askedAt: r.createdAt.toISOString(),
      })),
    });
  }),
);

router.post(
  '/products/:kind/:id/questions',
  handle(async (req, res) => {
    const userId = await userIdFrom(req);
    const question = String(bodyObject(req)['question'] ?? '').trim();
    if (question.length < 5 || question.length > 500) throw new ShopError(422, 'VALIDATION_ERROR', 'প্রশ্নটি ৫ থেকে ৫০০ অক্ষরের মধ্যে লিখুন।');
    const recent = await prisma().shopQuestion.count({ where: { userId, createdAt: { gte: new Date(Date.now() - 86_400_000) } } });
    if (recent >= 20) throw new ShopError(429, 'TOO_MANY_QUESTIONS', 'আজ আর প্রশ্ন করা যাবে না।');
    const created = await prisma().shopQuestion.create({
      data: { kind: kindParam(req), catalogId: param(req, 'id'), userId, question },
      select: { id: true },
    });
    sendOk(res, { id: created.id }, 201);
  }),
);

// ---------------------------------------------------------------------------
// S12 / S13 quote
// ---------------------------------------------------------------------------

router.post(
  '/cart/quote',
  handle(async (req, res) => {
    const userId = await optionalUserId(req);
    const body = bodyObject(req);
    const result = await quote({
      userId,
      rawLines: body['items'],
      couponCode: typeof body['couponCode'] === 'string' ? body['couponCode'] : undefined,
    });
    sendOk(res, result);
  }),
);

// ---------------------------------------------------------------------------
// S11 prescriptions
// ---------------------------------------------------------------------------

router.get(
  '/prescriptions',
  handle(async (req, res) => {
    const userId = await userIdFrom(req);
    sendOk(res, { items: await listPrescriptions(userId) });
  }),
);

// ---------------------------------------------------------------------------
// S14 addresses and the area picker
// ---------------------------------------------------------------------------

/**
 * F6: the nearest upazila to a position. The `Area` tables hold no coordinates, so this answers
 * `{ items: [] }` and the app saves the position and lets the customer pick the area. The route
 * exists so the app has one place to ask, whatever the data says later.
 */
router.get(
  '/areas/nearest',
  handle(async (req, res) => {
    const lat = queryNumber(req, 'lat');
    const lng = queryNumber(req, 'lng');
    if (lat === undefined || lng === undefined || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      throw new ShopError(422, 'VALIDATION_ERROR', 'অবস্থানটি সঠিক নয়।');
    }
    sendOk(res, { items: await nearestAreas(lat, lng) });
  }),
);

router.get(
  '/areas',
  handle(async (req, res) => {
    const level = queryString(req, 'level') ?? 'division';
    const parentId = queryString(req, 'parentId');
    if (level === 'union') {
      if (!parentId) throw new ShopError(422, 'VALIDATION_ERROR', 'উপজেলা বেছে নিন।');
      sendOk(res, { items: await listUnions(parentId) });
      return;
    }
    if (level !== 'division' && level !== 'district' && level !== 'upazila') {
      throw new ShopError(422, 'VALIDATION_ERROR', 'এলাকার স্তর সঠিক নয়।');
    }
    sendOk(res, { items: await listAreas(level, parentId) });
  }),
);

function addressInput(body: Record<string, unknown>): AddressInput {
  const optional = (key: string): string | undefined => (typeof body[key] === 'string' && (body[key] as string).trim() ? (body[key] as string).trim() : undefined);
  const addressLine = typeof body['addressLine'] === 'string' ? (body['addressLine'] as string).trim() : '';
  if (addressLine.length < 5 || addressLine.length > 300) throw new ShopError(422, 'VALIDATION_ERROR', 'সম্পূর্ণ ঠিকানাটি ৫ থেকে ৩০০ অক্ষরের মধ্যে লিখুন।');
  const recipientName = typeof body['recipientName'] === 'string' ? (body['recipientName'] as string).trim() : '';
  if (recipientName.length < 2 || recipientName.length > 120) throw new ShopError(422, 'VALIDATION_ERROR', 'যিনি নেবেন তাঁর নাম লিখুন।');
  const optionalNumber = (key: string): number | undefined => {
    const raw = body[key];
    if (raw === null || raw === undefined || raw === '') return undefined;
    const n = Number(raw);
    return Number.isFinite(n) ? n : undefined;
  };
  const takenAt = optional('locationTakenAt');
  return {
    label: optional('label'),
    recipientName,
    phone: typeof body['phone'] === 'string' ? (body['phone'] as string).trim() : '',
    divisionId: optional('divisionId'),
    districtId: optional('districtId'),
    upazilaId: optional('upazilaId'),
    unionId: optional('unionId'),
    cityCorporation: optional('cityCorporation'),
    wardNo: optional('wardNo'),
    areaText: optional('areaText'),
    addressLine,
    isDefault: body['isDefault'] === true,
    latitude: optionalNumber('latitude'),
    longitude: optionalNumber('longitude'),
    accuracyM: optionalNumber('accuracyM'),
    locationTakenAt: takenAt ? new Date(takenAt) : undefined,
  };
}

router.get(
  '/addresses',
  handle(async (req, res) => {
    const userId = await userIdFrom(req);
    sendOk(res, { items: await listAddresses(userId) });
  }),
);

router.post(
  '/addresses',
  handle(async (req, res) => {
    const userId = await userIdFrom(req);
    sendOk(res, await createAddress(userId, addressInput(bodyObject(req))), 201);
  }),
);

router.put(
  '/addresses/:id',
  handle(async (req, res) => {
    const userId = await userIdFrom(req);
    sendOk(res, await updateAddress(userId, param(req, 'id'), addressInput(bodyObject(req))));
  }),
);

router.delete(
  '/addresses/:id',
  handle(async (req, res) => {
    const userId = await userIdFrom(req);
    await deleteAddress(userId, param(req, 'id'));
    sendOk(res, { removed: true });
  }),
);

router.post(
  '/addresses/:id/default',
  handle(async (req, res) => {
    const userId = await userIdFrom(req);
    await setDefaultAddress(userId, param(req, 'id'));
    sendOk(res, { ok: true });
  }),
);

// ---------------------------------------------------------------------------
// S15 / S17 orders
// ---------------------------------------------------------------------------

router.get(
  '/orders',
  handle(async (req, res) => {
    const userId = await userIdFrom(req);
    const tab = queryString(req, 'tab');
    sendOk(
      res,
      await listOrders(userId, tab === 'active' ? 'active' : tab === 'finished' ? 'finished' : 'all', queryNumber(req, 'page') ?? 1, queryNumber(req, 'limit') ?? 20),
    );
  }),
);

router.post(
  '/orders',
  handle(async (req, res) => {
    const userId = await userIdFrom(req);
    const body = bodyObject(req);
    const method = String(body['paymentMethod'] ?? '').toUpperCase();
    if (method !== 'COD' && method !== 'WALLET' && method !== 'ONLINE') {
      throw new ShopError(422, 'VALIDATION_ERROR', 'পেমেন্ট পদ্ধতি বেছে নিন।');
    }
    const idempotencyKey = typeof body['idempotencyKey'] === 'string' ? body['idempotencyKey'] : (req.header('Idempotency-Key') ?? '');
    if (!idempotencyKey.trim()) throw new ShopError(422, 'IDEMPOTENCY_KEY_REQUIRED', 'আবার চেষ্টা করুন।');
    sendOk(
      res,
      await placeOrder({
        userId,
        idempotencyKey,
        rawLines: body['items'],
        addressId: String(body['addressId'] ?? ''),
        couponCode: typeof body['couponCode'] === 'string' ? body['couponCode'] : undefined,
        paymentMethod: method,
        note: typeof body['note'] === 'string' ? body['note'] : undefined,
        prescriptionId: typeof body['prescriptionId'] === 'string' ? body['prescriptionId'] : undefined,
        expectedTotalBdt:
          typeof body['expectedTotalBdt'] === 'number' && Number.isFinite(body['expectedTotalBdt'])
            ? body['expectedTotalBdt']
            : undefined,
      }),
      201,
    );
  }),
);

router.get(
  '/orders/:id',
  handle(async (req, res) => {
    const userId = await userIdFrom(req);
    sendOk(res, await orderDetail(userId, param(req, 'id')));
  }),
);

router.post(
  '/orders/:id/cancel',
  handle(async (req, res) => {
    const userId = await userIdFrom(req);
    const reason = String(bodyObject(req)['reason'] ?? '');
    sendOk(res, await cancelOrder(userId, param(req, 'id'), reason));
  }),
);

router.post(
  '/orders/:id/reorder',
  handle(async (req, res) => {
    const userId = await userIdFrom(req);
    sendOk(res, await reorder(userId, param(req, 'id')));
  }),
);

router.post(
  '/orders/:id/payment',
  handle(async (req, res) => {
    const userId = await userIdFrom(req);
    const merchantTransactionId = String(bodyObject(req)['merchantTransactionId'] ?? '');
    if (!merchantTransactionId) throw new ShopError(422, 'VALIDATION_ERROR', 'পেমেন্টের তথ্য নেই।');
    sendOk(res, await verifyOnlinePayment(userId, param(req, 'id'), merchantTransactionId));
  }),
);

router.post(
  '/orders/:id/pay',
  handle(async (req, res) => {
    const userId = await userIdFrom(req);
    sendOk(res, await restartOnlinePayment(userId, param(req, 'id')));
  }),
);

// ---------------------------------------------------------------------------
// S16 my shopping
// ---------------------------------------------------------------------------

router.get(
  '/overview',
  handle(async (req, res) => {
    const userId = await userIdFrom(req);
    sendOk(res, await shoppingOverview(userId));
  }),
);

// ---------------------------------------------------------------------------
// S18 wishlist and stock alerts
// ---------------------------------------------------------------------------

router.get(
  '/wishlist',
  handle(async (req, res) => {
    const userId = await userIdFrom(req);
    sendOk(res, { items: await listWishlist(userId) });
  }),
);

router.post(
  '/wishlist',
  handle(async (req, res) => {
    const userId = await userIdFrom(req);
    const body = bodyObject(req);
    await addWishlist(userId, body['kind'] === 'MEDICINE' ? 'MEDICINE' : 'PRODUCT', String(body['variantId'] ?? ''));
    sendOk(res, { saved: true }, 201);
  }),
);

router.delete(
  '/wishlist',
  handle(async (req, res) => {
    const userId = await userIdFrom(req);
    await removeWishlist(userId, queryString(req, 'kind') === 'MEDICINE' ? 'MEDICINE' : 'PRODUCT', queryString(req, 'variantId') ?? '');
    sendOk(res, { removed: true });
  }),
);

router.post(
  '/stock-alerts',
  handle(async (req, res) => {
    const userId = await userIdFrom(req);
    const body = bodyObject(req);
    await addStockAlert(userId, body['kind'] === 'MEDICINE' ? 'MEDICINE' : 'PRODUCT', String(body['variantId'] ?? ''));
    sendOk(res, { saved: true }, 201);
  }),
);

router.delete(
  '/stock-alerts',
  handle(async (req, res) => {
    const userId = await userIdFrom(req);
    await removeStockAlert(userId, queryString(req, 'kind') === 'MEDICINE' ? 'MEDICINE' : 'PRODUCT', queryString(req, 'variantId') ?? '');
    sendOk(res, { removed: true });
  }),
);

// ---------------------------------------------------------------------------
// S19 coupons
// ---------------------------------------------------------------------------

router.get(
  '/coupons',
  handle(async (req, res) => {
    const userId = await userIdFrom(req);
    sendOk(res, await listCoupons(userId, queryNumber(req, 'subtotal') ?? 0));
  }),
);

router.post(
  '/coupons/check',
  handle(async (req, res) => {
    const userId = await userIdFrom(req);
    const body = bodyObject(req);
    sendOk(res, await checkCoupon(userId, String(body['code'] ?? ''), Number(body['subtotal'] ?? 0) || 0));
  }),
);

// ---------------------------------------------------------------------------
// S20 review, S21 return
// ---------------------------------------------------------------------------

router.post(
  '/reviews',
  handle(async (req, res) => {
    const userId = await userIdFrom(req);
    const body = bodyObject(req);
    const rating = Number(body['rating']);
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw new ShopError(422, 'VALIDATION_ERROR', 'রেটিং ১ থেকে ৫ এর মধ্যে দিন।');
    const photoUrls = Array.isArray(body['photoUrls']) ? (body['photoUrls'] as unknown[]).filter((u): u is string => typeof u === 'string') : [];
    sendOk(
      res,
      await writeReview({
        userId,
        orderItemId: String(body['orderItemId'] ?? ''),
        rating,
        body: typeof body['body'] === 'string' ? body['body'] : undefined,
        photoUrls,
      }),
      201,
    );
  }),
);

router.get(
  '/returns',
  handle(async (req, res) => {
    const userId = await userIdFrom(req);
    sendOk(res, { items: await listReturns(userId) });
  }),
);

router.post(
  '/returns',
  handle(async (req, res) => {
    const userId = await userIdFrom(req);
    const body = bodyObject(req);
    sendOk(
      res,
      await createReturn({
        userId,
        orderItemId: String(body['orderItemId'] ?? ''),
        reason: String(body['reason'] ?? ''),
        note: typeof body['note'] === 'string' ? body['note'] : undefined,
        photoUrl: typeof body['photoUrl'] === 'string' ? body['photoUrl'] : undefined,
      }),
      201,
    );
  }),
);

// ---------------------------------------------------------------------------
// Small shared helpers the app calls before it has a product id
// ---------------------------------------------------------------------------

/** S05 needs a rating for rows it already has; one call for any number of catalog ids. */
router.post(
  '/ratings',
  handle(async (req, res) => {
    const body = bodyObject(req);
    const ids = Array.isArray(body['ids']) ? (body['ids'] as unknown[]).filter((i): i is string => typeof i === 'string').slice(0, 60) : [];
    const kind: ShopKind = body['kind'] === 'MEDICINE' ? 'MEDICINE' : 'PRODUCT';
    const map = await ratingMap(kind, ids);
    sendOk(res, { items: [...map].map(([id, value]) => ({ id, ...value })) });
  }),
);

/** The stock words the app prints, so the text lives in one place. */
router.get(
  '/stock-legend',
  handle(async (_req, res) => {
    const rows: Array<{ state: StockState; textBn: string; buyable: boolean }> = [
      { state: 'IN_STOCK', textBn: 'মজুদ আছে', buyable: true },
      { state: 'LIMITED', textBn: 'সীমিত মজুদ', buyable: true },
      { state: 'OUT_OF_STOCK', textBn: 'মজুদ নেই', buyable: false },
      { state: 'UNKNOWN', textBn: 'অর্ডারের পর নিশ্চিত করা হবে', buyable: false },
    ];
    sendOk(res, { items: rows.map((r) => ({ ...r, buyable: isPurchasable(r.state) })) });
  }),
);

export { router as shopRouter };
