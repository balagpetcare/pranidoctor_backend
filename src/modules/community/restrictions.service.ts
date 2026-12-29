import { db, forbidden, invalid, notFound, conflict, str, type Json } from './community.shared.js';
import { getSettings } from './settings.service.js';

/** What a member can be stopped from doing. ALL covers the three together. */
export const RESTRICTION_KINDS = ['POST', 'COMMENT', 'MESSAGE', 'ALL'] as const;
export type RestrictionKind = (typeof RESTRICTION_KINDS)[number];
export type Doing = 'POST' | 'COMMENT' | 'MESSAGE';

const PAGE = 25;

/**
 * True while the restrictions table is not there yet (migration not applied) or the generated client is older than the
 * schema. Members must still be able to post in that window; staff are told through the overview instead.
 */
const notReady = (error: unknown): boolean => (error as { code?: string } | null)?.code === 'P2021' || error instanceof TypeError;
const pageOf = (query: Json): number => Math.max(0, Math.min(10_000, Math.floor(Number(query['page']) || 0)));
const active = (now: Date): { liftedAt: null; OR: ({ expiresAt: null } | { expiresAt: { gt: Date } })[] } => ({ liftedAt: null, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] });
const dayLabel = (date: Date): string => date.toLocaleDateString('bn-BD', { dateStyle: 'medium', timeZone: 'Asia/Dhaka' });

const PLATFORM_OFF: Record<Doing, string> = {
  POST: 'নতুন পোস্ট দেওয়া আপাতত সবার জন্য বন্ধ আছে। একটু পরে আবার চেষ্টা করুন।',
  COMMENT: 'মন্তব্য করা আপাতত সবার জন্য বন্ধ আছে। একটু পরে আবার চেষ্টা করুন।',
  MESSAGE: 'বার্তা পাঠানো আপাতত সবার জন্য বন্ধ আছে। একটু পরে আবার চেষ্টা করুন।',
};
const WORD: Record<Doing, string> = { POST: 'পোস্ট করা', COMMENT: 'মন্তব্য করা', MESSAGE: 'বার্তা পাঠানো' };

/**
 * Called before a member posts, comments or messages. Two reasons to refuse: staff switched the whole feature off,
 * or staff stopped this one member. The member is told how long, never who decided or why.
 */
export async function assertAllowed(userId: string, doing: Doing): Promise<void> {
  const settings = await getSettings();
  const off = doing === 'POST' ? !settings.postingEnabled : doing === 'COMMENT' ? !settings.commentsEnabled : !settings.messagingEnabled;
  if (off) throw forbidden(PLATFORM_OFF[doing]);
  const hit = await db().communityRestriction.findFirst({
    where: { userId, kind: { in: [doing, 'ALL'] }, ...active(new Date()) },
    orderBy: { createdAt: 'desc' },
    select: { expiresAt: true },
  }).catch((error: unknown) => {
    if (notReady(error)) return null;
    throw error;
  });
  if (!hit) return;
  throw forbidden(hit.expiresAt ? `আপনার ${WORD[doing]} ${dayLabel(hit.expiresAt)} পর্যন্ত বন্ধ আছে।` : `আপনার ${WORD[doing]} আপাতত বন্ধ আছে। প্রয়োজনে সহায়তা কেন্দ্রে জানান।`);
}

/** Same check for the course shop: staff can pause every sale without touching the courses. */
export async function assertSalesOpen(): Promise<void> {
  if (!(await getSettings()).courseSalesEnabled) throw forbidden('কোর্স কেনা আপাতত বন্ধ আছে। একটু পরে আবার চেষ্টা করুন।');
}

const roleOf = (u: { doctorProfile: { providerStatus: string } | null; aiTechnicianProfile: { providerStatus: string } | null; role: string }): string =>
  u.role === 'DOCTOR' || u.doctorProfile ? 'DOCTOR' : u.role === 'AI_TECHNICIAN' || u.aiTechnicianProfile ? 'TECHNICIAN' : u.role;
const nameOf = (u: { customerProfile: { displayName: string | null } | null; doctorProfile: { displayName: string | null } | null; aiTechnicianProfile: { displayName: string | null } | null }): string =>
  (u.doctorProfile?.displayName ?? u.aiTechnicianProfile?.displayName ?? u.customerProfile?.displayName ?? '').trim() || '—';
const memberSelect = {
  id: true, role: true, status: true, createdAt: true,
  customerProfile: { select: { displayName: true } },
  doctorProfile: { select: { displayName: true, providerStatus: true } },
  aiTechnicianProfile: { select: { displayName: true, providerStatus: true } },
} as const;

