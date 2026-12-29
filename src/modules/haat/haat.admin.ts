import type { HaatListingStatus, Prisma } from '../../generated/prisma/index.js';
import { getPrisma } from '../../shared/database/prisma.js';
import { notifyUser } from '../service-flow/notify.service.js';

import { HAAT_CONFIG_KEY, HAAT_CONFIG_LIMITS, HAAT_SELLER_BANS_KEY, loadBannedSellers, loadHaatConfig, parseHaatConfig } from './haat.config.js';
import { HaatError, haatErrors } from './haat.errors.js';
import { listingInclude, ownListing, sellableAnimal } from './haat.listing.js';
import { canTransition, type ListingStatus } from './haat.rules.js';

export type HaatAdminActor = { id: string; role: string };
type Body = Record<string, unknown>;

const STATUSES: ListingStatus[] = ['DRAFT', 'PENDING', 'ACTIVE', 'SOLD', 'CLOSED', 'EXPIRED', 'REJECTED', 'SUSPENDED'];
const ACTIONS = { APPROVE: 'ACTIVE', REJECT: 'REJECTED', SUSPEND: 'SUSPENDED', CLOSE: 'CLOSED' } as const;
type Action = keyof typeof ACTIONS;

const str = (value: unknown, max: number): string => (typeof value === 'string' ? value.trim().slice(0, max) : '');
const bad = (code: string, messageBn: string) => new HaatError(code, messageBn, 422);
const sellerSelect = { select: { id: true, customerProfile: { select: { displayName: true } } } } as const;

async function audit(tx: Prisma.TransactionClient, actor: HaatAdminActor, action: string, targetType: string, targetId: string, before: unknown, after: unknown, reason?: string): Promise<void> {
  await tx.adminAuditEvent.create({
    data: {
      actorUserId: actor.id,
      actorRole: actor.role.slice(0, 24),
      action,
      targetType,
      targetId,
      reason: reason || null,
      beforeJson: JSON.parse(JSON.stringify(before ?? {})) as Prisma.InputJsonValue,
      afterJson: JSON.parse(JSON.stringify(after ?? {})) as Prisma.InputJsonValue,
    },
  });
}

/** Buttons the admin page may show: exactly what `moderate` will accept. */
export const allowedActions = (status: ListingStatus): Action[] => {
  const actions: Action[] = [];
  if (status === 'PENDING') actions.push('APPROVE', 'REJECT');
  if (status === 'SUSPENDED') actions.push('APPROVE');
  if (status === 'ACTIVE') actions.push('SUSPEND');
  if (status === 'ACTIVE' || status === 'SUSPENDED' || status === 'PENDING') actions.push('CLOSE');
  return actions;
};

