
import { db, decodeCursor, encodeCursor, int, invalid, notFound, str, type Json } from './community.shared.js';
import { courseCards } from './courses.service.js';
import { blockedIds } from './people.service.js';
import { pagePosts } from './posts.service.js';
import { getSettings, saveSettings } from './settings.service.js';
import type { CommunityHomeSection } from '../../generated/prisma/index.js';
import { listDepartments, listProducts } from '../shop/shop.catalog.js';

export const SECTION_SOURCES = ['COURSES', 'DOCTORS', 'TECHNICIANS', 'SHOP_CATEGORIES', 'DOCTOR_TOPICS', 'HAAT', 'SHOP_PRODUCTS'] as const;
type Source = (typeof SECTION_SOURCES)[number];
export const SECTION_AUDIENCES = ['EVERYONE', 'FARM_OWNERS', 'DOCTORS'] as const;

/** The order and counts of the approved HomeControl design. An admin changes them later without a release. */
export const DEFAULT_SECTIONS: Array<{ key: string; title: string; titleEn: string; source: Source; itemCount: number; audience?: (typeof SECTION_AUDIENCES)[number] }> = [
  { key: 'courses', title: 'পাঠশালা', titleEn: 'Courses', source: 'COURSES', itemCount: 8 },
  { key: 'doctors', title: 'ডাক্তার', titleEn: 'Doctors', source: 'DOCTORS', itemCount: 10 },
  { key: 'technicians', title: 'এআই টেকনিশিয়ান', titleEn: 'AI technicians', source: 'TECHNICIANS', itemCount: 6, audience: 'FARM_OWNERS' },
  { key: 'categories', title: 'পণ্যের ক্যাটাগরি', titleEn: 'Product categories', source: 'SHOP_CATEGORIES', itemCount: 8 },
  { key: 'topics', title: 'কোন ডাক্তার কোন বিষয়ে ভালো', titleEn: 'Doctors by topic', source: 'DOCTOR_TOPICS', itemCount: 4 },
  { key: 'haat', title: 'হাট', titleEn: 'Haat', source: 'HAAT', itemCount: 6 },
  { key: 'shop', title: 'শপ', titleEn: 'Shop', source: 'SHOP_PRODUCTS', itemCount: 6 },
];
export async function ensureSections(): Promise<void> {
  if ((await db().communityHomeSection.count()) > 0) return;
  await db().communityHomeSection.createMany({ data: DEFAULT_SECTIONS.map((s, sortOrder) => ({ ...s, sortOrder })), skipDuplicates: true });
}

/** One card shape for every source, so the app needs a single horizontal list widget. `target` says what a tap opens. */
interface Card { id: string; title: string; subtitle: string | null; imageUrl: string | null; badge: string | null; priceBdt?: number | null; target: { type: string; id: string }; children?: Card[] }

const doctorSelect = {
  id: true, userId: true, displayName: true, specialization: true, degree: true, profilePhotoUrl: true, ratingAvg: true, ratingCount: true,
  doctorProfileAreas: { take: 1, select: { area: { select: { name: true, nameBn: true } } } },
} as const;
const activeDoctor = { providerStatus: 'ACTIVE', user: { status: 'ACTIVE' } } as const;
interface DoctorRow { id: string; userId: string; displayName: string | null; specialization: string | null; degree: string | null; profilePhotoUrl: string | null; ratingAvg: unknown; ratingCount: number; doctorProfileAreas: Array<{ area: { name: string; nameBn: string | null } }> }
const doctorCard = (d: DoctorRow): Card => ({
  id: d.userId, title: d.displayName ?? 'ডাক্তার', subtitle: d.specialization ?? d.degree ?? d.doctorProfileAreas[0]?.area.nameBn ?? null, imageUrl: d.profilePhotoUrl,
  badge: d.ratingCount > 0 ? Number(d.ratingAvg).toFixed(1) : null, target: { type: 'PROFILE', id: d.userId },
});

