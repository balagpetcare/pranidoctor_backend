/**
 * Runs the real routes against a real PostgreSQL database. Skipped unless COMMUNITY_TEST_DATABASE_URL points at a
 * throw-away database whose name contains "community" (never the development database).
 */
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import express, { type NextFunction, type Request, type Response } from 'express';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const url = process.env['COMMUNITY_TEST_DATABASE_URL'] ?? '';
const run = /\/[^/?]*community[^/?]*(\?|$)/.test(url);

vi.mock('../media/media.auth.js', () => ({
  authMediaActor: (req: Request, res: Response, next: NextFunction) => {
    const id = req.headers['x-user'];
    if (typeof id !== 'string') return void res.status(401).json({ ok: false });
    req.user = { id, role: 'CUSTOMER', sessionId: 't' } as never;
    next();
  },
}));
vi.mock('../../legacy/web/lib/admin-auth/api-guard.js', () => ({
  requireAdminApiActor: async (r: globalThis.Request) => {
    const cookie = r.headers.get('cookie');
    return cookie?.startsWith('admin=') ? { ok: true, actor: { id: cookie.slice(6), role: 'ADMIN' } } : { ok: false, response: new globalThis.Response(null, { status: 401 }) };
  },
}));
vi.mock('../push/fcm.service.js', () => ({ sendPushToUser: vi.fn(async () => 1) }));
const gateway = vi.hoisted(() => ({ current: null as unknown }));
vi.mock('../shop/shop.orders.js', () => ({ shopGateway: () => gateway.current }));

type Reply = { status: number; ok: boolean; data: any; error?: { code: string; message: string } }; // eslint-disable-line @typescript-eslint/no-explicit-any