export async function readHaatAdmin(q: URLSearchParams): Promise<unknown> {
  const db = getPrisma();
  switch (q.get('resource')) {
    case 'categories':
      return db.haatCategory.findMany({ orderBy: { sortOrder: 'asc' }, include: { _count: { select: { listings: { where: { status: 'ACTIVE' } } } } } });
    case 'prices': {
      const [rows, species] = await Promise.all([
        db.haatPriceReference.findMany({ orderBy: [{ species: 'asc' }, { effectiveDate: 'desc' }], take: 500 }),
        db.animalSpecies.findMany({
          where: { code: { in: ['COW', 'BUFFALO', 'GOAT', 'SHEEP'] } },
          select: { code: true, labelBn: true, labelEn: true, breeds: { select: { code: true, labelBn: true, labelEn: true }, orderBy: { sortOrder: 'asc' } } },
          orderBy: { sortOrder: 'asc' },
        }),
      ]);
      return { rows: rows.map((r) => ({ ...r, minBdt: Number(r.minBdt), maxBdt: Number(r.maxBdt), effectiveDate: r.effectiveDate.toISOString().slice(0, 10) })), species };
    }
    case 'reports': {
      const status = q.get('status');
      const rows = await db.haatReport.findMany({
        where: status === 'OPEN' ? { status: 'OPEN' } : {},
        include: {
          listing: { select: { id: true, title: true, status: true, sellerId: true, seller: sellerSelect } },
          reporter: sellerSelect,
        },
        orderBy: [{ createdAt: 'desc' }],
        take: 200,
      });
      const banned = await loadBannedSellers();
      return Promise.all(rows.map(async ({ listing, reporter, ...r }) => ({
        ...r,
        reporterName: reporter.customerProfile?.displayName ?? null,
        listing: { id: listing.id, title: listing.title, status: listing.status, sellerId: listing.sellerId, sellerName: listing.seller.customerProfile?.displayName ?? null, sellerBanned: banned.includes(listing.sellerId) },
        // Only the talk between the reporter and this seller about this listing; no other conversation is opened.
        messages: await db.haatMessage.findMany({
          where: { request: { listingId: listing.id, buyerId: r.reporterId } },
          orderBy: { createdAt: 'asc' },
          take: 100,
          select: { id: true, body: true, createdAt: true, senderId: true },
        }),
      })));
    }
    case 'settings':
      return { ...(await loadHaatConfig()), limits: HAAT_CONFIG_LIMITS };
    case 'listing': {
      const row = await db.haatListing.findUnique({ where: { id: q.get('id') ?? '' }, include: { ...listingInclude, seller: sellerSelect, _count: { select: { contacts: true, reports: true } } } });
      if (!row) throw haatErrors.notFound();
      const [history, banned] = await Promise.all([
        db.adminAuditEvent.findMany({ where: { targetType: 'HAAT_LISTING', targetId: row.id }, orderBy: { createdAt: 'desc' }, take: 50, select: { id: true, action: true, reason: true, actorRole: true, createdAt: true } }),
        loadBannedSellers(),
      ]);
      return {
        ...ownListing(row),
        sellerName: row.seller.customerProfile?.displayName ?? null,
        sellerBanned: banned.includes(row.sellerId),
        requestCount: row._count.contacts,
        reportCount: row._count.reports,
        actions: allowedActions(row.status),
        history,
      };
    }
    case null: {
      const status = STATUSES.find((s) => s === q.get('status'));
      const search = str(q.get('search'), 120);
      const categoryId = str(q.get('categoryId'), 80);
      const pageSize = Math.min(Math.max(Number(q.get('pageSize')) || 30, 1), 100);
      const page = Math.max(Math.trunc(Number(q.get('page')) || 1), 1);
      const contains = { contains: search, mode: 'insensitive' as const };
      const where: Prisma.HaatListingWhereInput = {
        // A draft is still the seller's own; it is not up for review.
        ...(status ? { status } : { status: { not: 'DRAFT' } }),
        ...(categoryId ? { categoryId } : {}),
        ...(search ? { OR: [{ id: search }, { title: contains }, { seller: { customerProfile: { displayName: contains } } }] } : {}),
      };
      const [grouped, reports, total, rows] = await Promise.all([
        db.haatListing.groupBy({ by: ['status'], _count: { _all: true } }),
        db.haatReport.count({ where: { status: 'OPEN' } }),
        db.haatListing.count({ where }),
        db.haatListing.findMany({ where, orderBy: { updatedAt: status === 'PENDING' ? 'asc' : 'desc' }, skip: (page - 1) * pageSize, take: pageSize, include: { ...listingInclude, seller: sellerSelect } }),
      ]);
      const n = (s: HaatListingStatus) => grouped.find((g) => g.status === s)?._count._all ?? 0;
      return {
        counts: { pending: n('PENDING'), active: n('ACTIVE'), sold: n('SOLD'), suspended: n('SUSPENDED'), reports },
        total,
        page,
        pageSize,
        listings: rows.map((row) => ({ ...ownListing(row), sellerName: row.seller.customerProfile?.displayName ?? null })),
      };
    }
    default:
      throw bad('VALIDATION_ERROR', 'অনুরোধটি সঠিক নয়।');
  }
}