/** Members a moderator can find: by name, or by the exact account id. Phone and e-mail are never shown here. */
export async function listMembers(query: Json): Promise<{ rows: Json[]; total: number; page: number; pageSize: number }> {
  const q = str(query['q'], 80);
  const role = str(query['role'], 20);
  const restrictedOnly = query['restricted'] === 'true';
  const now = new Date();
  const where: Json = { role: { notIn: ['ADMIN', 'SUPER_ADMIN', 'SUPPORT'] }, status: { not: 'DELETED' } };
  const and: Json[] = [];
  if (q) {
    and.push({ OR: [
      { id: q },
      { customerProfile: { is: { displayName: { contains: q, mode: 'insensitive' } } } },
      { doctorProfile: { is: { displayName: { contains: q, mode: 'insensitive' } } } },
      { aiTechnicianProfile: { is: { displayName: { contains: q, mode: 'insensitive' } } } },
    ] });
  }
  if (role === 'DOCTOR' || role === 'AI_TECHNICIAN' || role === 'CUSTOMER') where['role'] = role;
  if (restrictedOnly) {
    const rows = await db().communityRestriction.findMany({ where: active(now), select: { userId: true }, distinct: ['userId'], take: 5000 });
    and.push({ id: { in: rows.map((r) => r.userId) } });
  }
  if (and.length) where['AND'] = and;
  const page = pageOf(query);
  const [total, users] = await Promise.all([
    db().user.count({ where }),
    db().user.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], skip: page * PAGE, take: PAGE, select: memberSelect }),
  ]);
  const ids = users.map((u) => u.id);
  const [posts, limits] = ids.length
    ? await Promise.all([
        db().communityPost.groupBy({ by: ['authorId', 'status'], where: { authorId: { in: ids }, status: { in: ['PUBLISHED', 'REMOVED'] } }, _count: { _all: true } }),
        db().communityRestriction.findMany({ where: { userId: { in: ids }, ...active(now) }, orderBy: { createdAt: 'desc' } }),
      ])
    : [[], []];
  const rows = users.map((u) => ({
    userId: u.id, name: nameOf(u), role: roleOf(u), status: u.status, joinedAt: u.createdAt,
    posts: posts.find((p) => p.authorId === u.id && p.status === 'PUBLISHED')?._count._all ?? 0,
    removedPosts: posts.find((p) => p.authorId === u.id && p.status === 'REMOVED')?._count._all ?? 0,
    restrictions: limits.filter((l) => l.userId === u.id).map((l) => ({ id: l.id, kind: l.kind, reason: l.reason, expiresAt: l.expiresAt, createdAt: l.createdAt })),
  }));
  return { rows, total, page, pageSize: PAGE };
}

export async function memberDetail(userId: string): Promise<Json> {
  const user = await db().user.findFirst({ where: { id: userId, role: { notIn: ['ADMIN', 'SUPER_ADMIN', 'SUPPORT'] } }, select: memberSelect });
  if (!user) throw notFound('সদস্যকে পাওয়া যায়নি।');
  const [history, byStatus, comments, reportsAgainst] = await Promise.all([
    db().communityRestriction.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, take: 30 }),
    db().communityPost.groupBy({ by: ['status'], where: { authorId: userId }, _count: { _all: true } }),
    db().communityComment.count({ where: { authorId: userId } }),
    db().communityReport.count({ where: { targetType: 'PROFILE', targetId: userId } }),
  ]);
  const staff = await db().user.findMany({
    where: { id: { in: [...new Set(history.flatMap((h) => [h.createdBy, h.liftedBy].filter((x): x is string => Boolean(x))))] } },
    select: { id: true, adminProfile: { select: { displayName: true } } },
  });
  const who = (id: string | null): string | null => (id ? staff.find((s) => s.id === id)?.adminProfile?.displayName ?? 'অ্যাডমিন' : null);
  const now = Date.now();
  return {
    userId, name: nameOf(user), role: roleOf(user), status: user.status, joinedAt: user.createdAt, comments, reportsAgainst,
    posts: Object.fromEntries(byStatus.map((b) => [b.status, b._count._all])),
    history: history.map((h) => ({
      id: h.id, kind: h.kind, reason: h.reason, createdAt: h.createdAt, expiresAt: h.expiresAt, liftedAt: h.liftedAt, liftReason: h.liftReason,
      by: who(h.createdBy), liftedBy: who(h.liftedBy), active: !h.liftedAt && (!h.expiresAt || h.expiresAt.getTime() > now),
    })),
  };
}

