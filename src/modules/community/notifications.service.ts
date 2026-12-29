import { DAY_MS, db, invalid, str, type Json } from './community.shared.js';
import { isBlockedBetween, peopleByIds } from './people.service.js';
import type { Prisma } from '../../generated/prisma/index.js';
import { sendPushToUser } from '../push/fcm.service.js';


export type Scope = 'GENERAL' | 'FARM';
export type NoticeType =
  | 'POST_LIKE' | 'POST_COMMENT' | 'COMMENT_REPLY' | 'FOLLOW' | 'MESSAGE' | 'POST_PUBLISHED' | 'POST_FAILED' | 'POST_REMOVED'
  | 'COURSE_PURCHASED' | 'COURSE_SOLD' | 'COURSE_REVIEWED' | 'COURSE_REFUNDED';
export const NOTICE_TYPES: NoticeType[] = [
  'POST_LIKE', 'POST_COMMENT', 'COMMENT_REPLY', 'FOLLOW', 'MESSAGE', 'POST_PUBLISHED', 'POST_FAILED', 'POST_REMOVED',
  'COURSE_PURCHASED', 'COURSE_SOLD', 'COURSE_REVIEWED', 'COURSE_REFUNDED',
];

/**
 * Farm reminders are written by the vaccination, deworming and breeding modules into the platform inbox.
 * The Farm tab reads those rows; they are never copied and never appear in the General tab or the feed.
 */
export const FARM_EVENTS = [
  'VACCINATION_REMINDER', 'DEWORMING_REMINDER', 'PREGNANCY_CHECK_DUE', 'PREGNANCY_CONFIRMED', 'INSEMINATED', 'HEAT', 'DRY_OFF', 'CALVED',
  'LOW_STOCK', 'TASK_OVERDUE',
];
const farmWhere = (userId: string): Prisma.NotificationWhereInput => ({
  userId,
  OR: FARM_EVENTS.map((event) => ({ metadataJson: { path: ['event'], equals: event } })),
});

const WINDOW_MS = 10 * 60_000;
const PUSH_GAP_MS = 60 * 60_000;
const digits = (n: number): string => String(n).replace(/\d/g, (d) => '০১২৩৪৫৬৭৮৯'[Number(d)]!);

/** 22:00–06:00 in Bangladesh (UTC+6, no daylight saving). */
export function isQuietHour(now: Date): boolean {
  const hour = (now.getUTCHours() + 6) % 24;
  return hour >= 22 || hour < 6;
}

export function noticeText(type: string, actor: string, count: number, extra: Json = {}): string {
  const who = count > 1 ? `${actor} ও আরও ${digits(count - 1)} জন` : actor;
  const title = typeof extra['title'] === 'string' ? `“${extra['title']}”` : 'কোর্সটি';
  switch (type) {
    case 'POST_LIKE': return `${who} আপনার পোস্টে লাইক দিয়েছেন।`;
    case 'POST_COMMENT': return `${who} আপনার পোস্টে মন্তব্য করেছেন।`;
    case 'COMMENT_REPLY': return `${who} আপনার মন্তব্যের উত্তর দিয়েছেন।`;
    case 'FOLLOW': return `${who} আপনাকে অনুসরণ করছেন।`;
    case 'MESSAGE': return `${actor} আপনাকে বার্তা পাঠিয়েছেন।`;
    case 'POST_PUBLISHED': return 'আপনার নির্ধারিত পোস্ট প্রকাশিত হয়েছে।';
    case 'POST_FAILED': return 'ভিডিওটি প্রস্তুত করা যায়নি, তাই পোস্টটি খসড়ায় রাখা হয়েছে।';
    case 'POST_REMOVED': return 'নিয়মের সঙ্গে না মেলায় আপনার একটি পোস্ট সরানো হয়েছে।';
    case 'COURSE_PURCHASED': return `${title} এখন আপনার। সব পাঠ দেখতে পারবেন।`;
    case 'COURSE_SOLD': return `আপনার কোর্স ${title} বিক্রি হয়েছে।`;
    case 'COURSE_REVIEWED': return extra['approved'] === true ? `${title} অনুমোদিত ও প্রকাশিত হয়েছে।` : `${title} সংশোধনের জন্য ফেরত এসেছে।`;
    case 'COURSE_REFUNDED': return `${title}-এর টাকা ফেরত দেওয়া হয়েছে।`;
    default: return 'নতুন নোটিফিকেশন এসেছে।';
  }
}