async function moderate(body: Body, actor: HaatAdminActor): Promise<unknown> {
  const db = getPrisma();
  const action = Object.keys(ACTIONS).find((a) => a === body['action']) as Action | undefined;
  if (!action) throw bad('VALIDATION_ERROR', 'কাজটি সঠিক নয়।');
  const reason = str(body['reason'], 500);
  if ((action === 'REJECT' || action === 'SUSPEND') && !reason) throw haatErrors.reasonRequired();
  const row = await db.haatListing.findUnique({ where: { id: str(body['id'], 80) }, include: { category: { select: { type: true, code: true } } } });
  if (!row) throw haatErrors.notFound();
  const to = ACTIONS[action];
  if (!allowedActions(row.status).includes(action) || !canTransition(row.status, to)) throw haatErrors.notAllowed();

  let extra: Prisma.HaatListingUpdateManyMutationInput = {};
  if (action === 'APPROVE') {
    if ((await loadBannedSellers()).includes(row.sellerId)) throw bad('HAAT_SELLER_BANNED', 'এই বিক্রেতার হাট বন্ধ আছে। আগে সেটি চালু করুন।');
    // The animal may have been sold, or its weight gone old, while the ad waited.
    if (row.category.type === 'ANIMAL') extra = (await sellableAnimal(row.animalId ?? '', row.sellerId, row.category.code)).snapshot;
    // Days spent waiting for approval are not taken from the seller's chosen duration.
    if (row.status === 'PENDING') {
      const { expiryDays } = await loadHaatConfig();
      const asked = row.expiresAt ? row.expiresAt.getTime() - row.updatedAt.getTime() : 0;
      extra = { ...extra, expiresAt: new Date(Date.now() + (asked > 0 ? asked : expiryDays * 86_400_000)) };
    } else if (!row.expiresAt || row.expiresAt <= new Date()) throw haatErrors.notAllowed();
  }

  await db.$transaction(async (tx) => {
    // Conditional on the status just read, so two admins cannot both decide.
    const { count } = await tx.haatListing.updateMany({ where: { id: row.id, status: row.status }, data: { ...extra, status: to, rejectReason: action === 'APPROVE' ? null : reason || null } });
    if (!count) throw haatErrors.notAllowed();
    await audit(tx, actor, `HAAT_${action}`, 'HAAT_LISTING', row.id, { status: row.status }, { status: to }, reason);
  });
  const note = {
    APPROVE: ['বিজ্ঞাপন চালু হয়েছে', `"${row.title}" এখন হাটে দেখা যাচ্ছে।`],
    REJECT: ['বিজ্ঞাপন ফেরত এসেছে', `"${row.title}": ${reason} ঠিক করে আবার পাঠান।`],
    SUSPEND: ['বিজ্ঞাপন স্থগিত হয়েছে', `"${row.title}": ${reason}`],
    CLOSE: ['বিজ্ঞাপন বন্ধ হয়েছে', `"${row.title}" বন্ধ করা হয়েছে।${reason ? ` ${reason}` : ''}`],
  }[action];
  await notifyUser({ userId: row.sellerId, title: note[0]!, body: note[1]!, event: `HAAT_LISTING_${action}` });
  return { id: row.id, status: to };
}

async function saveCategory(body: Body, actor: HaatAdminActor): Promise<unknown> {
  const db = getPrisma();
  const before = await db.haatCategory.findUnique({ where: { id: str(body['id'], 80) } });
  if (!before) throw bad('VALIDATION_ERROR', 'বিভাগটি পাওয়া যায়নি।');
  const labelBn = body['labelBn'] === undefined ? before.labelBn : str(body['labelBn'], 60);
  const labelEn = body['labelEn'] === undefined ? before.labelEn : str(body['labelEn'], 60);
  if (!labelBn || !labelEn) throw bad('VALIDATION_ERROR', 'বাংলা ও ইংরেজি দুটি নামই দিন।');
  const sortOrder = Number.isInteger(body['sortOrder']) ? (body['sortOrder'] as number) : before.sortOrder;
  const enabled = typeof body['enabled'] === 'boolean' ? body['enabled'] : before.enabled;
  return db.$transaction(async (tx) => {
    const after = await tx.haatCategory.update({ where: { id: before.id }, data: { labelBn, labelEn, sortOrder, enabled } });
    await audit(tx, actor, 'HAAT_CATEGORY_SAVE', 'HAAT_CATEGORY', before.id, before, after);
    return after;
  });
}

