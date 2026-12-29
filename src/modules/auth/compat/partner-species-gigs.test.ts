import { beforeEach, describe, expect, it, vi } from 'vitest';

/** The doctor's whole "add a gig per species" path, from the HTTP body to the stored row. */
const db = vi.hoisted(() => ({
  doctorProfile: { findUnique: vi.fn() },
  aiTechnicianProfile: { findUnique: vi.fn() },
  healthWorkerProfile: { findUnique: vi.fn() },
  doctorTrack: { findMany: vi.fn() },
  providerPresence: { findUnique: vi.fn() },
  serviceCatalogItem: { findUnique: vi.fn(), findMany: vi.fn() },
  providerServiceOffering: { findFirst: vi.fn(), count: vi.fn(), create: vi.fn(), findMany: vi.fn(), updateMany: vi.fn() },
  providerServiceImage: { findMany: vi.fn() },
  user: { findMany: vi.fn() },
  $transaction: vi.fn(),
}));
vi.mock('../../../shared/database/prisma.js', () => ({ getPrisma: () => db }));
vi.mock('../../partner-auth/partner-guard.js', () => ({ requirePartnerUser: async () => ({ ok: true, userId: 'u1' }) }));
vi.mock('../../../legacy/web/lib/admin-auth/api-guard.js', () => ({}));
vi.mock('../../contact-guard/http.js', () => ({ guardRequestBody: async () => null }));
vi.mock('../../partner-auth/catalog-admin.service.js', () => ({ loadCatalogDefaults: async () => new Map() }));
vi.mock('../../partner-auth/service-video.service.js', () => ({ videosForOfferings: async () => new Map() }));
vi.mock('../../partner-auth/doctor-review-notifications.js', () => ({
  notifyDoctorSubmission: vi.fn(), notifyProviderServiceSubmission: vi.fn(), reopenDoctorProfile: vi.fn(),
}));

import { handleAddService, handleGetServices } from './partner-services.adapter.js';
import { handlePatchServiceV2 } from './service-gallery.adapter.js';

type Row = { id: string; catalogId: string; mode: string; species: string[]; isActive: boolean; [k: string]: unknown };
let rows: Row[];
const num = (v: number) => ({ toString: () => String(v) });
const online = {
  id: 'cat_online', titleBn: 'অনলাইন কনসালটেশন (পোষা প্রাণী)', description: null, category: 'CONSULTATION',
  mode: 'ONLINE_CONSULTATION', species: ['pet'], providerKinds: ['DOCTOR'], minPriceBdt: num(100), maxPriceBdt: num(3000),
  suggestedDurationMinutes: 15, includes: [], isActive: true,
};
const post = (body: unknown) => handleAddService(new Request('http://x/s', { method: 'POST', body: JSON.stringify(body) }));
const patch = (id: string, body: unknown) => handlePatchServiceV2(
  new Request('http://x/s', { method: 'PATCH', body: JSON.stringify(body) }), { params: Promise.resolve({ id }) });

beforeEach(() => {
  vi.resetAllMocks();
  rows = [];
  db.doctorProfile.findUnique.mockResolvedValue({ id: 'd1', providerStatus: 'ACTIVE', onlineFeeBdt: null, emergencyFeeBdt: null,
    visitFeeBdt: null, acceptsOnlineConsultation: true, acceptsEmergency: true });
  db.doctorTrack.findMany.mockResolvedValue([
    { kind: 'PET', status: 'ACTIVE', petSpecies: ['cat', 'bird_scarlet_macaw', 'bird_budgerigar'] },
    { kind: 'CATTLE_GOAT', status: 'ACTIVE', petSpecies: [] },
  ]);
  db.serviceCatalogItem.findUnique.mockResolvedValue(online);
  db.serviceCatalogItem.findMany.mockResolvedValue([online]);
  db.providerServiceImage.findMany.mockResolvedValue([]);
  db.providerPresence.findUnique.mockResolvedValue({ instantPermission: false, emergencyEnabled: false });
  db.providerServiceOffering.findMany.mockImplementation(async () => rows);
  db.providerServiceOffering.count.mockImplementation(async () => rows.length);
  db.providerServiceOffering.findFirst.mockImplementation(async ({ where: w }) => rows.find((r) =>
    (!w.id || typeof w.id === 'object' || r.id === w.id) && (!w.catalogId || r.catalogId === w.catalogId) &&
    (!w.mode || r.mode === w.mode) && (!w.species || r.species.includes(w.species.has))) ?? null);
  db.providerServiceOffering.create.mockImplementation(async ({ data }) => {
    const row = { id: `g${rows.length + 1}`, isActive: true, adminHidden: false, approvalNote: null, pendingEdit: null,
      pendingEditNote: null, ratingAvg: num(0), ratingCount: 0, bookingModes: [], ...data, priceBdt: num(data.priceBdt) };
    rows.push(row);
    return row;
  });
  db.providerServiceOffering.updateMany.mockImplementation(async ({ where: w, data }) => {
    Object.assign(rows.find((r) => r.id === w.id)!, data);
    return { count: 1 };
  });
  db.$transaction.mockImplementation(async (fn) => fn(db));
});

