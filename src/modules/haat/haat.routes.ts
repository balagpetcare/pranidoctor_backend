import type { Request, RequestHandler, Response, Router } from 'express';

import type { Prisma } from '../../generated/prisma/index.js';
import { getPrisma } from '../../shared/database/prisma.js';
import { authenticateMobileCustomer } from '../auth/mobile-express.middleware.js';
import { guardFields } from '../contact-guard/index.js';
import { notifyUser } from '../service-flow/notify.service.js';

import { loadBannedSellers, loadHaatConfig } from './haat.config.js';
import { HaatError, haatErrors } from './haat.errors.js';
import {
  changedFields,
  customerProfileId,
  DAY_MS,
  healthSummary,
  listingInclude,
  ownListing,
  publicListing,
  readListingForm,
  readPhotoIds,
  sellableAnimal,
} from './haat.listing.js';
import { searchUpazilas } from './haat.location.js';
import { priceHelp } from './haat.price.js';
import { canRevealSellerPhone, canTransition, distanceKm, needsNewApproval, publicDistance, withinLimit, type ListingStatus } from './haat.rules.js';

const json = (res: Response, data: unknown, status = 200): void => {
  res.status(status).json({ ok: true, data });
};
const userId = (req: Request): string => req.user?.id ?? '';
const idOf = (req: Request): string => String(req.params['id'] ?? '');
const str = (value: unknown, max = 120): string | undefined => {
  const s = typeof value === 'string' ? value.trim().slice(0, max) : '';
  return s || undefined;
};
const numeric = (value: unknown): number | undefined => {
  if (typeof value !== 'string' || value.trim() === '') return undefined;
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
};

/** Known refusals go back as a clear message; anything else reaches the app's error handler. */
const route =
  (handler: (req: Request, res: Response) => Promise<void>): RequestHandler =>
  (req, res, next) => {
    handler(req, res).catch((error: unknown) => {
      if (error instanceof HaatError) {
        res.status(error.status).json({ ok: false, error: { code: error.code, message: error.messageBn } });
        return;
      }
      next(error);
    });
  };

async function guardText(req: Request, fields: Record<string, unknown>): Promise<void> {
  const blocked = await guardFields(userId(req), 'USER_CHAT', fields, {});
  if (blocked) throw new HaatError(blocked.code, blocked.messageBn, blocked.suspended ? 403 : 422);
}

async function assertMaySell(sellerId: string): Promise<void> {
  if ((await loadBannedSellers()).includes(sellerId)) throw haatErrors.sellerBanned();
}

const visible = (): Prisma.HaatListingWhereInput => ({ status: 'ACTIVE', expiresAt: { gt: new Date() }, category: { enabled: true } });

const ownListingRow = (req: Request) => getPrisma().haatListing.findFirst({ where: { id: idOf(req), sellerId: userId(req) }, include: listingInclude });

const blockBetween = (a: string, b: string) =>
  getPrisma().haatBlock.findFirst({ where: { OR: [{ blockerId: a, blockedId: b }, { blockerId: b, blockedId: a }] } });

const range = (min: number | undefined, max: number | undefined) =>
  min === undefined && max === undefined ? undefined : { ...(min === undefined ? {} : { gte: min }), ...(max === undefined ? {} : { lte: max }) };