async function savePrice(body: Body, actor: HaatAdminActor): Promise<unknown> {
  const db = getPrisma();
  const id = str(body['id'], 80);
  const number = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const minBdt = number(body['minBdt']);
  const maxBdt = number(body['maxBdt']);
  const basis = str(body['basis'], 20);
  const species = str(body['species'], 40);
  const breed = str(body['breed'], 80) || null;
  const sex = str(body['sex'], 10) || null;
  const minAgeDays = number(body['minAgeDays']);
  const maxAgeDays = number(body['maxAgeDays']);
  const effective = new Date(str(body['effectiveDate'], 10));
  const source = str(body['source'], 300);
  if (!['PER_KG_LIVE', 'PER_HEAD'].includes(basis)) throw bad('VALIDATION_ERROR', 'দরের ভিত্তি বেছে নিন।');
  if (!minBdt || !maxBdt || minBdt <= 0 || maxBdt < minBdt) throw bad('VALIDATION_ERROR', 'সর্বনিম্ন ও সর্বোচ্চ দর ঠিকভাবে দিন।');
  if (sex && !['MALE', 'FEMALE'].includes(sex)) throw bad('VALIDATION_ERROR', 'লিঙ্গ সঠিক নয়।');
  if ((minAgeDays ?? 0) < 0 || (minAgeDays != null && maxAgeDays != null && maxAgeDays < minAgeDays)) throw bad('VALIDATION_ERROR', 'বয়সের পরিসর সঠিক নয়।');
  if (Number.isNaN(effective.getTime())) throw bad('VALIDATION_ERROR', 'কার্যকর তারিখ দিন।');
  if (!source) throw bad('VALIDATION_ERROR', 'দরের উৎস লিখুন, যেমন কোন হাটের দর।');
  const known = await db.animalSpecies.findUnique({ where: { code: species }, include: { breeds: { select: { code: true } } } });
  if (!known) throw bad('VALIDATION_ERROR', 'প্রজাতি বেছে নিন।');
  if (breed && !known.breeds.some((b) => b.code === breed)) throw bad('VALIDATION_ERROR', 'জাতটি এই প্রজাতির নয়।');
  const data = { species, breed, sex, basis, minBdt, maxBdt, source, effectiveDate: effective, minAgeDays: minAgeDays == null ? null : Math.round(minAgeDays), maxAgeDays: maxAgeDays == null ? null : Math.round(maxAgeDays) };
  return db.$transaction(async (tx) => {
    const before = id ? await tx.haatPriceReference.findUnique({ where: { id } }) : null;
    if (id && !before) throw bad('VALIDATION_ERROR', 'দরটি পাওয়া যায়নি।');
    const after = before ? await tx.haatPriceReference.update({ where: { id }, data }) : await tx.haatPriceReference.create({ data });
    await audit(tx, actor, 'HAAT_PRICE_SAVE', 'HAAT_PRICE', after.id, before, after);
    return after;
  });
}

async function deletePrice(body: Body, actor: HaatAdminActor): Promise<unknown> {
  return getPrisma().$transaction(async (tx) => {
    const before = await tx.haatPriceReference.findUnique({ where: { id: str(body['id'], 80) } });
    if (!before) throw bad('VALIDATION_ERROR', 'দরটি পাওয়া যায়নি।');
    await tx.haatPriceReference.delete({ where: { id: before.id } });
    await audit(tx, actor, 'HAAT_PRICE_DELETE', 'HAAT_PRICE', before.id, before, null);
    return { deleted: true };
  });
}