async function load(source: Source, take: number, viewerId: string): Promise<Card[]> {
  switch (source) {
    case 'COURSES':
      return (await courseCards({ status: 'PUBLISHED' }, viewerId, take)).map((c) => ({
        id: String(c['id']), title: String(c['title']), subtitle: String(c['doctorName']), imageUrl: c['coverUrl'] as string | null,
        badge: c['locked'] ? 'LOCKED' : c['priceBdt'] === 0 ? 'FREE' : 'OWNED', priceBdt: Number(c['priceBdt']), target: { type: 'COURSE', id: String(c['id']) },
      }));
    case 'DOCTORS':
      return (await db().doctorProfile.findMany({ where: activeDoctor, orderBy: [{ ratingAvg: 'desc' }, { ratingCount: 'desc' }, { id: 'asc' }], take, select: doctorSelect })).map(doctorCard);
    case 'TECHNICIANS':
      return (await db().aiTechnicianProfile.findMany({
        where: { providerStatus: 'ACTIVE', user: { status: 'ACTIVE' } }, orderBy: [{ ratingAvg: 'desc' }, { ratingCount: 'desc' }, { id: 'asc' }], take,
        select: { id: true, userId: true, displayName: true, upazila: true, district: true, ratingAvg: true, ratingCount: true },
      })).map((t) => ({
        id: t.id, title: t.displayName ?? 'এআই টেকনিশিয়ান', subtitle: [t.upazila, t.district].filter(Boolean).join(', ') || null, imageUrl: null,
        badge: t.ratingCount > 0 ? Number(t.ratingAvg).toFixed(1) : null, target: { type: 'PROFILE', id: t.userId },
      }));
    case 'SHOP_CATEGORIES':
      return (await listDepartments()).filter((d) => d.count > 0).slice(0, take).map((d) => ({ id: d.key, title: d.nameBn, subtitle: null, imageUrl: null, badge: d.drawing, target: { type: 'SHOP_CATEGORY', id: d.key } }));
    case 'DOCTOR_TOPICS': {
      const topics = await db().doctorProfile.groupBy({ by: ['specialization'], where: { ...activeDoctor, specialization: { not: null } }, _count: { _all: true }, orderBy: { _count: { specialization: 'desc' } }, take });
      return Promise.all(topics.filter((t) => t.specialization?.trim()).map(async (t) => {
        const doctors = await db().doctorProfile.findMany({ where: { ...activeDoctor, specialization: t.specialization }, orderBy: [{ ratingAvg: 'desc' }, { ratingCount: 'desc' }], take: 3, select: doctorSelect });
        return { id: t.specialization!, title: t.specialization!, subtitle: `${t._count._all} জন ডাক্তার`, imageUrl: null, badge: null, target: { type: 'DOCTOR_TOPIC', id: t.specialization! }, children: doctors.map(doctorCard) };
      }));
    }
    case 'HAAT':
      return (await db().haatListing.findMany({
        where: { status: 'ACTIVE', expiresAt: { gt: new Date() } }, orderBy: { createdAt: 'desc' }, take,
        select: { id: true, title: true, priceBdt: true, area: { select: { name: true, nameBn: true } }, photos: { take: 1, orderBy: { sortOrder: 'asc' }, select: { assetId: true } } },
      })).map((l) => ({
        id: l.id, title: l.title, subtitle: l.area?.nameBn ?? l.area?.name ?? null, imageUrl: l.photos[0] ? `/api/mobile/uploads/${l.photos[0].assetId}` : null, badge: null,
        priceBdt: l.priceBdt === null ? null : Number(l.priceBdt), target: { type: 'HAAT_LISTING', id: l.id },
      }));
    case 'SHOP_PRODUCTS':
      return (await listProducts({ inStockOnly: true, limit: take })).items.map((p) => ({ id: p.id, title: p.name, subtitle: p.brand, imageUrl: p.photo, badge: null, priceBdt: p.priceBdt, target: { type: `SHOP_${p.kind}`, id: p.id } }));
  }
}

const cardCache = new Map<string, { at: number; cards: Card[] }>();
export const clearSectionCache = (): void => cardCache.clear();
async function cardsFor(section: CommunityHomeSection, viewerId: string): Promise<Card[]> {
  const source = SECTION_SOURCES.find((s) => s === section.source);
  if (!source) return [];
  // Course cards depend on what the viewer owns; everything else is the same for everyone for a minute.
  const key = source === 'COURSES' ? null : `${source}:${section.itemCount}`;
  const hit = key ? cardCache.get(key) : undefined;
  if (hit && Date.now() - hit.at < 60_000) return hit.cards;
  try {
    const cards = await load(source, section.itemCount, viewerId);
    if (key) cardCache.set(key, { at: Date.now(), cards });
    return cards;
  } catch (error) {
    // The shop or the haat being unavailable must not take the feed down with it.
    console.error('[community] home section failed', section.key, error instanceof Error ? error.message : error);
    return [];
  }
}

async function sectionsFor(viewerId: string): Promise<Json[]> {
  await ensureSections();
  const rows = await db().communityHomeSection.findMany({ where: { enabled: true }, orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] });
  const needs = new Set(rows.map((r) => r.audience));
  const [farms, doctor, blocked] = await Promise.all([
    needs.has('FARM_OWNERS') ? db().farm.count({ where: { active: true, customer: { userId: viewerId } } }) : 0,
    needs.has('DOCTORS') ? db().doctorProfile.count({ where: { userId: viewerId, providerStatus: 'ACTIVE' } }) : 0,
    blockedIds(viewerId),
  ]);
  const allowed = rows.filter((r) => r.audience === 'EVERYONE' || (r.audience === 'FARM_OWNERS' && farms > 0) || (r.audience === 'DOCTORS' && doctor > 0));
  const built = await Promise.all(allowed.map(async (r) => ({
    id: r.id, key: r.key, title: r.title, titleEn: r.titleEn, source: r.source, itemCount: r.itemCount, audience: r.audience, sortOrder: r.sortOrder, enabled: true,
    items: (await cardsFor(r, viewerId)).filter((c) => c.target.type !== 'PROFILE' || !blocked.includes(c.target.id)),
  })));
  return built.filter((s) => s.items.length > 0);
}