describe('a doctor prices each species separately', () => {
  it('stores 2500 for a macaw and 500 for a budgerigar from the same catalog service', async () => {
    expect((await post({ catalogId: 'cat_online', priceBdt: 2500, species: 'bird_scarlet_macaw', durationMinutes: 30, bookingModes: ['SCHEDULED'] })).status).toBe(200);
    expect((await post({ catalogId: 'cat_online', priceBdt: 500, species: 'bird_budgerigar' })).status).toBe(200);
    expect(rows.map((r) => [r.title, r.species, String(r.priceBdt), r.durationMinutes, r.approval])).toEqual([
      ['স্কারলেট ম্যাকাও — অনলাইন পরামর্শ', ['bird_scarlet_macaw'], '2500', 30, 'PENDING'],
      ['বাজরিগার — অনলাইন পরামর্শ', ['bird_budgerigar'], '500', 15, 'PENDING'],
    ]);
  });

  it('offers only approved species that have no gig yet', async () => {
    await post({ catalogId: 'cat_online', priceBdt: 2500, species: 'bird_scarlet_macaw' });
    const body = await (await handleGetServices(new Request('http://x/s'))).json();
    const data = body.data ?? body;
    expect(data.gigSpecies.map((s: { code: string }) => s.code)).toEqual(['cow', 'goat', 'cat', 'bird_budgerigar', 'bird_scarlet_macaw']);
    expect(data.catalog[0].speciesOptions.map((s: { code: string }) => s.code)).toEqual(['cat', 'bird_budgerigar']);
    expect(data.catalog[0].alreadyAdded).toBe(false);
  });

  it.each([
    ['an unapproved species', { species: 'bird_cockatiel', priceBdt: 500 }],
    ['a species outside the catalog service', { species: 'cow', priceBdt: 500 }],
    ['a group code', { species: 'pet', priceBdt: 500 }],
    ['no species while several are possible', { priceBdt: 500 }],
    ['a fee above the catalog maximum', { species: 'cat', priceBdt: 9000 }],
    ['a zero fee', { species: 'cat', priceBdt: 0 }],
  ])('rejects %s', async (_name, extra) => {
    expect((await post({ catalogId: 'cat_online', ...extra })).status).toBe(422);
    expect(rows).toEqual([]);
  });

  it('rejects a second gig for the same species', async () => {
    await post({ catalogId: 'cat_online', priceBdt: 500, species: 'cat' });
    expect((await post({ catalogId: 'cat_online', priceBdt: 700, species: 'cat' })).status).toBe(409);
    expect(rows).toHaveLength(1);
  });

  it('keeps separate fees for call-now and scheduled', async () => {
    db.providerPresence.findUnique.mockResolvedValue({ instantPermission: true, emergencyEnabled: true });
    await post({ catalogId: 'cat_online', priceBdt: 500, instantPriceBdt: 800, species: 'cat', bookingModes: ['SCHEDULED', 'INSTANT'] });
    expect(rows[0]).toMatchObject({ instantPriceBdt: 800 });
    expect((await post({ catalogId: 'cat_online', priceBdt: 500, instantPriceBdt: 9000, species: 'dog' })).status).toBe(422);
  });

  it('needs the chamber address for clinic services and then allows several per species', async () => {
    const items: Record<string, unknown> = {
      a: { ...online, id: 'a', mode: 'CLINIC_VISIT' }, b: { ...online, id: 'b', mode: 'CLINIC_VISIT', category: 'SURGERY' },
    };
    db.serviceCatalogItem.findUnique.mockImplementation(async ({ where }) => items[where.id]);
    expect((await post({ catalogId: 'a', priceBdt: 500, species: 'cat' })).status).toBe(422);
    const doctor = await db.doctorProfile.findUnique({ where: {} });
    db.doctorProfile.findUnique.mockResolvedValue({ ...doctor, clinicName: null, clinicAddress: 'গোপালগঞ্জ সদর বাজার' });
    expect((await post({ catalogId: 'a', priceBdt: 500, species: 'cat' })).status).toBe(200);
    expect((await post({ catalogId: 'b', priceBdt: 2500, species: 'cat' })).status).toBe(200);
    expect((await post({ catalogId: 'b', priceBdt: 2500, species: 'cat' })).status).toBe(409);
    expect(rows).toHaveLength(2);
  });

  it('allows INSTANT only with the admin permission, when adding and when editing', async () => {
    const body = { catalogId: 'cat_online', priceBdt: 500, species: 'cat', bookingModes: ['SCHEDULED', 'INSTANT'] };
    expect((await post(body)).status).toBe(409);
    await post({ ...body, bookingModes: ['SCHEDULED'] });
    expect((await patch('g1', { bookingModes: ['SCHEDULED', 'INSTANT'] })).status).toBe(409);
    db.providerPresence.findUnique.mockResolvedValue({ instantPermission: true, emergencyEnabled: true });
    expect((await patch('g1', { bookingModes: ['SCHEDULED', 'INSTANT'] })).status).toBe(200);
    expect(rows[0]!.bookingModes).toEqual(['SCHEDULED', 'INSTANT']);
  });
});