async function settleReport(body: Body, actor: HaatAdminActor): Promise<unknown> {
  const status = body['status'] === 'DISMISSED' ? 'DISMISSED' : body['status'] === 'ACTIONED' ? 'ACTIONED' : null;
  if (!status) throw bad('VALIDATION_ERROR', 'সিদ্ধান্ত সঠিক নয়।');
  return getPrisma().$transaction(async (tx) => {
    const before = await tx.haatReport.findUnique({ where: { id: str(body['id'], 80) } });
    if (!before) throw bad('VALIDATION_ERROR', 'রিপোর্টটি পাওয়া যায়নি।');
    const after = await tx.haatReport.update({ where: { id: before.id }, data: { status } });
    await audit(tx, actor, `HAAT_REPORT_${status}`, 'HAAT_REPORT', before.id, { status: before.status }, { status });
    return after;
  });
}

async function saveSettings(body: Body, actor: HaatAdminActor): Promise<unknown> {
  const value = (body['value'] ?? {}) as Body;
  for (const [key, [min, max]] of Object.entries(HAAT_CONFIG_LIMITS)) {
    const n = value[key];
    if (typeof n !== 'number' || !Number.isInteger(n) || n < min || n > max) throw bad('VALIDATION_ERROR', `মান ${min} থেকে ${max}-এর মধ্যে পূর্ণ সংখ্যা হতে হবে।`);
  }
  const after = parseHaatConfig(value);
  const before = await loadHaatConfig();
  await getPrisma().$transaction(async (tx) => {
    await tx.setting.upsert({ where: { key: HAAT_CONFIG_KEY }, update: { valueJson: after }, create: { key: HAAT_CONFIG_KEY, valueJson: after } });
    await audit(tx, actor, 'HAAT_SETTINGS_SAVE', 'HAAT_SETTINGS', HAAT_CONFIG_KEY, before, after);
  });
  return after;
}

/** Stops or restores one person's selling. Stopping also suspends their live ads and returns the waiting ones. */
async function setSellerBan(body: Body, actor: HaatAdminActor): Promise<unknown> {
  const db = getPrisma();
  const id = str(body['id'], 80);
  const banned = body['banned'] === true;
  const reason = str(body['reason'], 500);
  if (banned && !reason) throw haatErrors.reasonRequired();
  if (!(await db.user.findUnique({ where: { id }, select: { id: true } }))) throw haatErrors.invalidUser();
  const current = await loadBannedSellers();
  const userIds = banned ? [...new Set([...current, id])] : current.filter((x) => x !== id);
  await db.$transaction(async (tx) => {
    await tx.setting.upsert({ where: { key: HAAT_SELLER_BANS_KEY }, update: { valueJson: { userIds } }, create: { key: HAAT_SELLER_BANS_KEY, valueJson: { userIds } } });
    if (banned) {
      await tx.haatListing.updateMany({ where: { sellerId: id, status: 'ACTIVE' }, data: { status: 'SUSPENDED', rejectReason: reason } });
      await tx.haatListing.updateMany({ where: { sellerId: id, status: 'PENDING' }, data: { status: 'REJECTED', rejectReason: reason } });
    }
    await audit(tx, actor, banned ? 'HAAT_SELLER_BAN' : 'HAAT_SELLER_UNBAN', 'HAAT_SELLER', id, { banned: current.includes(id) }, { banned }, reason);
  });
  await notifyUser({
    userId: id,
    title: banned ? 'হাটে আপনার বিক্রি বন্ধ রাখা হয়েছে' : 'হাটে আবার বিক্রি করতে পারবেন',
    body: banned ? reason : 'আপনার হাট আবার চালু করা হয়েছে।',
    event: banned ? 'HAAT_SELLER_BANNED' : 'HAAT_SELLER_UNBANNED',
  });
  return { id, banned };
}

export async function writeHaatAdmin(body: Body, actor: HaatAdminActor): Promise<unknown> {
  switch (body['resource']) {
    case 'category':
      return saveCategory(body, actor);
    case 'price':
      return savePrice(body, actor);
    case 'price-delete':
      return deletePrice(body, actor);
    case 'report':
      return settleReport(body, actor);
    case 'settings':
      return saveSettings(body, actor);
    case 'seller':
      return setSellerBan(body, actor);
    case undefined:
    case 'listing':
      return moderate(body, actor);
    default:
      throw bad('VALIDATION_ERROR', 'অনুরোধটি সঠিক নয়।');
  }
}