export interface Rule { everyN: number; startAfter: number }
/**
 * Places sections between posts: the first after `startAfter` posts, then one every `everyN`, in the admin's
 * order, round and round. `alreadyShown` continues the rhythm on the next page. A lone section shows once,
 * because the same section never comes twice in a row.
 */
export function interleave<P, S>(posts: P[], sections: S[], rule: Rule, alreadyShown: number, lastPage: boolean): Array<{ type: 'post'; post: P } | { type: 'section'; section: S }> {
  const out: Array<{ type: 'post'; post: P } | { type: 'section'; section: S }> = [];
  const pick = (slot: number): S | undefined => (sections.length === 1 && slot > 0 ? undefined : sections[slot % sections.length]);
  const slotAt = (count: number): number | null => (count >= rule.startAfter && (count - rule.startAfter) % rule.everyN === 0 ? (count - rule.startAfter) / rule.everyN : null);
  const place = (count: number): void => {
    const slot = sections.length ? slotAt(count) : null;
    const section = slot === null ? undefined : pick(slot);
    if (section !== undefined) out.push({ type: 'section', section });
  };
  if (alreadyShown === 0) place(0);
  posts.forEach((post, i) => {
    out.push({ type: 'post', post });
    place(alreadyShown + i + 1);
  });
  if (lastPage) {
    // A quiet day still shows every section once.
    const total = alreadyShown + posts.length;
    const used = total < rule.startAfter ? 0 : Math.floor((total - rule.startAfter) / rule.everyN) + 1;
    for (const section of sections.slice(used)) out.push({ type: 'section', section });
  }
  return out;
}

export async function homeFeed(viewerId: string, query: Json, limit: number): Promise<Json> {
  const cursor = decodeCursor(query['cursor']);
  const [page, sections, settings] = await Promise.all([pagePosts(viewerId, cursor, limit), sectionsFor(viewerId), getSettings()]);
  const rule = { everyN: settings.feedEveryN, startAfter: settings.feedStartAfter };
  return { items: interleave(page.posts, sections, rule, cursor?.n ?? 0, page.next === null), nextCursor: page.next ? encodeCursor(page.next) : null };
}

// ── Admin ──────────────────────────────────────────────────────────────────

export async function adminSections(): Promise<Json> {
  await ensureSections();
  const [sections, settings] = await Promise.all([db().communityHomeSection.findMany({ orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] }), getSettings()]);
  return { sections, rule: { everyN: settings.feedEveryN, startAfter: settings.feedStartAfter }, sources: SECTION_SOURCES, audiences: SECTION_AUDIENCES };
}
/** The whole screen is saved at once, so a failed save never leaves half an order behind. */
export async function saveSections(body: Json, adminId: string): Promise<Json> {
  const raw = Array.isArray(body['sections']) ? (body['sections'] as Json[]) : [];
  const existing = await db().communityHomeSection.findMany();
  if (!raw.length || raw.length !== existing.length || new Set(raw.map((r) => r['id'])).size !== raw.length) throw invalid('সব সেকশন একসঙ্গে পাঠান।');
  const updates = raw.map((r, sortOrder) => {
    const current = existing.find((e) => e.id === r['id']);
    if (!current) throw notFound('সেকশনটি পাওয়া যায়নি। পাতাটি আবার খুলুন।');
    const title = str(r['title'], 80);
    const itemCount = int(r['itemCount']);
    const audience = SECTION_AUDIENCES.find((a) => a === r['audience']);
    if (!title) throw invalid('সেকশনের নাম দিন।');
    if (itemCount === null || itemCount < 1 || itemCount > 20) throw invalid(`${title}: সংখ্যা ১ থেকে ২০-এর মধ্যে দিন।`);
    if (!audience) throw invalid(`${title}: কাদের দেখাবে তা বাছুন।`);
    return db().communityHomeSection.update({ where: { id: current.id }, data: { title, titleEn: str(r['titleEn'], 80) || current.titleEn, itemCount, audience, enabled: r['enabled'] === true, sortOrder } });
  });
  const rule = body['rule'] as Json | undefined;
  if (rule) await saveSettings({ feedEveryN: rule['everyN'], feedStartAfter: rule['startAfter'] }, adminId);
  await db().$transaction(updates);
  clearSectionCache();
  return adminSections();
}