describe.skipIf(!run)('community against PostgreSQL', () => {
  let server: Server;
  let base = '';
  let prisma: import('../../generated/prisma/index.js').PrismaClient;
  const s = `t${Date.now().toString(36)}`;
  const [doctor, farmer, friend, stranger] = ['doctor', 'farmer', 'friend', 'stranger'].map((n) => `${s}-${n}`) as [string, string, string, string];

  const send = async (path: string, method: string, headers: Record<string, string>, body?: unknown): Promise<Reply> => {
    const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: r.status, ...((await r.json().catch(() => ({ ok: false, data: null }))) as Omit<Reply, 'status'>) };
  };
  const as = (user: string) => (method: string, path: string, body?: unknown) => send(`/c${path}`, method, { 'x-user': user }, body);
  const admin = (method: string, path: string, body?: unknown, who = `${s}-admin`) => send(`/a${path}`, method, { cookie: `admin=${who}` }, body);
  const D = as(doctor), F = as(farmer), R = as(friend), X = as(stranger);
  const settle = () => new Promise((r) => setTimeout(r, 150));

  beforeAll(async () => {
    const { createPrismaClient } = await import('../../shared/database/prisma.js');
    const { FakeGatewayAdapter } = await import('../telemed/payments/gateway.js');
    gateway.current = new FakeGatewayAdapter('CAPTURED');
    prisma = createPrismaClient({ config: { nodeEnv: 'test', database: { url, poolMin: 1, poolMax: 8 } } as never });
    const tables = await prisma.$queryRaw<Array<{ t: string }>>`SELECT tablename AS t FROM pg_tables WHERE schemaname = 'public' AND tablename LIKE 'community_%'`;
    await prisma.$executeRawUnsafe(`TRUNCATE ${tables.map((x) => `"${x.t}"`).join(', ')} CASCADE`);
    const { createCommunityAdminRouter } = await import('./index.js');
    for (const id of [doctor, farmer, friend, stranger]) {
      await prisma.user.create({
        data: {
          id, passwordHash: 'x', role: id === doctor ? 'DOCTOR' : 'CUSTOMER', status: 'ACTIVE', createdAt: new Date('2026-01-01'),
          customerProfile: { create: { displayName: `নাম ${id.split('-')[1]}` } },
          ...(id === doctor ? { doctorProfile: { create: { licenseNumber: s, displayName: 'ডা. পরীক্ষা', specialization: 'ডেইরি', providerStatus: 'ACTIVE' } } } : {}),
        },
      });
    }
    const app = express();
    app.use(express.json());
    const router = express.Router();
    const { configureCommunityRoutes } = await import('./community.routes.js');
    configureCommunityRoutes(router);
    app.use('/c', router);
    app.use('/a', createCommunityAdminRouter());
    server = app.listen(0);
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    server?.close();
    await prisma?.$disconnect();
  });

  it('is off until an admin turns it on, and only an admin can', async () => {
    await prisma.communityPlatformSetting.deleteMany();
    (await import('./settings.service.js')).clearSettingsCache();
    expect((await F('GET', '/status')).data.enabled).toBe(false);
    expect((await F('GET', '/home')).status).toBe(404);
    expect((await send('/a/settings', 'PUT', {}, { enabled: true })).status).toBe(401);
    expect((await send('/a/settings', 'PUT', { 'x-user': farmer }, { enabled: true })).status).toBe(401);
    expect((await admin('PUT', '/settings', { enabled: true })).status).toBe(200);
    expect((await F('GET', '/status')).data).toMatchObject({ enabled: true, isDoctor: false, userId: farmer });
  });

  let postId = '';
  it('posts once per key, with the author named, and refuses phone numbers', async () => {
    const body = { bodyText: 'আমার গাভী আজ বাছুর দিয়েছে', clientPostId: 'k1', tags: ['CATTLE', 'NOPE'], status: 'REMOVED', likeCount: 999 };
    const [a, b] = [await F('POST', '/posts', body), await F('POST', '/posts', body)];
    postId = a.data.id;
    expect(b.data.id).toBe(postId);
    expect(a.data).toMatchObject({ authorName: 'নাম farmer', status: 'PUBLISHED', likeCount: 0, tags: ['CATTLE'], mine: true });
    expect((await R('POST', '/posts', { bodyText: 'ফোন করুন ০১৭১২৩৪৫৬৭৮' })).error?.code).toBe('CONTACT_INFO_NOT_ALLOWED');
    expect((await F('POST', '/posts', { bodyText: '' })).status).toBe(422);
  });
  it('nobody can edit another author’s post or bring back a removed one', async () => {
    expect((await X('PATCH', `/posts/${postId}`, { bodyText: 'হ্যাক' })).status).toBe(404);
    expect((await X('POST', `/posts/${postId}/publish`)).status).toBe(404);
    expect((await F('PATCH', `/posts/${postId}`, { status: 'DRAFT', likeCount: 5 })).status).toBe(422);
  });
  it('counts a like once and un-likes; comments thread one level and are idempotent', async () => {
    expect((await R('POST', `/posts/${postId}/reactions`, { active: true })).data).toEqual({ active: true, likeCount: 1 });
    expect((await R('POST', `/posts/${postId}/reactions`, { active: true })).data.likeCount).toBe(1);
    expect((await R('POST', `/posts/${postId}/reactions`)).data).toEqual({ active: false, likeCount: 0 });
    await R('POST', `/posts/${postId}/reactions`);
    const c = await R('POST', `/posts/${postId}/comments`, { bodyText: 'অভিনন্দন', clientCommentId: 'c1' });
    expect((await R('POST', `/posts/${postId}/comments`, { bodyText: 'অভিনন্দন', clientCommentId: 'c1' })).data.id).toBe(c.data.id);
    const reply = await F('POST', `/posts/${postId}/comments`, { bodyText: 'ধন্যবাদ', parentId: c.data.id });
    const deep = await R('POST', `/posts/${postId}/comments`, { bodyText: 'স্বাগতম', parentId: reply.data.id });
    expect(deep.data.parentId).toBe(c.data.id);
    const post = (await R('GET', `/posts/${postId}`)).data;
    expect(post).toMatchObject({ likeCount: 1, commentCount: 3, liked: true });
    await settle();
    const notices = (await F('GET', '/notifications?scope=GENERAL')).data;
    expect(notices.map((n: { type: string }) => n.type)).toEqual(expect.arrayContaining(['POST_LIKE', 'POST_COMMENT']));
    expect((await F('GET', '/notifications/unread')).data.GENERAL).toBeGreaterThan(0);
    await F('POST', '/notifications/read', { all: true });
    expect((await F('GET', '/notifications/unread')).data.GENERAL).toBe(0);
  });
  it('farm reminders stay in the Farm tab', async () => {
    await prisma.notification.create({ data: { userId: farmer, title: 'টিকার সময়', body: 'গাভী ১২', metadataJson: { event: 'VACCINATION_REMINDER' } } });
    await prisma.notification.create({ data: { userId: farmer, title: 'অন্য', body: '', metadataJson: { event: 'BOOKING_SENT' } } });
    expect((await F('GET', '/notifications?scope=FARM')).data.map((n: { title: string }) => n.title)).toEqual(['টিকার সময়']);
    expect((await F('GET', '/notifications?scope=GENERAL')).data.some((n: { title: string }) => n.title === 'টিকার সময়')).toBe(false);
    expect((await F('GET', '/notifications/unread')).data.FARM).toBe(1);
  });
  it('pages the feed without gaps or repeats and keeps follower-only posts private', async () => {
    const author = doctor;
    await prisma.communityPost.createMany({ data: Array.from({ length: 23 }, (_, i) => ({ authorId: author, bodyText: `${s} ${i}`, kind: 'TEXT' as const, status: 'PUBLISHED' as const, publishedAt: new Date(Date.UTC(2026, 0, 1, 0, 0, Math.floor(i / 5))) })) });
    const seen: string[] = [];
    let cursor = '';
    do {
      const page = (await X('GET', `/profile/${author}?limit=7${cursor ? `&cursor=${cursor}` : ''}`)).data;
      seen.push(...page.posts.map((p: { id: string }) => p.id));
      cursor = page.nextCursor ?? '';
    } while (cursor);
    expect(seen).toHaveLength(23);
    expect(new Set(seen).size).toBe(23);
    const secret = (await D('POST', '/posts', { bodyText: 'শুধু অনুসারী', audience: 'FOLLOWERS' })).data.id;
    expect((await X('GET', `/posts/${secret}`)).status).toBe(404);
    expect((await X('POST', `/posts/${secret}/reactions`)).status).toBe(404);
    await R('POST', `/profile/${doctor}/follow`);
    expect((await R('GET', `/posts/${secret}`)).status).toBe(200);
  });
  it('home mixes sections with real cards into the feed', async () => {
    const home = (await F('GET', '/home?limit=6')).data;
    const sections = home.items.filter((i: { type: string }) => i.type === 'section').map((i: { section: { key: string; items: unknown[] } }) => i.section);
    expect(home.items.slice(0, 3).map((i: { type: string }) => i.type)).toEqual(['post', 'post', 'section']);
    expect(sections.find((x: { key: string }) => x.key === 'doctors').items[0]).toMatchObject({ target: { type: 'PROFILE' } });
    expect(sections.some((x: { key: string }) => x.key === 'technicians')).toBe(false); // no farm, not in that audience
  });
  it('schedules, reschedules, cancels and publishes when due', async () => {
    const at = new Date(Date.now() + 3_600_000).toISOString();
    expect((await F('POST', '/posts', { bodyText: 'x', scheduledAt: '2020-01-01T00:00:00Z' })).status).toBe(422);
    const p = (await F('POST', '/posts', { bodyText: 'পরে যাবে', scheduledAt: at })).data;
    expect(p.status).toBe('SCHEDULED');
    expect((await R('GET', `/posts/${p.id}`)).status).toBe(404);
    const { publishDue } = await import('./posts.service.js');
    await publishDue(new Date());
    expect((await F('GET', `/posts/${p.id}`)).data.status).toBe('SCHEDULED');
    await Promise.all([publishDue(new Date(Date.now() + 7_200_000)), publishDue(new Date(Date.now() + 7_200_000))]);
    expect((await R('GET', `/posts/${p.id}`)).data.status).toBe('PUBLISHED');
    await settle();
    expect(await prisma.communityNotification.count({ where: { type: 'POST_PUBLISHED', groupKey: `POST_PUBLISHED:${p.id}` } })).toBe(1);
  });

  let chat = '';
  it('only the two people in a conversation can read or write it', async () => {
    chat = (await F('POST', '/messages/conversations', { userId: doctor })).data.id;
    expect((await F('POST', '/messages/conversations', { userId: doctor })).data.id).toBe(chat);
    expect((await X('POST', `/messages/conversations/${chat}/messages`, { bodyText: 'আমি কে', clientMessageId: 'z' })).status).toBe(404);
    expect((await X('GET', `/messages/conversations/${chat}/messages`)).status).toBe(404);
    const m = { bodyText: 'গাভী ৫ লিটার দুধ দেয়', clientMessageId: 'm1' };
    const [a, b] = await Promise.all([F('POST', `/messages/conversations/${chat}/messages`, m), F('POST', `/messages/conversations/${chat}/messages`, m)]);
    expect(a.data.id).toBe(b.data.id);
    expect(a.data.bodyText).toBe(m.bodyText); // Bengali digits are stored as written
    const box = (await D('GET', '/messages/conversations')).data[0];
    expect(box).toMatchObject({ peerName: 'নাম farmer', unreadCount: 1 });
    await D('POST', `/messages/conversations/${chat}/read`);
    expect((await F('GET', `/messages/conversations/${chat}/messages`)).data[0].status).toBe('READ');
    await settle();
    const notice = await prisma.communityNotification.findFirst({ where: { recipientId: doctor, type: 'MESSAGE' } });
    expect(JSON.stringify(notice)).not.toContain('লিটার');
  });
  it('a doctor can stop incoming messages; a farmer has no such switch', async () => {
    expect((await F('PATCH', '/doctor/messaging', { acceptsMessages: false })).status).toBe(403);
    await D('PATCH', '/doctor/messaging', { acceptsMessages: false });
    expect((await R('GET', `/profile/${doctor}`)).data.profile.canMessage).toBe(false);
    expect((await R('POST', '/messages/conversations', { userId: doctor })).error?.code).toBe('MESSAGES_OFF');
    expect((await F('POST', `/messages/conversations/${chat}/messages`, { bodyText: 'আছেন?', clientMessageId: 'm2' })).error?.code).toBe('MESSAGES_OFF');
    expect((await F('GET', `/messages/conversations/${chat}/messages`)).data).toHaveLength(1);
    await D('PATCH', '/doctor/messaging', { acceptsMessages: true });
  });
  it('"delete for me" hides only my side and a new message brings the chat back', async () => {
    await F('POST', `/messages/conversations/${chat}/hide`);
    expect((await F('GET', '/messages/conversations')).data).toHaveLength(0);
    expect((await D('GET', `/messages/conversations/${chat}/messages`)).data).toHaveLength(1);
    await D('POST', `/messages/conversations/${chat}/messages`, { bodyText: 'কেমন আছেন', clientMessageId: 'd1' });
    expect((await F('GET', `/messages/conversations/${chat}/messages`)).data.map((m: { bodyText: string }) => m.bodyText)).toEqual(['কেমন আছেন']);
  });
  it('blocking hides both people from each other and closes the chat', async () => {
    const own = (await X('POST', '/posts', { bodyText: 'অপরিচিতের পোস্ট' })).data.id;
    await R('POST', `/profile/${stranger}/block`);
    expect((await R('GET', `/posts/${own}`)).status).toBe(404);
    expect((await X('GET', `/profile/${friend}`)).status).toBe(404);
    expect((await X('POST', '/messages/conversations', { userId: friend })).status).toBe(403);
    await R('DELETE', `/profile/${stranger}/block`);
    expect((await R('GET', `/posts/${own}`)).status).toBe(200);
  });

  let course = '';
  let free = '';
  let paid = '';
  const video = async (id: string, status = 'READY') => prisma.mediaAsset.create({ data: { id, kind: 'VIDEO', status: status as 'READY', purpose: 'EDUCATIONAL_CONTENT', ownerUserId: doctor, uploadedByUserId: doctor, displayName: 'v', mimeType: 'video/mp4', sizeBytes: 10n, originalKey: `media/${id}/original/source.mp4`, durationMs: 600_000 } });
  it('only a verified doctor builds a course, and staff review it before sale', async () => {
    const fields = { title: 'বাছুর পালন', description: 'শুরু থেকে শেষ', priceBdt: 500 };
    expect((await F('POST', '/courses', fields)).status).toBe(403);
    course = (await D('POST', '/courses', fields)).data.id;
    expect((await D('POST', `/courses/${course}/submit`)).status).toBe(422);
    await Promise.all([video(`${s}-v1`), video(`${s}-v2`)]);
    await D('POST', `/courses/${course}/lessons`, { title: 'পরিচিতি', isFree: true, mediaAssetId: `${s}-v1` });
    const c = (await D('POST', `/courses/${course}/lessons`, { title: 'খাদ্য', mediaAssetId: `${s}-v2` })).data;
    [free, paid] = c.lessons.map((l: { id: string }) => l.id) as [string, string];
    expect((await F('PUT', `/courses/${course}`, { priceBdt: 1 })).status).toBe(404);
    expect((await F('GET', `/courses/${course}`)).status).toBe(404);
    expect((await D('POST', `/courses/${course}/submit`)).data.status).toBe('REVIEW');
    expect((await D('PUT', `/courses/${course}`, { priceBdt: 1 })).status).toBe(409);
    expect((await admin('POST', `/courses/${course}/review`, { decision: 'APPROVE' }, doctor)).status).toBe(403);
    expect((await admin('POST', `/courses/${course}/review`, { decision: 'APPROVE' })).status).toBe(200);
    expect((await F('GET', `/courses/${course}`)).data).toMatchObject({ status: 'PUBLISHED', locked: true, freeLessonCount: 1, lessonCount: 2 });
  });
  it('a paid lesson cannot be opened, and its file is not named, before buying', async () => {
    const view = (await F('GET', `/courses/${course}`)).data;
    expect(JSON.stringify(view)).not.toContain(`${s}-v2`);
    expect((await F('GET', `/courses/${course}/lessons/${free}/playback`)).data.playlistUrl).toContain('/master.m3u8?pt=');
    expect((await F('GET', `/courses/${course}/lessons/${paid}/playback`)).error?.code).toBe('COURSE_LOCKED');
    expect((await F('POST', `/courses/${course}/lessons/${paid}/progress`, { seconds: 5 })).status).toBe(403);
    expect((await F('POST', `/courses/${course}/entitlement`)).status).toBe(404); // the old free-access hole
  });
  let order = '';
  it('grants access once, only after the gateway confirms, with the split frozen', async () => {
    const start = (await F('POST', `/courses/${course}/purchase`)).data;
    order = start.orderId;
    expect(start.redirectUrl).toContain('fake-gateway');
    expect((await F('GET', `/courses/${course}/lessons/${paid}/playback`)).status).toBe(403);
    expect((await X('POST', `/courses/orders/${order}/verify`)).status).toBe(404);
    await admin('PUT', '/revenue-split', { doctorPercent: 70, reason: 'পরীক্ষা' });
    const done = await Promise.all([1, 2, 3].map(() => F('POST', `/courses/orders/${order}/verify`)));
    expect(done.every((d) => d.data.status === 'PAID' && d.data.owned)).toBe(true);
    const row = await prisma.communityCourseOrder.findUniqueOrThrow({ where: { id: order } });
    expect(row).toMatchObject({ amountBdt: 500, doctorShareBdt: 300, platformShareBdt: 200, doctorPercent: 60 });
    expect((await F('GET', `/courses/${course}/lessons/${paid}/playback`)).status).toBe(200);
    expect((await F('POST', `/courses/${course}/purchase`)).data.status).toBe('OWNED');
    await settle();
    expect(await prisma.communityNotification.count({ where: { recipientId: doctor, type: 'COURSE_SOLD' } })).toBe(1);
    expect((await D('GET', '/doctor/earnings')).data).toMatchObject({ totalSales: 1, totalShareBdt: 300 });
  });
  it('a second payment for the same course is flagged and refunding it keeps the first purchase', async () => {
    const extra = await prisma.communityCourseOrder.create({ data: { userId: farmer, courseId: course, amountBdt: 500, netBdt: 500, doctorPercent: 60, platformPercent: 40, doctorShareBdt: 300, platformShareBdt: 200, gatewayRef: `${s}-dup` } });
    await (gateway.current as { initialize: (i: object) => Promise<unknown> }).initialize({ merchantTransactionId: `${s}-dup`, amountPoisha: 50_000n, currency: 'BDT' });
    await F('POST', `/courses/orders/${extra.id}/verify`);
    expect((await admin('GET', '/orders?attention=true')).data.rows.map((r: { id: string }) => r.id)).toContain(extra.id);
    expect((await admin('POST', `/orders/${extra.id}/refund`, { reason: 'দুইবার পরিশোধ' })).data.status).toBe('REFUNDED');
    expect((await F('GET', `/courses/${course}`)).data.owned).toBe(true);
  });
  it('a wrong amount from the gateway never opens a course', async () => {
    const bad = await prisma.communityCourseOrder.create({ data: { userId: friend, courseId: course, amountBdt: 500, netBdt: 500, doctorPercent: 60, platformPercent: 40, doctorShareBdt: 300, platformShareBdt: 200, gatewayRef: `${s}-bad` } });
    await (gateway.current as { initialize: (i: object) => Promise<unknown> }).initialize({ merchantTransactionId: `${s}-bad`, amountPoisha: 100n, currency: 'BDT' });
    expect((await R('POST', `/courses/orders/${bad.id}/verify`)).data).toMatchObject({ status: 'FAILED', owned: false });
  });
  it('a changed lesson on a published course waits for review', async () => {
    await video(`${s}-v3`);
    await D('POST', `/courses/${course}/lessons`, { title: 'নতুন পাঠ', mediaAssetId: `${s}-v3` });
    expect((await F('GET', `/courses/${course}`)).data.lessonCount).toBe(2);
    expect((await admin('GET', '/courses?queue=true')).data.rows[0]).toMatchObject({ id: course, pendingLessons: 1 });
    await admin('POST', `/courses/${course}/review`, { decision: 'APPROVE' });
    expect((await F('GET', `/courses/${course}`)).data.lessonCount).toBe(3);
  });
  it('refund happens once, returns the full price and closes the course', async () => {
    const both = await Promise.all([1, 2].map(() => admin('POST', `/orders/${order}/refund`, { reason: 'গ্রাহকের অনুরোধ' })));
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(both.find((r) => r.status === 200)?.data.amountBdt).toBe(500);
    expect((await F('GET', `/courses/${course}/lessons/${paid}/playback`)).status).toBe(403);
  });

  it('a post video waits until it can play; a failed one goes back to drafts', async () => {
    const { syncVideoStatus } = await import('./media.service.js');
    const { publishDue } = await import('./posts.service.js');
    await prisma.mediaAsset.update({ where: { id: (await video(`${s}-p1`, 'PROCESSING')).id }, data: { durationMs: 30_000 } });
    const p = (await D('POST', '/posts', { bodyText: 'ভিডিও', mediaAssetIds: [`${s}-p1`] })).data;
    expect(p).toMatchObject({ kind: 'VIDEO', status: 'SCHEDULED' });
    expect((await F('POST', '/posts', { bodyText: 'চুরি', mediaAssetIds: [`${s}-p1`] })).status).toBe(422);
    await publishDue(new Date(Date.now() + 1000));
    expect((await D('GET', `/posts/${p.id}`)).data.status).toBe('SCHEDULED');
    await prisma.mediaAsset.update({ where: { id: `${s}-p1` }, data: { status: 'READY' } });
    await syncVideoStatus();
    await publishDue(new Date(Date.now() + 1000));
    const live = (await F('GET', `/posts/${p.id}`)).data;
    expect(live.status).toBe('PUBLISHED');
    expect(live.media[0]).toMatchObject({ kind: 'VIDEO', status: 'READY', durationSec: 30 });
    expect((await fetch(`${base}/c/media/${s}-p1/master.m3u8?pt=wrong`)).status).toBe(404);
  });
  it('takes photos from both upload routes, but only the owner’s', async () => {
    const file = (n: string) => prisma.uploadedFile.create({ data: { id: `${s}-${n}`, ownerUserId: doctor, bucket: 'b', storageKey: `${s}/${n}`, originalName: 'a.jpg', mimeType: 'image/jpeg', sizeBytes: 10, fileCategory: 'GENERAL_MEDIA', status: 'ACTIVE' } });
    await Promise.all([file('f1'), file('f2')]);
    await prisma.mediaAsset.create({ data: { id: `${s}-m2`, kind: 'IMAGE', status: 'UPLOADED', purpose: 'GENERAL_MEDIA', ownerUserId: doctor, uploadedByUserId: doctor, displayName: 'a', mimeType: 'image/jpeg', sizeBytes: 10n, originalKey: `media/${s}-m2/original/source.jpg`, uploadedFileId: `${s}-f2` } });
    const p = (await D('POST', '/posts', { mediaAssetIds: [`${s}-f1`, `${s}-m2`] })).data;
    expect(p).toMatchObject({ kind: 'IMAGE', status: 'PUBLISHED' });
    expect(p.media.map((m: { mediaAssetId: string }) => m.mediaAssetId)).toEqual([`${s}-f1`, `${s}-f2`]);
    expect((await F('POST', '/posts', { mediaAssetIds: [`${s}-m2`] })).status).toBe(422);
  });
  it('three separate reports hide a post, and staff can restore it with a reason', async () => {
    const bad = (await D('POST', '/posts', { bodyText: 'বিতর্কিত' })).data.id;
    for (const who of [F, F, R]) await who('POST', '/reports', { targetType: 'POST', targetId: bad, reasonCode: 'SPAM' });
    expect((await X('GET', `/posts/${bad}`)).status).toBe(200);
    await X('POST', '/reports', { targetType: 'POST', targetId: bad, reasonCode: 'SPAM' });
    expect((await F('GET', `/posts/${bad}`)).status).toBe(404);
    expect((await D('POST', `/posts/${bad}/publish`)).status).toBe(404);
    expect((await admin('POST', `/posts/${bad}/moderate`, { status: 'PUBLISHED' })).status).toBe(422);
    expect((await admin('POST', `/posts/${bad}/moderate`, { status: 'PUBLISHED', reason: 'ঠিক আছে' })).status).toBe(200);
    expect((await F('GET', `/posts/${bad}`)).status).toBe(200);
    expect(await prisma.adminAuditEvent.count({ where: { action: 'COMMUNITY_POST_MODERATE', targetId: bad } })).toBe(1);
  });
  it('staff read a message only through a report, and every look is logged', async () => {
    const last = (await F('GET', `/messages/conversations/${chat}/messages`)).data.at(-1);
    expect((await X('POST', '/reports/message', { messageId: last.id, reasonCode: 'ABUSE' })).status).toBe(404);
    expect((await F('POST', '/reports/message', { messageId: last.id, reasonCode: 'ABUSE' })).status).toBe(201);
    const list = (await admin('GET', '/message-reports')).data;
    expect(JSON.stringify(list)).not.toContain('কেমন আছেন');
    expect((await admin('GET', `/message-reports/${list.rows[0].id}/message`)).data.messages.some((m: { bodyText: string }) => m.bodyText === 'কেমন আছেন')).toBe(true);
    expect(await prisma.adminAuditEvent.count({ where: { action: 'COMMUNITY_REPORTED_MESSAGE_VIEW', targetId: last.id } })).toBe(1);
  });
  it('deletes no message inside two years, even with a wrong stored date, and none without approval', async () => {
    const old = (n: string, createdAt: string, purgeEligibleAt: string) => prisma.communityMessage.create({ data: { conversationId: chat, senderId: farmer, clientMessageId: n, bodyText: n, createdAt: new Date(createdAt), purgeEligibleAt: new Date(purgeEligibleAt) } });
    await old('ancient', '2023-01-01', '2025-01-01');
    await old('wrong-date', '2026-06-01', '2026-06-02');
    const batch = (await admin('POST', '/purge-requests', {})).data.batch;
    expect(batch.messageCount).toBe(1);
    expect(await prisma.communityMessage.count({ where: { clientMessageId: 'ancient' } })).toBe(1);
    expect((await admin('POST', `/purge-requests/${batch.id}/approve`, {})).data.deleted).toBe(1);
    expect((await admin('POST', `/purge-requests/${batch.id}/approve`, {})).status).toBe(409);
    expect(await prisma.communityMessage.count({ where: { clientMessageId: 'wrong-date' } })).toBe(1);
  });
  it('home control saves order, count, audience and rhythm together, or nothing', async () => {
    const now = (await admin('GET', '/home-sections')).data;
    const next = [...now.sections].reverse();
    expect((await admin('PUT', '/home-sections', { sections: next.map((x: object, i: number) => (i === 2 ? { ...x, itemCount: 99 } : x)) })).status).toBe(422);
    expect((await admin('GET', '/home-sections')).data.sections[0].id).toBe(now.sections[0].id);
    const saved = (await admin('PUT', '/home-sections', { sections: next, rule: { everyN: 4, startAfter: 1 } })).data;
    expect(saved.sections[0].id).toBe(next[0].id);
    expect(saved.rule).toEqual({ everyN: 4, startAfter: 1 });
  });
  it('storage tiering deletes nothing until it is switched on, then only high renditions and old originals', async () => {
    const { runStorageTiering } = await import('./storage-tier.service.js');
    const id = `${s}-p1`;
    const master = '#EXTM3U\n#EXT-X-STREAM-INF:B=1\n240p/index.m3u8\n#EXT-X-STREAM-INF:B=2\n720p/index.m3u8\n';
    const files = new Map([[`media/${id}/hls/master.m3u8`, master], ...['240p', '360p', '480p', '720p'].map((r) => [`media/${id}/hls/${r}/seg_00000.ts`, 'x'] as const), [`media/${id}/original/source.mp4`, 'x']]);
    const storage = {
      createMultipartUpload: () => 0, signUploadPart: () => 0, completeMultipartUpload: () => 0, getObjectRange: () => 0, listKeys: async (p: string) => [...files.keys()].filter((k) => k.startsWith(p)),
      deleteObjects: async (keys: string[]) => keys.filter((k) => files.delete(k)).length,
      getObjectStream: async (k: string) => [Buffer.from(files.get(k) ?? '#EXTM3U\n')],
      putObject: async (i: { key: string; body: Buffer }) => void files.set(i.key, i.body.toString()),
    } as never;
    const later = new Date(Date.now() + 70 * 86_400_000);
    await runStorageTiering(later, storage);
    expect(files.size).toBe(6);
    await admin('PUT', '/settings', { mediaTieringEnabled: true });
    await runStorageTiering(later, storage);
    expect([...files.keys()].filter((k) => k.includes(id)).sort()).toEqual([`media/${id}/hls/240p/seg_00000.ts`, `media/${id}/hls/360p/seg_00000.ts`, `media/${id}/hls/master.m3u8`]);
    expect(files.get(`media/${id}/hls/master.m3u8`)).not.toContain('720p');
    expect(await prisma.communityMediaAsset.findUnique({ where: { id } })).toMatchObject({ tier: 'LOW' });
    await admin('PUT', '/settings', { mediaTieringEnabled: false });
  });
  it.runIf(process.env['COMMUNITY_TEST_REDIS_URL'])('with Redis a busy post is written once per flush and loses nothing', async () => {
    const { createRedisClient } = await import('../../infra/redis/redis.client.js');
    const u = new URL(process.env['COMMUNITY_TEST_REDIS_URL'] ?? '');
    createRedisClient({ config: { nodeEnv: 'test', redis: { enabled: true, url: u.href, host: u.hostname, port: Number(u.port), prefix: `${s}:` } } as never });
    const { flushCounters } = await import('./posts.service.js');
    await Promise.all([F, X, D].map((who) => who('POST', `/posts/${postId}/reactions`, { active: true })));
    expect((await prisma.communityPost.findUniqueOrThrow({ where: { id: postId } })).likeCount).toBe(1);
    expect(await flushCounters()).toBe(1);
    expect((await prisma.communityPost.findUniqueOrThrow({ where: { id: postId } })).likeCount).toBe(4);
    expect(await flushCounters()).toBe(0);
  });
  it('staff can stop one member for a while, and the member is told how long but never why', async () => {
    const adminId = `${s}-admin`;
    expect((await admin('POST', `/members/${stranger}/restrict`, { kind: 'COMMENT', days: 3 })).status).toBe(422);
    expect((await admin('POST', `/members/${stranger}/restrict`, { kind: 'NOPE', days: 3, reason: 'পরীক্ষা' })).status).toBe(422);
    expect((await admin('POST', `/members/${stranger}/restrict`, { kind: 'COMMENT', days: 400, reason: 'পরীক্ষা' })).status).toBe(422);
    expect((await admin('POST', `/members/${adminId}/restrict`, { kind: 'ALL', forever: true, reason: 'নিজেকে' })).status).toBe(422);
    expect((await admin('POST', '/members/no-such-member/restrict', { kind: 'ALL', forever: true, reason: 'পরীক্ষা' })).status).toBe(404);
    const made = await admin('POST', `/members/${stranger}/restrict`, { kind: 'COMMENT', days: 3, reason: 'বারবার বিরক্ত করছেন' });
    expect(made.status).toBe(200);
    expect((await admin('POST', `/members/${stranger}/restrict`, { kind: 'COMMENT', days: 1, reason: 'আবার' })).status).toBe(409);
    const blocked = await X('POST', `/posts/${postId}/comments`, { bodyText: 'আমি লিখতে চাই', clientCommentId: 'r1' });
    expect(blocked.status).toBe(403);
    expect(blocked.error?.message).toContain('পর্যন্ত বন্ধ');
    expect(JSON.stringify(blocked)).not.toContain('বিরক্ত');
    expect((await X('POST', '/posts', { bodyText: 'পোস্ট করা চলে', clientPostId: 'r2' })).status).toBe(201);
    const listed = (await admin('GET', '/members?restricted=true')).data;
    expect(listed.rows.map((r: { userId: string }) => r.userId)).toEqual([stranger]);
    expect(listed.rows[0].restrictions[0]).toMatchObject({ kind: 'COMMENT' });
    expect(JSON.stringify(listed)).not.toMatch(/phone|email|passwordHash/);
    expect((await admin('GET', `/members?q=${encodeURIComponent(stranger)}`)).data.rows[0]).toMatchObject({ userId: stranger, role: 'CUSTOMER' });
    expect((await admin('GET', `/members/${stranger}`)).data.history[0]).toMatchObject({ kind: 'COMMENT', active: true });
    expect((await admin('POST', `/restrictions/${made.data.id}/lift`, { reason: 'ভুল বোঝাবুঝি' })).status).toBe(200);
    expect((await admin('POST', `/restrictions/${made.data.id}/lift`, {})).status).toBe(409);
    expect((await X('POST', `/posts/${postId}/comments`, { bodyText: 'এখন লিখতে পারছি', clientCommentId: 'r3' })).status).toBe(201);
    // A restriction whose time has passed stops counting without anyone lifting it.
    await prisma.communityRestriction.create({ data: { userId: stranger, kind: 'ALL', reason: 'পুরনো', createdBy: adminId, expiresAt: new Date(Date.now() - 1000) } });
    expect((await X('POST', `/posts/${postId}/comments`, { bodyText: 'মেয়াদ শেষ', clientCommentId: 'r4' })).status).toBe(201);
    // Until staff lift it, and it covers messages too.
    const forever = await admin('POST', `/members/${friend}/restrict`, { kind: 'MESSAGE', forever: true, reason: 'অনুরোধ ছাড়া বার্তা' });
    expect(forever.data.expiresAt).toBeNull();
    expect((await R('POST', '/messages/conversations', { userId: doctor })).status).toBe(403);
    expect((await R('POST', `/posts/${postId}/comments`, { bodyText: 'মন্তব্য চলে', clientCommentId: 'r5' })).status).toBe(201);
    await admin('POST', `/restrictions/${forever.data.id}/lift`, { reason: 'শেষ' });
  });
  it('before the restrictions table exists, members keep working and the overview says so instead of failing', async () => {
    await prisma.$executeRawUnsafe('ALTER TABLE community_restrictions RENAME TO community_restrictions_off');
    try {
      expect((await X('POST', `/posts/${postId}/comments`, { bodyText: 'টেবিল ছাড়াও চলে', clientCommentId: 'nt1' })).status).toBe(201);
      const overview = await admin('GET', '/overview');
      expect(overview.status).toBe(200);
      expect(overview.data.restrictions).toBeNull();
    } finally {
      await prisma.$executeRawUnsafe('ALTER TABLE community_restrictions_off RENAME TO community_restrictions');
    }
    expect((await admin('GET', '/overview')).data.restrictions).toEqual(expect.any(Number));
  });
  it('emergency switches stop one thing for everybody, instantly, and switch back', async () => {
    const off = async (key: string, probe: () => Promise<Reply>) => {
      expect((await admin('PUT', '/settings', { [key]: false })).status, key).toBe(200);
      const refused = await probe();
      expect(refused.status, key).toBe(403);
      expect((await admin('GET', '/overview')).data.switches).toBeTruthy();
      expect((await admin('PUT', '/settings', { [key]: true })).status, key).toBe(200);
    };
    await off('postingEnabled', () => F('POST', '/posts', { bodyText: 'বন্ধের সময় পোস্ট', clientPostId: 'sw1' }));
    await off('commentsEnabled', () => F('POST', `/posts/${postId}/comments`, { bodyText: 'বন্ধের সময় মন্তব্য', clientCommentId: 'sw2' }));
    await off('messagingEnabled', () => X('POST', '/messages/conversations', { userId: friend }));
    expect((await F('POST', '/posts', { bodyText: 'আবার চালু', clientPostId: 'sw4' })).status).toBe(201);
    expect((await admin('GET', '/overview')).data.switches).toEqual({ posting: true, comments: true, messaging: true, courseSales: true });
  });
  it('the audit log lists staff decisions only, newest first, and can be filtered', async () => {
    const all = (await admin('GET', '/audit')).data;
    expect(all.total).toBeGreaterThan(0);
    expect(all.rows[0]).toHaveProperty('actorName');
    expect(all.actions).toContain('MEMBER_RESTRICT');
    const only = (await admin('GET', '/audit?action=MEMBER_RESTRICT')).data;
    expect(only.rows.length).toBeGreaterThan(0);
    expect(only.rows.every((r: { action: string }) => r.action === 'MEMBER_RESTRICT')).toBe(true);
    expect((await admin('GET', '/audit?from=2999-01-01')).data.total).toBe(0);
    expect((await send('/a/audit', 'GET', {})).status).toBe(401);
  });
  it('settings refuse nonsense and never let retention fall under two years', async () => {
    expect((await admin('PUT', '/settings', { messageRetentionDays: 30 })).status).toBe(422);
    expect((await admin('PUT', '/settings', { unknown: 1 })).status).toBe(422);
    expect((await admin('PUT', '/revenue-split', { doctorPercent: 130, reason: 'xxx' })).status).toBe(422);
  });
  it('every admin list and search answers', async () => {
    for (const p of ['/overview', '/posts?reported=true', '/posts?q=ভিডিও', '/reports', '/courses', '/orders', '/purge-requests', '/settings', '/members', '/audit']) expect((await admin('GET', p)).status, p).toBe(200);
    const found = (await F('GET', `/search?q=${encodeURIComponent('পরীক্ষা')}`)).data;
    expect(found.profiles[0]).toMatchObject({ isDoctor: true });
    expect(JSON.stringify(found)).not.toMatch(/phone|email|passwordHash/);
    const { recountCounters } = await import('./posts.service.js');
    await recountCounters();
    const real = await prisma.communityReaction.count({ where: { postId } });
    expect((await R('GET', `/posts/${postId}`)).data).toMatchObject({ likeCount: real, commentCount: 7 });
  });
});