export async function restrictMember(adminId: string, userId: string, body: Json): Promise<Json> {
  const kind = RESTRICTION_KINDS.find((k) => k === body['kind']);
  if (!kind) throw invalid('কী বন্ধ করবেন তা বাছুন।');
  const reason = str(body['reason'], 500);
  if (reason.length < 3) throw invalid('কারণ লিখুন।');
  const forever = body['forever'] === true;
  const days = Number(body['days']);
  if (!forever && (!Number.isInteger(days) || days < 1 || days > 365)) throw invalid('কত দিনের জন্য তা ১ থেকে ৩৬৫-এর মধ্যে দিন, অথবা "যতদিন না খুলি" বাছুন।');
  if (userId === adminId) throw invalid('নিজের ওপর বিধিনিষেধ দেওয়া যায় না।');
  const user = await db().user.findFirst({ where: { id: userId, role: { notIn: ['ADMIN', 'SUPER_ADMIN', 'SUPPORT'] } }, select: { id: true } });
  if (!user) throw notFound('সদস্যকে পাওয়া যায়নি।');
  const now = new Date();
  const same = await db().communityRestriction.findFirst({ where: { userId, kind, ...active(now) }, select: { id: true } });
  if (same) throw conflict('এই সদস্যের ওপর এটি আগে থেকেই চালু আছে। আগেরটি খুলে নতুন করে দিন।');
  const row = await db().communityRestriction.create({
    data: { userId, kind, reason, createdBy: adminId, expiresAt: forever ? null : new Date(now.getTime() + days * 86_400_000) },
  });
  return { id: row.id, userId, kind, expiresAt: row.expiresAt };
}

export async function liftRestriction(adminId: string, restrictionId: string, reason: string): Promise<Json> {
  const row = await db().communityRestriction.findUnique({ where: { id: restrictionId } });
  if (!row) throw notFound('বিধিনিষেধটি পাওয়া যায়নি।');
  if (row.liftedAt) throw conflict('এটি আগেই খোলা হয়েছে।');
  await db().communityRestriction.update({ where: { id: restrictionId }, data: { liftedAt: new Date(), liftedBy: adminId, liftReason: reason || null } });
  return { id: restrictionId, userId: row.userId, kind: row.kind };
}

/** Null means the restrictions table is not ready yet (apply the latest migration, run `prisma generate`, restart). */
export async function activeRestrictionCount(): Promise<number | null> {
  try {
    return await db().communityRestriction.count({ where: active(new Date()) });
  } catch (error) {
    if (notReady(error)) return null;
    throw error;
  }
}

/** Every community decision staff made, newest first. */
export async function listAudit(query: Json): Promise<{ rows: Json[]; total: number; page: number; pageSize: number; actions: string[] }> {
  const action = str(query['action'], 60).replace(/[^A-Z_]/g, '');
  const actor = str(query['actor'], 60);
  const where: Json = { action: action ? `COMMUNITY_${action}` : { startsWith: 'COMMUNITY_' } };
  if (actor) where['actorUserId'] = actor;
  const created: Json = {};
  const from = new Date(str(query['from'], 30));
  const to = new Date(str(query['to'], 30));
  if (!Number.isNaN(from.getTime())) created['gte'] = from;
  if (!Number.isNaN(to.getTime())) created['lt'] = new Date(to.getTime() + 86_400_000);
  if (Object.keys(created).length) where['createdAt'] = created;
  const page = pageOf(query);
  const [total, events, kinds] = await Promise.all([
    db().adminAuditEvent.count({ where }),
    db().adminAuditEvent.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: page * PAGE, take: PAGE }),
    db().adminAuditEvent.groupBy({ by: ['action'], where: { action: { startsWith: 'COMMUNITY_' } } }),
  ]);
  const staff = await db().user.findMany({ where: { id: { in: [...new Set(events.map((e) => e.actorUserId))] } }, select: { id: true, adminProfile: { select: { displayName: true } } } });
  return {
    rows: events.map((e) => ({
      id: e.id, at: e.createdAt, action: e.action.replace(/^COMMUNITY_/, ''), actorId: e.actorUserId, actorRole: e.actorRole,
      actorName: staff.find((s) => s.id === e.actorUserId)?.adminProfile?.displayName ?? 'অ্যাডমিন',
      targetType: e.targetType.replace(/^COMMUNITY_/, ''), targetId: e.targetId, reason: e.reason, before: e.beforeJson, after: e.afterJson,
    })),
    total, page, pageSize: PAGE, actions: kinds.map((k) => k.action.replace(/^COMMUNITY_/, '')).sort(),
  };
}
