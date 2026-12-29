/**
 * The whole Haat path over real HTTP and a real PostgreSQL: sell → approve → browse → request → accept → chat → number.
 * Runs only when HAAT_TEST_DATABASE_URL names a disposable, migrated database:
 *   HAAT_TEST_DATABASE_URL=postgresql://user:pass@127.0.0.1:55465/haat_local_e2e npx vitest run src/modules/haat
 */
import type { AddressInfo } from 'node:net';

import express, { type NextFunction, type Request, type Response } from 'express';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import type { PrismaClient } from '../../generated/prisma/index.js';
import type { AppConfig } from '../../shared/config/config.schema.js';

vi.mock('../auth/mobile-express.middleware.js', () => ({
  authenticateMobileCustomer: (req: Request, _res: Response, next: NextFunction) => {
    req.user = { id: String(req.headers['x-user']), role: 'CUSTOMER' } as NonNullable<Request['user']>;
    next();
  },
}));

const url = process.env['HAAT_TEST_DATABASE_URL'] ?? '';
const safe = url !== '' && ['127.0.0.1', 'localhost'].includes(new URL(url).hostname);
const run = `t${Date.now().toString(36)}`;
type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any

describe.skipIf(!safe)('haat end to end', () => {
  let db: PrismaClient;
  let base = '';
  let close: () => void;
  let admin: Any;
  let worker: Any;
  let cow = '', bull = '', goat = '', sick = '', oldWeight = '', upazila = '', photo = '', foreignPhoto = '';
  const cat: Record<string, string> = {};
  const seller = `${run}-seller`, buyer = `${run}-buyer`, other = `${run}-other`;
  const actor = { id: `${run}-admin`, role: 'ADMIN' };

  const call = async (user: string, method: string, path: string, body?: unknown): Promise<{ status: number; data: Any; code: string | undefined }> => {
    const res = await fetch(base + path, { method, headers: { 'x-user': user, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const out = (await res.json()) as Any;
    return { status: res.status, data: out.data, code: out.error?.code };
  };
  const cowForm = (extra: object = {}) => ({ categoryId: cat['CATTLE'], title: 'শাহিওয়াল ক্রস গাভী', description: 'সুস্থ, খড় ও দানাদার খায়', priceBdt: 135000, negotiable: true, areaId: upazila, animalId: cow, photoAssetIds: [photo], shareHealth: true, ...extra });
  const maizeForm = () => ({ categoryId: cat['PRODUCE'], title: 'ভুট্টা ক্ষেত', priceBdt: 18000, areaId: upazila, produceKind: 'MAIZE', produceForm: 'STANDING', quantity: 80, unit: 'MAUND', landDecimal: 33, harvestDate: '2027-01-12', harvestBy: 'BUYER', photoAssetIds: [] });
  const publish = async (form: object): Promise<string> => {
    const made = await call(seller, 'POST', '/listings', form);
    expect(made.status, made.code).toBe(201);
    expect((await call(seller, 'POST', `/listings/${made.data.id}/submit`, { durationDays: 7 })).data.status).toBe('PENDING');
    await admin.writeHaatAdmin({ id: made.data.id, action: 'APPROVE' }, actor);
    return made.data.id;
  };

  beforeAll(async () => {
    const { createPrismaClient } = await import('../../shared/database/prisma.js');
    db = createPrismaClient({ config: { nodeEnv: 'test', database: { url, poolMin: 1, poolMax: 5 } } as unknown as AppConfig });
    admin = await import('./haat.admin.js');
    worker = await import('./haat.expiry.worker.js');
    const { configureHaatRoutes } = await import('./haat.routes.js');

    for (const [code, type, sortOrder] of [['CATTLE', 'ANIMAL', 1], ['GOAT', 'ANIMAL', 2], ['PRODUCE', 'PRODUCE', 3], ['POULTRY', 'POULTRY_LOT', 4]] as const) {
      cat[code] = (await db.haatCategory.upsert({ where: { code }, update: { enabled: true }, create: { code, type, sortOrder, enabled: true, labelBn: code, labelEn: code } })).id;
    }
    await db.setting.deleteMany({ where: { key: { in: ['haat.config', 'haat.sellerBans'] } } });
    let n = 0;
    for (const id of [seller, buyer, other]) {
      await db.user.create({ data: { id, role: 'CUSTOMER', passwordHash: 'x', phone: `${run}${n++}`, customerProfile: { create: { id: `${id}-p`, displayName: id, latitude: 23.0, longitude: 89.8 } } } });
    }
    const species: Record<string, string> = {};
    for (const code of ['COW', 'GOAT']) {
      const kind = 'LARGE' as const;
      species[code] = (await db.animalSpecies.upsert({ where: { code }, update: {}, create: { code, kind, labelBn: code === 'COW' ? 'গরু' : 'ছাগল', labelEn: code } })).id;
    }
    const breed = await db.animalBreed.upsert({ where: { speciesId_code: { speciesId: species['COW']!, code: 'sahiwal' } }, update: {}, create: { speciesId: species['COW']!, code: 'sahiwal', labelBn: 'শাহিওয়াল', labelEn: 'Sahiwal' } });
    const animal = async (code: string, sex: 'MALE' | 'FEMALE', extra: object = {}, days = 3) => {
      const a = await db.animal.create({ data: { ownerId: `${seller}-p`, kind: 'LARGE', speciesId: species[code]!, breedId: code === 'COW' ? breed.id : null, sex, name: 'লালু', dateOfBirth: new Date('2024-08-01'), ...extra } });
      await db.animalMeasurement.create({ data: { animalId: a.id, source: 'TAPE', weightKg: 285, measuredAt: new Date(Date.now() - days * 86_400_000) } });
      return a.id;
    };
    cow = await animal('COW', 'FEMALE'); bull = await animal('COW', 'MALE'); goat = await animal('GOAT', 'MALE');
    sick = await animal('COW', 'MALE', { stage: 'SICK_ISOLATED' }); oldWeight = await animal('COW', 'MALE', {}, 45);
    const division = await db.division.create({ data: { name: 'Dhaka', slug: `${run}-div` } });
    const district = await db.district.create({ data: { name: 'Gopalganj', nameBn: 'গোপালগঞ্জ', slug: `${run}-dis`, divisionId: division.id } });
    upazila = (await db.upazila.create({ data: { name: `Kotalipara${run}`, nameBn: 'কোটালীপাড়া', slug: `${run}-upz`, districtId: district.id, latitude: 22.98, longitude: 89.99 } })).id;
    const file = async (ownerUserId: string) => (await db.uploadedFile.create({ data: { ownerUserId, bucket: 'b', storageKey: `${run}-${ownerUserId}`, originalName: 'a.jpg', mimeType: 'image/jpeg', sizeBytes: 9, fileCategory: 'ANIMAL_PHOTO' } })).id;
    photo = await file(seller); foreignPhoto = await file(other);

    const app = express();
    app.use(express.json());
    const router = express.Router();
    configureHaatRoutes(router);
    app.use('/haat', router);
    app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => { res.status(500).json({ ok: false, error: { code: err.message } }); });
    await new Promise<void>((resolve) => {
      const server = app.listen(0, '127.0.0.1', () => { base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/haat`; resolve(); });
      close = () => server.close();
    });
  }, 60_000);

  afterAll(async () => {
    close?.();
    const { disconnectPrisma } = await import('../../shared/database/prisma.js');
    await db?.user.deleteMany({ where: { id: { in: [seller, buyer, other] } } });
    await disconnectPrisma();
  });

  let listing = '', request = '';

  it('finds an upazila with its district', async () => {
    const { data } = await call(seller, 'GET', `/areas?q=${encodeURIComponent('কোটালীপাড়া')}`);
    expect(data.items).toContainEqual(expect.objectContaining({ id: upazila, districtBn: 'গোপালগঞ্জ' }));
  });

  it('refuses unfit animals, foreign photos and wrong categories', async () => {
    const code = async (extra: object) => (await call(seller, 'POST', '/listings', cowForm(extra))).code;
    expect(await code({ animalId: sick })).toBe('HAAT_ANIMAL_NOT_ELIGIBLE');
    expect(await code({ animalId: oldWeight })).toBe('HAAT_WEIGHT_REQUIRED');
    expect(await code({ animalId: goat })).toBe('HAAT_ANIMAL_WRONG_CATEGORY');
    expect(await code({ photoAssetIds: [foreignPhoto] })).toBe('HAAT_PHOTO_INVALID');
    expect(await code({ areaId: 'nowhere' })).toBe('HAAT_AREA_REQUIRED');
    expect((await call(buyer, 'POST', '/listings', cowForm({ photoAssetIds: [] }))).code).toBe('HAAT_ANIMAL_NOT_ELIGIBLE');
  });

  it('asks for withdrawal dates, milk only where there is milk', async () => {
    const given = { medicineGivenRecently: true };
    expect((await call(seller, 'POST', '/listings', cowForm(given))).code).toBe('HAAT_MEAT_DATE_REQUIRED');
    expect((await call(seller, 'POST', '/listings', cowForm({ ...given, withdrawalMeatUntil: '2027-02-01' }))).code).toBe('HAAT_MILK_DATE_REQUIRED');
    const ok = await call(seller, 'POST', '/listings', cowForm({ ...given, withdrawalMeatUntil: '2027-02-01', animalId: bull, photoAssetIds: [] }));
    expect(ok.status).toBe(201);
    expect((await call(seller, 'POST', `/listings/${ok.data.id}/close`)).data.status).toBe('CLOSED');
  });

  it('keeps an ad hidden until an admin approves it', async () => {
    const made = await call(seller, 'POST', '/listings', cowForm());
    expect(made.status, made.code).toBe(201);
    listing = made.data.id;
    expect(made.data.area.nameBn).toBe('কোটালীপাড়া, গোপালগঞ্জ');
    expect((await call(seller, 'POST', '/listings', cowForm())).code).toBe('HAAT_ANIMAL_ALREADY_LISTED');
    await call(seller, 'POST', `/listings/${listing}/submit`, { durationDays: 7 });
    expect((await call(buyer, 'GET', `/listings/${listing}`)).status).toBe(404);
    await expect(admin.writeHaatAdmin({ id: listing, action: 'REJECT' }, actor)).rejects.toMatchObject({ code: 'HAAT_REASON_REQUIRED' });
    await admin.writeHaatAdmin({ id: listing, action: 'REJECT', reason: 'ছবি অস্পষ্ট।' }, actor);
    expect((await call(seller, 'GET', '/listings/mine')).data.find((r: Any) => r.id === listing)).toMatchObject({ status: 'REJECTED', rejectReason: 'ছবি অস্পষ্ট।', areaId: made.data.areaId });
    // Edit with the area id the server returned, then send again.
    expect((await call(seller, 'PUT', `/listings/${listing}`, cowForm({ title: 'শাহিওয়াল গাভী', areaId: made.data.areaId }))).data.status).toBe('REJECTED');
    await call(seller, 'POST', `/listings/${listing}/submit`, { durationDays: 7 });
    await admin.writeHaatAdmin({ id: listing, action: 'APPROVE' }, actor);
    const row = await db.haatListing.findUniqueOrThrow({ where: { id: listing } });
    expect(Math.round((row.expiresAt!.getTime() - Date.now()) / 86_400_000)).toBe(7);
    const page = (await admin.readHaatAdmin(new URLSearchParams({ resource: 'listing', id: listing }))) as Any;
    expect(page.history.map((h: Any) => h.action)).toEqual(['HAAT_APPROVE', 'HAAT_REJECT']);
    expect(page.actions).toEqual(['SUSPEND', 'CLOSE']);
  });

  it('shows buyers a rounded distance and never the coordinates', async () => {
    const field = await publish(maizeForm());
    const near = await call(buyer, 'GET', '/listings?lat=23&lng=89.8&distanceKm=50&sort=distance&limit=50');
    const mine = near.data.items.find((r: Any) => r.id === listing);
    expect(mine).toMatchObject({ distanceKm: 20, weightKg: 285, breed: { labelBn: 'শাহিওয়াল' }, photos: [{ assetId: photo }] });
    for (const key of ['lat', 'lng', 'animalId', 'animalName']) expect(mine).not.toHaveProperty(key);
    const ids = async (query: string) => (await call(buyer, 'GET', `/listings?limit=50&${query}`)).data.items.map((r: Any) => r.id);
    expect(await ids('lat=23&lng=89.8&distanceKm=5')).not.toContain(listing);
    expect(await ids('category=PRODUCE&kinds=MAIZE,SILAGE&form=STANDING')).toContain(field);
    expect(await ids('category=PRODUCE&kinds=STRAW,GREEN_GRASS&harvestedOnly=true')).not.toContain(field);
    expect(await ids(`search=${encodeURIComponent('গরু')}`)).toContain(listing);
    expect(await ids('category=CATTLE&breed=sahiwal&minWeight=200&maxPrice=140000&minAgeDays=365')).toContain(listing);
    expect(await ids('category=CATTLE&minWeight=400')).not.toContain(listing);
    const detail = (await call(buyer, 'GET', `/listings/${listing}?lat=23&lng=89.8`)).data;
    expect(detail).toMatchObject({ isOwner: false, health: { vaccineCount: 0 }, sellerName: seller, distanceKm: 20 });
    expect(detail).not.toHaveProperty('lat');
    expect((await call(seller, 'GET', `/listings/${listing}`)).data.isOwner).toBe(true);
    expect((await call(buyer, 'GET', `/listings/${listing}/photos/${photo}`)).data.url).toBe(`/api/mobile/uploads/${photo}`);
  });

  it('request, accept, chat, and the number only after the seller shows it', async () => {
    expect((await call(seller, 'POST', `/listings/${listing}/contact`, {})).code).toBe('HAAT_OWN_LISTING');
    const made = await call(buyer, 'POST', `/listings/${listing}/contact`, { message: 'গরুটা কাল বিকালে দেখতে চাই।' });
    request = made.data.id;
    const row = async (who: string) => (await call(who, 'GET', '/contacts')).data.find((r: Any) => r.id === request);
    expect(await row(seller)).toMatchObject({ role: 'SELLER', status: 'PENDING', otherName: buyer, distanceKm: 20, lastMessage: { body: 'গরুটা কাল বিকালে দেখতে চাই।' } });
    expect((await call(buyer, 'POST', `/contacts/${request}/messages`, { body: 'আছেন?' })).code).toBe('HAAT_NOT_ACCEPTED');
    expect((await call(buyer, 'POST', `/contacts/${request}/accept`)).status).toBe(404);
    expect((await call(seller, 'POST', `/contacts/${request}/reveal`)).code).toBe('HAAT_NOT_ACCEPTED');
    expect((await call(seller, 'POST', `/contacts/${request}/accept`)).data.status).toBe('ACCEPTED');
    expect((await call(seller, 'POST', `/contacts/${request}/decline`)).code).toBe('HAAT_NOT_ALLOWED');
    expect((await call(buyer, 'POST', `/contacts/${request}/messages`, { body: 'কখন আসব?' })).status).toBe(201);
    expect((await call(seller, 'GET', `/contacts/${request}/messages`)).data).toMatchObject({ canSend: true, items: [{}, { body: 'কখন আসব?' }] });
    expect((await call(other, 'GET', `/contacts/${request}/messages`)).status).toBe(404);
    expect((await row(buyer)).phone).toBeUndefined();
    await call(seller, 'POST', `/contacts/${request}/reveal`);
    expect((await row(buyer)).phone).toBe(`${run}0`);
    expect((await row(seller)).phone).toBeUndefined();
  });

  it('a price change stays live, a text change goes back for approval', async () => {
    const areaId = (await call(seller, 'GET', `/listings/${listing}`)).data.areaId;
    const same = { title: 'শাহিওয়াল গাভী', areaId };
    expect((await call(seller, 'PUT', `/listings/${listing}`, cowForm({ ...same, priceBdt: 130000 }))).data.status).toBe('ACTIVE');
    expect((await call(seller, 'PUT', `/listings/${listing}`, cowForm({ ...same, priceBdt: 130000, description: 'নতুন লেখা' }))).data.status).toBe('DRAFT');
    await call(seller, 'POST', `/listings/${listing}/submit`, {});
    await admin.writeHaatAdmin({ id: listing, action: 'APPROVE' }, actor);
  });

  it('price help comes only from an admin reference', async () => {
    await db.haatPriceReference.deleteMany({});
    expect((await call(seller, 'GET', `/price-help?animalId=${cow}`)).data).toBeNull();
    await admin.writeHaatAdmin({ resource: 'price', species: 'COW', basis: 'PER_KG_LIVE', minBdt: 420, maxBdt: 490, source: 'টেস্ট', effectiveDate: '2026-12-01' }, actor);
    expect((await call(seller, 'GET', `/price-help?animalId=${cow}`)).data).toMatchObject({ min: 120000, max: 140000, basis: 'PER_KG_LIVE' });
    expect((await call(buyer, 'GET', `/price-help?listingId=${listing}`)).data.min).toBe(120000);
    await expect(admin.writeHaatAdmin({ resource: 'price', species: 'COW', basis: 'PER_KG_LIVE', minBdt: 500, maxBdt: 400, source: 'x', effectiveDate: '2026-12-01' }, actor)).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('block stops contact, unblock restores it, a report reaches the admin', async () => {
    await call(buyer, 'POST', '/blocks', { blockedId: seller });
    expect((await call(buyer, 'GET', '/blocks')).data).toHaveLength(1);
    expect((await call(seller, 'POST', `/contacts/${request}/messages`, { body: 'হ্যালো' })).code).toBe('HAAT_BLOCKED');
    expect((await call(buyer, 'GET', '/listings?limit=50')).data.items.map((r: Any) => r.id)).not.toContain(listing);
    await call(buyer, 'DELETE', `/blocks/${seller}`);
    expect((await call(seller, 'POST', `/contacts/${request}/messages`, { body: 'হ্যালো' })).status).toBe(201);
    expect((await call(buyer, 'POST', `/listings/${listing}/report`, { reason: 'ভুল তথ্য' })).data.reported).toBe(true);
    const report = ((await admin.readHaatAdmin(new URLSearchParams({ resource: 'reports' }))) as Any[]).find((r) => r.listing.id === listing)!;
    expect(report.messages.length).toBeGreaterThan(0);
    await admin.writeHaatAdmin({ resource: 'report', id: report.id, status: 'ACTIONED' }, actor);
  });

  it('a stopped seller has no live ads and cannot post', async () => {
    await admin.writeHaatAdmin({ resource: 'seller', id: seller, banned: true, reason: 'নিয়ম ভাঙা' }, actor);
    expect((await call(buyer, 'GET', `/listings/${listing}`)).status).toBe(404);
    expect((await call(seller, 'POST', '/listings', maizeForm())).code).toBe('HAAT_SELLER_BANNED');
    await expect(admin.writeHaatAdmin({ id: listing, action: 'APPROVE' }, actor)).rejects.toMatchObject({ code: 'HAAT_SELLER_BANNED' });
    await admin.writeHaatAdmin({ resource: 'seller', id: seller, banned: false }, actor);
    await admin.writeHaatAdmin({ id: listing, action: 'APPROVE' }, actor);
  });

  it('closes the ad when the animal falls sick, and expires old ads', async () => {
    await db.animal.update({ where: { id: cow }, data: { stage: 'SICK_ISOLATED' } });
    await worker.closeListingsOfUnavailableAnimals();
    expect((await db.haatListing.findUniqueOrThrow({ where: { id: listing } })).status).toBe('CLOSED');
    const field = await publish({ ...maizeForm(), title: 'ভুট্টা' });
    expect((await call(seller, 'POST', `/listings/${field}/sold`)).data.status).toBe('SOLD');
    const old = await publish({ ...maizeForm(), title: 'পুরোনো' });
    await db.haatListing.update({ where: { id: old }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await worker.expireHaatListings();
    expect((await db.haatListing.findUniqueOrThrow({ where: { id: old } })).status).toBe('EXPIRED');
  });

  it('settings outside the limits are refused', async () => {
    const value = { expiryDays: 0, maxPhotos: 8, maxActiveListings: 20, maxDailyRequests: 10, defaultDistanceKm: 50, phoneRevealEnabled: true };
    await expect(admin.writeHaatAdmin({ resource: 'settings', value }, actor)).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await admin.writeHaatAdmin({ resource: 'settings', value: { ...value, expiryDays: 30, phoneRevealEnabled: false } }, actor);
    expect((await call(seller, 'POST', `/contacts/${request}/reveal`)).code).toBe('HAAT_REVEAL_DISABLED');
  });
});