export function configureHaatRoutes(router: Router): void {
  router.use(authenticateMobileCustomer);

  router.get('/categories', route(async (_req, res) => {
    json(res, await getPrisma().haatCategory.findMany({ where: { enabled: true }, orderBy: { sortOrder: 'asc' } }));
  }));

  router.get('/areas', route(async (req, res) => {
    const term = str(req.query['q']);
    json(res, { items: term ? await searchUpazilas(term) : [] });
  }));

  // ------------------------------------------------------------------ browse

  router.get('/listings', route(async (req, res) => {
    const db = getPrisma();
    const q = req.query;
    const take = Math.min(Math.max(Math.trunc(numeric(q['limit']) ?? 20), 1), 50);
    const page = Math.min(Math.max(Math.trunc(numeric(q['page']) ?? 1), 1), 1000);
    const [lat, lng, radius] = [numeric(q['lat']), numeric(q['lng']), numeric(q['distanceKm'])];
    const point = lat !== undefined && lng !== undefined ? { lat, lng } : null;
    const category = str(q['category']);
    const kinds = str(q['kinds'])?.split(',').filter(Boolean);
    const form = q['form'] === 'STANDING' ? 'STANDING' : q['form'] === 'HARVESTED' ? 'HARVESTED' : undefined;
    const breed = str(q['breed']);
    const search = str(q['search']);
    const price = range(numeric(q['minPrice']), numeric(q['maxPrice']));
    const weight = range(numeric(q['minWeight']), numeric(q['maxWeight']));
    const age = range(numeric(q['minAgeDays']), numeric(q['maxAgeDays']));

    const blocks = await db.haatBlock.findMany({ where: { OR: [{ blockerId: userId(req) }, { blockedId: userId(req) }] } });
    const hidden = blocks.map((b) => (b.blockerId === userId(req) ? b.blockedId : b.blockerId));
    const contains = { contains: search ?? '', mode: 'insensitive' as const };
    const base: Prisma.HaatListingWhereInput = {
      ...visible(),
      ...(category ? { category: { enabled: true, code: category } } : {}),
      ...(hidden.length ? { sellerId: { notIn: hidden } } : {}),
    };
    const produce: Prisma.HaatListingWhereInput[] = [
      ...(kinds?.length ? [{ produceKind: { in: kinds } }] : []),
      ...(form ? [{ produceForm: form as 'STANDING' | 'HARVESTED' }] : []),
    ];
    const where: Prisma.HaatListingWhereInput = {
      ...base,
      ...(breed ? { breedCode: breed } : {}),
      ...(price ? { priceBdt: price } : {}),
      ...(weight ? { weightKg: weight } : {}),
      ...(age ? { ageDays: age } : {}),
      AND: [
        // "Maize & fields" = maize or silage, and anything still standing in the field.
        ...(produce.length ? [{ OR: produce }] : []),
        ...(q['harvestedOnly'] === 'true' ? [{ produceForm: 'HARVESTED' as const }] : []),
        ...(search
          ? [{
              OR: [
                { title: contains },
                { description: contains },
                { category: { OR: [{ labelBn: contains }, { labelEn: contains }] } },
                { animal: { OR: [{ species: { OR: [{ labelBn: contains }, { labelEn: contains }] } }, { breed: { OR: [{ labelBn: contains }, { labelEn: contains }] } }] } },
              ],
            }]
          : []),
      ],
    };
    const orderBy: Prisma.HaatListingOrderByWithRelationInput[] =
      q['sort'] === 'price' ? [{ priceBdt: { sort: 'asc', nulls: 'last' } }, { id: 'desc' }] : [{ createdAt: 'desc' }, { id: 'desc' }];

    const breedRows = await db.haatListing.findMany({
      where: { ...base, breedCode: { not: null } },
      distinct: ['breedCode'],
      take: 60,
      select: { breedCode: true, animal: { select: { breed: { select: { labelBn: true, labelEn: true } } } } },
    });
    const breeds = breedRows.flatMap((b) => (b.breedCode && b.animal?.breed ? [{ code: b.breedCode, ...b.animal.breed }] : []));

    if (!point) {
      const [total, rows] = await Promise.all([
        db.haatListing.count({ where }),
        db.haatListing.findMany({ where, orderBy, skip: (page - 1) * take, take, include: listingInclude }),
      ]);
      return json(res, { items: rows.map((r) => ({ ...publicListing(r), distanceKm: null })), total, page, breeds });
    }

    // Distance is worked out here from upazila centres; the newest 5000 matching ads are considered.
    const near = (await db.haatListing.findMany({ where, orderBy, take: 5000, select: { id: true, lat: true, lng: true } }))
      .map((r) => ({ id: r.id, km: r.lat == null || r.lng == null ? null : distanceKm(point, { lat: r.lat, lng: r.lng }) }))
      .filter((r) => radius === undefined || radius <= 0 || (r.km != null && r.km <= radius));
    if (q['sort'] === 'distance') near.sort((a, b) => (a.km ?? Infinity) - (b.km ?? Infinity));
    const slice = near.slice((page - 1) * take, page * take);
    const rows = new Map(
      (await db.haatListing.findMany({ where: { id: { in: slice.map((s) => s.id) } }, include: listingInclude })).map((r) => [r.id, r]),
    );
    json(res, {
      items: slice.flatMap((s) => {
        const row = rows.get(s.id);
        return row ? [{ ...publicListing(row), distanceKm: publicDistance(s.km) }] : [];
      }),
      total: near.length,
      page,
      breeds,
    });
  }));

  router.get('/listings/mine', route(async (req, res) => {
    const rows = await getPrisma().haatListing.findMany({
      where: { sellerId: userId(req) },
      include: { ...listingInclude, _count: { select: { contacts: true } }, contacts: { where: { status: 'PENDING' }, select: { id: true } } },
      orderBy: { updatedAt: 'desc' },
      take: 100,
    });
    json(res, rows.map((row) => ({ ...ownListing(row), requestCount: row._count.contacts, pendingRequestCount: row.contacts.length })));
  }));

  router.get('/listings/:id', route(async (req, res) => {
    const db = getPrisma();
    const me = userId(req);
    const row = await db.haatListing.findFirst({ where: { id: idOf(req), OR: [visible(), { sellerId: me }] }, include: listingInclude });
    if (!row) throw haatErrors.notFound();
    if (row.sellerId === me) return json(res, { ...ownListing(row), isOwner: true });
    const [seller, request, block, health] = await Promise.all([
      db.customerProfile.findUnique({ where: { userId: row.sellerId }, select: { displayName: true } }),
      db.haatContactRequest.findUnique({ where: { listingId_buyerId: { listingId: row.id, buyerId: me } }, select: { id: true, status: true } }),
      db.haatBlock.findUnique({ where: { blockerId_blockedId: { blockerId: me, blockedId: row.sellerId } } }),
      row.shareHealth && row.animalId ? healthSummary(row.animalId) : null,
    ]);
    const [lat, lng] = [numeric(req.query['lat']), numeric(req.query['lng'])];
    const km = lat !== undefined && lng !== undefined && row.lat != null && row.lng != null ? distanceKm({ lat, lng }, { lat: row.lat, lng: row.lng }) : null;
    json(res, {
      ...publicListing(row),
      distanceKm: publicDistance(km),
      isOwner: false,
      sellerName: seller?.displayName ?? null,
      myRequest: request,
      sellerBlocked: block !== null,
      health,
    });
  }));

  router.get('/listings/:id/photos/:assetId', route(async (req, res) => {
    const photo = await getPrisma().haatPhoto.findFirst({
      where: { assetId: String(req.params['assetId'] ?? ''), listing: { id: idOf(req), OR: [visible(), { sellerId: userId(req) }] } },
      select: { assetId: true },
    });
    if (!photo) throw haatErrors.notFound();
    json(res, { url: `/api/mobile/uploads/${photo.assetId}` });
  }));

  // -------------------------------------------------------------------- sell

  router.post('/listings', route(async (req, res) => {
    const db = getPrisma();
    const me = userId(req);
    const body = (req.body ?? {}) as Record<string, unknown>;
    await assertMaySell(me);
    await guardText(req, { title: body['title'], description: body['description'], transport: body['transport'] });
    const settings = await loadHaatConfig();
    const open = await db.haatListing.count({ where: { sellerId: me, status: { in: ['PENDING', 'ACTIVE', 'SUSPENDED'] } } });
    if (!withinLimit(open, settings.maxActiveListings)) throw haatErrors.listingLimit();
    const fields = await readListingForm(body, me, null);
    const photoIds = await readPhotoIds(body['photoAssetIds'], me, settings.maxPhotos);
    const row = await db.haatListing.create({
      data: { ...fields, sellerId: me, status: 'DRAFT', photos: { create: photoIds.map((assetId, sortOrder) => ({ assetId, sortOrder })) } },
      include: listingInclude,
    });
    json(res, ownListing(row), 201);
  }));

  router.put('/listings/:id', route(async (req, res) => {
    const db = getPrisma();
    const me = userId(req);
    const body = (req.body ?? {}) as Record<string, unknown>;
    await assertMaySell(me);
    const existing = await ownListingRow(req);
    if (!existing) throw haatErrors.notFound();
    if (!['DRAFT', 'PENDING', 'REJECTED', 'ACTIVE'].includes(existing.status)) throw haatErrors.notAllowed();
    await guardText(req, { title: body['title'], description: body['description'], transport: body['transport'] });
    const fields = await readListingForm(body, me, existing.id);
    const before = existing.photos.map((p) => p.assetId);
    const photoIds = body['photoAssetIds'] === undefined ? before : await readPhotoIds(body['photoAssetIds'], me, (await loadHaatConfig()).maxPhotos);
    const changed = changedFields(existing, fields);
    if (photoIds.join() !== before.join()) changed.push('photos');
    const status = existing.status === 'ACTIVE' && needsNewApproval(changed) ? 'DRAFT' : existing.status;
    const row = await db.haatListing.update({
      where: { id: existing.id },
      data: { ...fields, status, photos: { deleteMany: {}, create: photoIds.map((assetId, sortOrder) => ({ assetId, sortOrder })) } },
      include: listingInclude,
    });
    json(res, ownListing(row));
  }));

  router.post('/listings/:id/submit', route(async (req, res) => {
    const me = userId(req);
    await assertMaySell(me);
    const row = await ownListingRow(req);
    if (!row) throw haatErrors.notFound();
    if (row.status !== 'PENDING' && !canTransition(row.status, 'PENDING')) throw haatErrors.notAllowed();
    const snapshot = row.category.type === 'ANIMAL' ? (await sellableAnimal(row.animalId ?? '', me, row.category.code)).snapshot : {};
    const { expiryDays } = await loadHaatConfig();
    const asked = Number((req.body as { durationDays?: unknown } | undefined)?.durationDays);
    const days = Number.isInteger(asked) && asked > 0 ? Math.min(asked, expiryDays) : expiryDays;
    const updated = await getPrisma().haatListing.update({
      where: { id: row.id },
      data: { ...snapshot, status: 'PENDING', rejectReason: null, expiresAt: new Date(Date.now() + days * DAY_MS) },
      include: listingInclude,
    });
    json(res, ownListing(updated));
  }));

  const sellerMove = (to: ListingStatus) =>
    route(async (req, res) => {
      const row = await ownListingRow(req);
      if (!row) throw haatErrors.notFound();
      if (!canTransition(row.status, to)) throw haatErrors.notAllowed();
      json(res, ownListing(await getPrisma().haatListing.update({ where: { id: row.id }, data: { status: to }, include: listingInclude })));
    });
  router.post('/listings/:id/close', sellerMove('CLOSED'));
  router.post('/listings/:id/sold', sellerMove('SOLD'));

  router.get('/price-help', route(async (req, res) => {
    const db = getPrisma();
    const listingId = str(req.query['listingId'], 80);
    const animalId = str(req.query['animalId'], 80);
    if (listingId) {
      const row = await db.haatListing.findFirst({ where: { id: listingId, OR: [visible(), { sellerId: userId(req) }] }, include: listingInclude });
      if (!row?.speciesCode || row.weightKg == null) return json(res, null);
      return json(res, await priceHelp({ species: row.speciesCode, breed: row.breedCode, sex: row.animal?.sex ?? null, ageDays: row.ageDays, weightKg: Number(row.weightKg) }));
    }
    if (animalId) {
      const owned = await db.animal.findFirst({ where: { id: animalId, ownerId: await customerProfileId(userId(req)), deletedAt: null }, include: { species: true } });
      if (!owned) throw haatErrors.animalRequired();
      const { animal, snapshot } = await sellableAnimal(owned.id, userId(req), '');
      return json(res, await priceHelp({ species: snapshot.speciesCode, breed: snapshot.breedCode, sex: animal.sex, ageDays: snapshot.ageDays, weightKg: snapshot.weightKg }));
    }
    const species = str(req.query['species'], 80);
    const weightKg = numeric(req.query['weightKg']);
    if (!species || !weightKg || weightKg <= 0) throw haatErrors.weightRequired();
    json(res, await priceHelp({ species, breed: str(req.query['breed'], 80) ?? null, sex: null, ageDays: null, weightKg }));
  }));

  // ---------------------------------------------------------------- requests

  router.post('/listings/:id/contact', route(async (req, res) => {
    const db = getPrisma();
    const buyerId = userId(req);
    const listing = await db.haatListing.findFirst({ where: { id: idOf(req), ...visible() } });
    if (!listing) throw haatErrors.notFound();
    if (listing.sellerId === buyerId) throw haatErrors.ownListing();
    if (await blockBetween(buyerId, listing.sellerId)) throw haatErrors.blocked();
    const key = { listingId_buyerId: { listingId: listing.id, buyerId } };
    const existing = await db.haatContactRequest.findUnique({ where: key });
    if (existing) return json(res, existing);
    const message = str((req.body as { message?: unknown } | undefined)?.message, 500);
    if (message) await guardText(req, { message });
    const { maxDailyRequests } = await loadHaatConfig();
    const today = await db.haatContactRequest.count({ where: { buyerId, createdAt: { gte: new Date(Date.now() - DAY_MS) } } });
    if (!withinLimit(today, maxDailyRequests)) throw haatErrors.requestLimit();
    const request = await db.haatContactRequest.create({
      data: { listingId: listing.id, buyerId, ...(message ? { messages: { create: { senderId: buyerId, body: message } } } : {}) },
    });
    await notifyUser({ userId: listing.sellerId, title: 'হাটে নতুন অনুরোধ', body: `"${listing.title}" দেখে একজন ক্রেতা যোগাযোগ করতে চান।`, event: 'HAAT_CONTACT_REQUEST' });
    json(res, request, 201);
  }));

  router.get('/contacts', route(async (req, res) => {
    const db = getPrisma();
    const me = userId(req);
    const settings = await loadHaatConfig();
    const listingId = str(req.query['listingId'], 80);
    const person = { select: { phone: true, customerProfile: { select: { displayName: true, latitude: true, longitude: true } } } } as const;
    const rows = await db.haatContactRequest.findMany({
      where: { OR: [{ buyerId: me }, { listing: { sellerId: me } }], ...(listingId ? { listingId } : {}) },
      include: {
        listing: { select: { id: true, title: true, status: true, sellerId: true, lat: true, lng: true, seller: person } },
        buyer: person,
        messages: { orderBy: { createdAt: 'desc' }, take: 1, select: { body: true, senderId: true, createdAt: true } },
      },
      orderBy: { updatedAt: 'desc' },
      take: 100,
    });
    const blocked = new Set((await db.haatBlock.findMany({ where: { blockerId: me } })).map((b) => b.blockedId));
    json(res, rows.map((row) => {
      const { seller, sellerId, lat, lng, ...listing } = row.listing;
      const iSell = sellerId === me;
      const other = iSell ? row.buyer : seller;
      const at = row.buyer.customerProfile;
      const km = iSell && lat != null && lng != null && at?.latitude != null && at.longitude != null
        ? distanceKm({ lat, lng }, { lat: at.latitude, lng: at.longitude })
        : null;
      const showPhone = canRevealSellerPhone({
        requestStatus: row.status,
        revealPhone: row.revealPhone,
        callerId: me,
        buyerId: row.buyerId,
        sellerId,
        phoneRevealEnabled: settings.phoneRevealEnabled,
      });
      const otherId = iSell ? row.buyerId : sellerId;
      return {
        id: row.id,
        status: row.status,
        role: iSell ? 'SELLER' : 'BUYER',
        revealPhone: row.revealPhone,
        canReveal: iSell && settings.phoneRevealEnabled,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
        listing: { ...listing, sellerId },
        otherUserId: otherId,
        otherName: other.customerProfile?.displayName ?? null,
        otherBlocked: blocked.has(otherId),
        distanceKm: publicDistance(km),
        lastMessage: row.messages[0] ?? null,
        ...(showPhone ? { phone: seller.phone } : {}),
      };
    }));
  }));

  const asSeller = async (req: Request) => {
    const row = await getPrisma().haatContactRequest.findFirst({ where: { id: idOf(req), listing: { sellerId: userId(req) } }, include: { listing: { select: { title: true } } } });
    if (!row) throw haatErrors.requestNotFound();
    return row;
  };

  router.post('/contacts/:id/accept', route(async (req, res) => {
    const row = await asSeller(req);
    if (await blockBetween(userId(req), row.buyerId)) throw haatErrors.blocked();
    if (row.status !== 'PENDING') throw haatErrors.notAllowed();
    json(res, await getPrisma().haatContactRequest.update({ where: { id: row.id }, data: { status: 'ACCEPTED' } }));
    await notifyUser({ userId: row.buyerId, title: 'অনুরোধ গ্রহণ করা হয়েছে', body: `"${row.listing.title}"-এর বিক্রেতা আপনার অনুরোধ গ্রহণ করেছেন। এখন বার্তা পাঠাতে পারেন।`, event: 'HAAT_CONTACT_ACCEPTED' });
  }));

  router.post('/contacts/:id/decline', route(async (req, res) => {
    const row = await asSeller(req);
    if (row.status !== 'PENDING') throw haatErrors.notAllowed();
    json(res, await getPrisma().haatContactRequest.update({ where: { id: row.id }, data: { status: 'DECLINED' } }));
    await notifyUser({ userId: row.buyerId, title: 'অনুরোধ গ্রহণ হয়নি', body: `"${row.listing.title}"-এর বিক্রেতা এবার যোগাযোগ করতে পারছেন না।`, event: 'HAAT_CONTACT_DECLINED' });
  }));

  router.post('/contacts/:id/reveal', route(async (req, res) => {
    if (!(await loadHaatConfig()).phoneRevealEnabled) throw haatErrors.revealDisabled();
    const row = await asSeller(req);
    if (row.status !== 'ACCEPTED') throw haatErrors.notAccepted();
    if (await blockBetween(userId(req), row.buyerId)) throw haatErrors.blocked();
    await getPrisma().haatContactRequest.update({ where: { id: row.id }, data: { revealPhone: true } });
    json(res, { revealed: true });
    if (!row.revealPhone) {
      await notifyUser({ userId: row.buyerId, title: 'বিক্রেতা নম্বর দিয়েছেন', body: `"${row.listing.title}"-এর বিক্রেতার নম্বর এখন হাটের অনুরোধ পাতায় দেখতে পাবেন।`, event: 'HAAT_PHONE_REVEALED' });
    }
  }));

  const conversation = async (req: Request) => {
    const me = userId(req);
    const row = await getPrisma().haatContactRequest.findFirst({
      where: { id: idOf(req), OR: [{ buyerId: me }, { listing: { sellerId: me } }] },
      include: { listing: { select: { sellerId: true, title: true } } },
    });
    if (!row) throw haatErrors.requestNotFound();
    return { row, otherId: row.buyerId === me ? row.listing.sellerId : row.buyerId };
  };

  router.get('/contacts/:id/messages', route(async (req, res) => {
    const { row, otherId } = await conversation(req);
    const [messages, block] = await Promise.all([
      getPrisma().haatMessage.findMany({ where: { requestId: row.id }, orderBy: { createdAt: 'desc' }, take: 200 }),
      blockBetween(userId(req), otherId),
    ]);
    json(res, { items: messages.reverse(), status: row.status, canSend: row.status === 'ACCEPTED' && !block });
  }));

  router.post('/contacts/:id/messages', route(async (req, res) => {
    const { row, otherId } = await conversation(req);
    if (row.status !== 'ACCEPTED') throw haatErrors.notAccepted();
    if (await blockBetween(userId(req), otherId)) throw haatErrors.blocked();
    const body = str((req.body as { body?: unknown } | undefined)?.body, 2000);
    if (!body) throw haatErrors.messageRequired();
    await guardText(req, { body });
    const db = getPrisma();
    const [message] = await db.$transaction([
      db.haatMessage.create({ data: { requestId: row.id, senderId: userId(req), body } }),
      db.haatContactRequest.update({ where: { id: row.id }, data: { updatedAt: new Date() } }),
    ]);
    json(res, message, 201);
    await notifyUser({ userId: otherId, title: 'হাটের নতুন বার্তা', body: `"${row.listing.title}" নিয়ে নতুন বার্তা এসেছে।`, event: 'HAAT_MESSAGE' });
  }));

  // ------------------------------------------------------------------ safety

  router.get('/blocks', route(async (req, res) => {
    const rows = await getPrisma().haatBlock.findMany({
      where: { blockerId: userId(req) },
      include: { blocked: { select: { customerProfile: { select: { displayName: true } } } } },
      orderBy: { createdAt: 'desc' },
    });
    json(res, rows.map((b) => ({ blockedId: b.blockedId, name: b.blocked.customerProfile?.displayName ?? null, createdAt: b.createdAt })));
  }));

  router.post('/blocks', route(async (req, res) => {
    const blockerId = userId(req);
    const blockedId = str((req.body as { blockedId?: unknown } | undefined)?.blockedId, 80);
    if (!blockedId || blockedId === blockerId || !(await getPrisma().user.findUnique({ where: { id: blockedId }, select: { id: true } }))) throw haatErrors.invalidUser();
    await getPrisma().haatBlock.upsert({ where: { blockerId_blockedId: { blockerId, blockedId } }, update: {}, create: { blockerId, blockedId } });
    json(res, { blocked: true }, 201);
  }));

  router.delete('/blocks/:id', route(async (req, res) => {
    await getPrisma().haatBlock.deleteMany({ where: { blockerId: userId(req), blockedId: idOf(req) } });
    json(res, { blocked: false });
  }));

  router.post('/listings/:id/report', route(async (req, res) => {
    const db = getPrisma();
    const reason = str((req.body as { reason?: unknown } | undefined)?.reason, 500);
    if (!reason) throw haatErrors.reasonRequired();
    const listing = await db.haatListing.findFirst({ where: { id: idOf(req), status: { not: 'DRAFT' } }, select: { id: true, sellerId: true } });
    if (!listing || listing.sellerId === userId(req)) throw haatErrors.notFound();
    const key = { listingId_reporterId: { listingId: listing.id, reporterId: userId(req) } };
    await db.haatReport.upsert({ where: key, update: { reason, status: 'OPEN' }, create: { listingId: listing.id, reporterId: userId(req), reason } });
    json(res, { reported: true });
  }));
}