/** Never throws: a notice must not undo the like, comment or payment it reports. */
export async function notify(input: { to: string; from?: string | null; type: NoticeType; targetId: string; payload?: Json }): Promise<void> {
  try {
    const { to, from, type, targetId } = input;
    if (from && (from === to || (await isBlockedBetween(from, to)))) return;
    const pref = await db().communityNotificationPreference.findUnique({ where: { userId_type: { userId: to, type } } });
    const now = new Date();
    const actorName = from ? (await peopleByIds([from])).get(from)?.name ?? 'একজন' : '';
    const groupKey = `${type}:${targetId}`;
    let pushAllowed = pref?.pushEnabled !== false && !isQuietHour(now);

    if (pref?.inAppEnabled !== false) {
      const open = await db().communityNotification.findFirst({
        where: { recipientId: to, groupKey, readAt: null, updatedAt: { gt: new Date(now.getTime() - WINDOW_MS) } },
        orderBy: { updatedAt: 'desc' },
      });
      const before = (open?.payload ?? {}) as { actorIds?: string[] };
      const known = before.actorIds ?? [];
      const actorIds = from && !known.includes(from) ? [from, ...known].slice(0, 200) : known;
      const payload = { ...input.payload, targetId, actorId: from ?? null, actorName, actorIds } as Prisma.InputJsonObject;
      const count = Math.max(1, actorIds.length);
      if (open?.lastPushedAt && now.getTime() - open.lastPushedAt.getTime() < PUSH_GAP_MS) pushAllowed = false;
      const pushed = pushAllowed ? { lastPushedAt: now } : {};
      if (open) await db().communityNotification.update({ where: { id: open.id }, data: { payload, count, ...pushed } });
      else await db().communityNotification.create({ data: { recipientId: to, scope: 'GENERAL', type, payload, groupKey, count, ...pushed } });
    }
    // The lock screen never shows message text.
    if (pushAllowed) {
      await sendPushToUser(to, { title: 'প্রাণী ডাক্তার', body: type === 'MESSAGE' ? 'নতুন বার্তা' : noticeText(type, actorName, 1, input.payload), data: { type: `community_${type.toLowerCase()}`, targetId } });
    }
  } catch (error) {
    console.error('[community] notification failed', error instanceof Error ? error.message : error);
  }
}

export async function listNotifications(userId: string, scope: Scope, limit: number, before: Date | null): Promise<Json[]> {
  if (scope === 'FARM') {
    const rows = await db().notification.findMany({
      where: { ...farmWhere(userId), ...(before ? { createdAt: { lt: before } } : {}) },
      orderBy: { createdAt: 'desc' }, take: limit,
    });
    return rows.map((r) => ({
      id: r.id, scope, type: str((r.metadataJson as Json | null)?.['event']) || 'FARM', title: r.title, body: r.body,
      payload: r.metadataJson ?? {}, count: 1, readAt: r.readAt, createdAt: r.createdAt,
    }));
  }
  const rows = await db().communityNotification.findMany({
    where: { recipientId: userId, scope: 'GENERAL', ...(before ? { updatedAt: { lt: before } } : {}) },
    orderBy: { updatedAt: 'desc' }, take: limit,
  });
  return rows.map((r) => {
    const { actorIds: _hidden, ...payload } = r.payload as Json;
    return {
      id: r.id, scope, type: r.type, title: noticeText(r.type, str(payload['actorName']), r.count, payload), body: '',
      payload, count: r.count, readAt: r.readAt, createdAt: r.updatedAt,
    };
  });
}

export async function unreadCounts(userId: string): Promise<{ GENERAL: number; FARM: number }> {
  const [general, farm] = await Promise.all([
    db().communityNotification.count({ where: { recipientId: userId, scope: 'GENERAL', readAt: null } }),
    db().notification.count({ where: { ...farmWhere(userId), readAt: null } }),
  ]);
  return { GENERAL: general, FARM: farm };
}

export async function markRead(userId: string, body: Json): Promise<{ updated: number }> {
  const readAt = new Date();
  if (body['all'] === true) {
    if (body['scope'] === 'FARM') return { updated: (await db().notification.updateMany({ where: { ...farmWhere(userId), readAt: null }, data: { readAt } })).count };
    return { updated: (await db().communityNotification.updateMany({ where: { recipientId: userId, readAt: null }, data: { readAt } })).count };
  }
  const raw = body['notificationIds'];
  const ids = Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string').slice(0, 200) : [];
  if (!ids.length) throw invalid('কোন নোটিফিকেশন পড়া হয়েছে তা জানান।');
  const [a, b] = await Promise.all([
    db().communityNotification.updateMany({ where: { id: { in: ids }, recipientId: userId, readAt: null }, data: { readAt } }),
    db().notification.updateMany({ where: { id: { in: ids }, ...farmWhere(userId), readAt: null }, data: { readAt } }),
  ]);
  return { updated: a.count + b.count };
}

export async function getPrefs(userId: string): Promise<Json[]> {
  const rows = new Map((await db().communityNotificationPreference.findMany({ where: { userId } })).map((r) => [r.type, r]));
  return NOTICE_TYPES.map((type) => ({ type, pushEnabled: rows.get(type)?.pushEnabled ?? true, inAppEnabled: rows.get(type)?.inAppEnabled ?? true }));
}
export async function setPref(userId: string, body: Json): Promise<Json> {
  const type = NOTICE_TYPES.find((t) => t === body['type']);
  const { pushEnabled, inAppEnabled } = body;
  if (!type || typeof pushEnabled !== 'boolean' || typeof inAppEnabled !== 'boolean') throw invalid('নোটিফিকেশনের পছন্দ ঠিকভাবে দিন।');
  return db().communityNotificationPreference.upsert({
    where: { userId_type: { userId, type } }, create: { userId, type, pushEnabled, inAppEnabled }, update: { pushEnabled, inAppEnabled },
    select: { type: true, pushEnabled: true, inAppEnabled: true },
  });
}

/** Community notices are kept for 90 days, read or not. */
export async function purgeOldNotifications(now = new Date()): Promise<number> {
  return (await db().communityNotification.deleteMany({ where: { updatedAt: { lt: new Date(now.getTime() - 90 * DAY_MS) } } })).count;
}
