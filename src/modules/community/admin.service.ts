
import { conflict, db, invalid, notFound, str, type Json } from './community.shared.js';
import { mediaView } from './media.service.js';
import { notify } from './notifications.service.js';
import { peopleByIds } from './people.service.js';
import type { Prisma } from '../../generated/prisma/index.js';

export interface AdminActor { id: string; role: string }
export const PAGE_SIZE = 25;
export interface Page { rows: Json[]; total: number; page: number; pageSize: number }
const pageOf = (query: Json): number => Math.max(0, Math.min(10_000, Math.floor(Number(query['page']) || 0)));
const pick = <T extends string>(value: unknown, options: readonly T[]): T | undefined => options.find((o) => o === value);

export async function audit(actor: AdminActor, action: string, targetType: string, targetId: string | null, extra: { reason?: string; before?: unknown; after?: unknown } = {}): Promise<void> {
  const json = (v: unknown): Prisma.InputJsonValue => JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;
  await db().adminAuditEvent.create({
    data: {
      actorUserId: actor.id, actorRole: actor.role, action: `COMMUNITY_${action}`, targetType, targetId, reason: extra.reason || null,
      ...(extra.before === undefined ? {} : { beforeJson: json(extra.before) }), ...(extra.after === undefined ? {} : { afterJson: json(extra.after) }),
    },
  });
}
const nameOf = (people: Awaited<ReturnType<typeof peopleByIds>>, id: string): string => people.get(id)?.name ?? '—';

export async function overview(): Promise<Json> {
  const since = new Date(Date.now() - 7 * 86_400_000);
  const [posts, scheduled, newPosts, comments, openReports, reviewQueue, publishedCourses, messages, purges, videos, sales] = await Promise.all([
    db().communityPost.count({ where: { status: 'PUBLISHED' } }),
    db().communityPost.count({ where: { status: 'SCHEDULED' } }),
    db().communityPost.count({ where: { status: 'PUBLISHED', publishedAt: { gte: since } } }),
    db().communityComment.count({ where: { status: 'PUBLISHED' } }),
    db().communityReport.count({ where: { status: 'OPEN' } }),
    db().communityCourse.count({ where: { OR: [{ status: 'REVIEW' }, { status: 'PUBLISHED', lessons: { some: { reviewStatus: 'PENDING' } } }] } }),
    db().communityCourse.count({ where: { status: 'PUBLISHED' } }),
    db().communityMessage.count({ where: { createdAt: { gte: since } } }),
    db().communityPurgeBatch.count({ where: { status: 'REQUESTED' } }),
    db().communityMediaAsset.groupBy({ by: ['tier'], where: { kind: 'VIDEO' }, _count: { _all: true } }),
    db().communityCourseOrder.aggregate({ where: { status: 'PAID' }, _count: { _all: true }, _sum: { amountBdt: true, doctorShareBdt: true, platformShareBdt: true, gatewayFeeBdt: true } }),
  ]);
  return {
    posts, scheduled, newPosts, comments, openReports, reviewQueue, publishedCourses, messagesThisWeek: messages, purgeRequests: purges,
    videoTiers: Object.fromEntries(videos.map((v) => [v.tier, v._count._all])),
    sales: { count: sales._count._all, grossBdt: sales._sum.amountBdt ?? 0, doctorBdt: sales._sum.doctorShareBdt ?? 0, platformBdt: sales._sum.platformShareBdt ?? 0, feeBdt: sales._sum.gatewayFeeBdt ?? 0 },
  };
}

export async function listPosts(query: Json): Promise<Page> {
  const page = pageOf(query);
  const status = pick(query['status'], ['DRAFT', 'SCHEDULED', 'PUBLISHED', 'REMOVED'] as const);
  const kind = pick(query['kind'], ['TEXT', 'IMAGE', 'VIDEO'] as const);
  const q = str(query['q'], 80);
  const reportedIds = query['reported'] === 'true'
    ? (await db().communityReport.findMany({ where: { targetType: 'POST', status: 'OPEN' }, select: { targetId: true }, distinct: ['targetId'], take: 1000 })).map((r) => r.targetId)
    : null;
  // Drafts are private to their author; staff see them only when they ask for that status.
  const where: Prisma.CommunityPostWhereInput = {
    status: status ?? { in: ['PUBLISHED', 'REMOVED', 'SCHEDULED'] }, ...(kind ? { kind } : {}), ...(q ? { bodyText: { contains: q, mode: 'insensitive' } } : {}), ...(reportedIds ? { id: { in: reportedIds } } : {}),
  };
  const [rows, total] = await Promise.all([
    db().communityPost.findMany({ where, include: { media: { include: { mediaAsset: true }, orderBy: { sortOrder: 'asc' } } }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: page * PAGE_SIZE, take: PAGE_SIZE }),
    db().communityPost.count({ where }),
  ]);
  const ids = rows.map((r) => r.id);
  const [people, reports] = await Promise.all([
    peopleByIds(rows.map((r) => r.authorId)),
    db().communityReport.groupBy({ by: ['targetId'], where: { targetType: 'POST', targetId: { in: ids }, status: 'OPEN' }, _count: { _all: true } }),
  ]);
  const open = new Map(reports.map((r) => [r.targetId, r._count._all]));
  return {
    page, total, pageSize: PAGE_SIZE,
    rows: rows.map((r) => ({
      id: r.id, authorId: r.authorId, authorName: nameOf(people, r.authorId), bodyText: r.bodyText, kind: r.kind, status: r.status, removedReason: r.removedReason,
      audience: r.audience, likeCount: r.likeCount, commentCount: r.commentCount, shareCount: r.shareCount, openReports: open.get(r.id) ?? 0,
      createdAt: r.createdAt, publishedAt: r.publishedAt, media: r.media.map(mediaView),
    })),
  };
}
export async function moderatePost(actor: AdminActor, postId: string, body: Json): Promise<Json> {
  const status = pick(body['status'], ['REMOVED', 'PUBLISHED'] as const);
  const reason = str(body['reason'], 500);
  if (!status) throw invalid('সরাবেন না ফিরিয়ে আনবেন, বাছুন।');
  if (reason.length < 3) throw invalid('কারণ লিখুন।');
  const post = await db().communityPost.findUnique({ where: { id: postId } });
  if (!post) throw notFound('পোস্টটি পাওয়া যায়নি।');
  if (status === 'PUBLISHED' && (post.status !== 'REMOVED' || post.removedReason === 'AUTHOR')) throw conflict('লেখক নিজে মুছেছেন বা সরানো হয়নি, এমন পোস্ট ফেরানো যায় না।');
  if (status === 'REMOVED' && post.status === 'REMOVED') throw conflict('পোস্টটি আগেই সরানো হয়েছে।');
  await db().communityPost.update({
    where: { id: postId }, data: status === 'REMOVED' ? { status, removedReason: 'ADMIN', scheduledAt: null } : { status, removedReason: null, publishedAt: post.publishedAt ?? new Date() },
  });
  await db().communityReport.updateMany({
    where: { targetType: 'POST', targetId: postId, status: 'OPEN' }, data: { status: status === 'REMOVED' ? 'ACTIONED' : 'DISMISSED', resolvedBy: actor.id, resolvedAt: new Date(), note: reason },
  });
  await audit(actor, 'POST_MODERATE', 'COMMUNITY_POST', postId, { reason, before: { status: post.status }, after: { status } });
  if (status === 'REMOVED') void notify({ to: post.authorId, type: 'POST_REMOVED', targetId: postId, payload: { postId, note: reason } });
  return { id: postId, status };
}

export async function listReports(query: Json, only?: 'MESSAGE'): Promise<Page> {
  const page = pageOf(query);
  const status = pick(query['status'], ['OPEN', 'REVIEWED', 'ACTIONED', 'DISMISSED'] as const);
  const type = only ?? pick(query['targetType'], ['POST', 'COMMENT', 'PROFILE', 'COURSE'] as const);
  const where: Prisma.CommunityReportWhereInput = { ...(status ? { status } : {}), targetType: type ?? { not: 'MESSAGE' } };
  const [rows, total] = await Promise.all([
    db().communityReport.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: page * PAGE_SIZE, take: PAGE_SIZE }),
    db().communityReport.count({ where }),
  ]);
  const ids = (t: string): string[] => rows.filter((r) => r.targetType === t).map((r) => r.targetId);
  const [posts, comments, courses] = await Promise.all([
    db().communityPost.findMany({ where: { id: { in: ids('POST') } }, select: { id: true, bodyText: true, authorId: true, status: true } }),
    db().communityComment.findMany({ where: { id: { in: ids('COMMENT') } }, select: { id: true, bodyText: true, authorId: true, status: true } }),
    db().communityCourse.findMany({ where: { id: { in: ids('COURSE') } }, select: { id: true, title: true, doctorId: true, status: true } }),
  ]);
  const target = new Map<string, { preview: string; ownerId: string; status: string }>([
    ...posts.map((p) => [p.id, { preview: p.bodyText ?? '(ছবি/ভিডিও)', ownerId: p.authorId, status: p.status }] as const),
    ...comments.map((c) => [c.id, { preview: c.bodyText, ownerId: c.authorId, status: c.status }] as const),
    ...courses.map((c) => [c.id, { preview: c.title, ownerId: c.doctorId, status: c.status }] as const),
    ...ids('PROFILE').map((id) => [id, { preview: '', ownerId: id, status: 'ACTIVE' }] as const),
  ]);
  const people = await peopleByIds([...rows.map((r) => r.reporterId), ...[...target.values()].map((t) => t.ownerId)]);
  return {
    page, total, pageSize: PAGE_SIZE,
    rows: rows.map((r) => {
      const t = target.get(r.targetId);
      return {
        id: r.id, targetType: r.targetType, targetId: r.targetId, reasonCode: r.reasonCode, status: r.status, note: r.note, createdAt: r.createdAt, resolvedAt: r.resolvedAt,
        reporterName: nameOf(people, r.reporterId), ownerName: t ? nameOf(people, t.ownerId) : null, targetStatus: t?.status ?? null,
        // Message text stays closed here; opening it is a separate, logged step.
        preview: r.targetType === 'MESSAGE' ? null : t?.preview.slice(0, 300) ?? '(আর নেই)',
      };
    }),
  };
}
export async function resolveReport(actor: AdminActor, reportId: string, body: Json): Promise<Json> {
  const status = pick(body['status'], ['REVIEWED', 'ACTIONED', 'DISMISSED'] as const);
  const note = str(body['reason'], 500);
  if (!status) throw invalid('সিদ্ধান্ত বাছুন।');
  if (note.length < 3) throw invalid('কারণ লিখুন।');
  const report = await db().communityReport.findUnique({ where: { id: reportId } });
  if (!report) throw notFound('অভিযোগটি পাওয়া যায়নি।');
  await db().communityReport.update({ where: { id: reportId }, data: { status, note, resolvedBy: actor.id, resolvedAt: new Date() } });
  if (status === 'ACTIONED' && report.targetType === 'COMMENT') {
    const done = await db().communityComment.updateMany({ where: { id: report.targetId, status: 'PUBLISHED' }, data: { status: 'REMOVED' } });
    if (done.count) {
      const comment = await db().communityComment.findUniqueOrThrow({ where: { id: report.targetId }, select: { postId: true } });
      await db().communityPost.updateMany({ where: { id: comment.postId, commentCount: { gt: 0 } }, data: { commentCount: { decrement: 1 } } });
    }
  }
  await audit(actor, 'REPORT_RESOLVE', 'COMMUNITY_REPORT', reportId, { reason: note, before: { status: report.status }, after: { status } });
  return { id: reportId, status };
}
/** The only way staff can read message text: a reported message with a little context, every view logged. */
export async function viewReportedMessage(actor: AdminActor, reportId: string): Promise<Json> {
  const report = await db().communityReport.findFirst({ where: { id: reportId, targetType: 'MESSAGE' } });
  const message = report ? await db().communityMessage.findUnique({ where: { id: report.targetId } }) : null;
  if (!report || !message) throw notFound('বার্তাটি আর নেই।');
  await audit(actor, 'REPORTED_MESSAGE_VIEW', 'COMMUNITY_MESSAGE', message.id, { reason: `report:${reportId}` });
  const [before, after] = await Promise.all([
    db().communityMessage.findMany({ where: { conversationId: message.conversationId, createdAt: { lt: message.createdAt } }, orderBy: { createdAt: 'desc' }, take: 3 }),
    db().communityMessage.findMany({ where: { conversationId: message.conversationId, createdAt: { gt: message.createdAt } }, orderBy: { createdAt: 'asc' }, take: 3 }),
  ]);
  const people = await peopleByIds([message, ...before, ...after].map((m) => m.senderId));
  return {
    reportId, reasonCode: report.reasonCode,
    messages: [...before.reverse(), message, ...after].map((m) => ({ id: m.id, senderName: nameOf(people, m.senderId), bodyText: m.bodyText, createdAt: m.createdAt, reported: m.id === message.id })),
  };
}

export async function listCourses(query: Json): Promise<Page> {
  const page = pageOf(query);
  const status = pick(query['status'], ['DRAFT', 'REVIEW', 'PUBLISHED', 'ARCHIVED'] as const);
  const where: Prisma.CommunityCourseWhereInput = query['queue'] === 'true'
    ? { OR: [{ status: 'REVIEW' }, { status: 'PUBLISHED', lessons: { some: { reviewStatus: 'PENDING' } } }] }
    : status ? { status } : { status: { not: 'DRAFT' } };
  const [rows, total] = await Promise.all([
    db().communityCourse.findMany({ where, include: { lessons: { orderBy: { sortOrder: 'asc' } } }, orderBy: { updatedAt: 'desc' }, skip: page * PAGE_SIZE, take: PAGE_SIZE }),
    db().communityCourse.count({ where }),
  ]);
  const [people, sales, assets] = await Promise.all([
    peopleByIds(rows.map((r) => r.doctorId)),
    db().communityCourseOrder.groupBy({ by: ['courseId'], where: { status: 'PAID', courseId: { in: rows.map((r) => r.id) } }, _count: { _all: true }, _sum: { doctorShareBdt: true, platformShareBdt: true } }),
    db().communityMediaAsset.findMany({ where: { id: { in: rows.flatMap((r) => r.lessons.flatMap((l) => l.mediaAssetId ?? [])) } } }),
  ]);
  const sold = new Map(sales.map((s) => [s.courseId, s]));
  const asset = new Map(assets.map((a) => [a.id, a]));
  return {
    page, total, pageSize: PAGE_SIZE,
    rows: rows.map((r) => ({
      id: r.id, title: r.title, description: r.description, doctorId: r.doctorId, doctorName: nameOf(people, r.doctorId), priceBdt: r.priceBdt, status: r.status,
      reviewNote: r.reviewNote, pendingLessons: r.lessons.filter((l) => l.reviewStatus === 'PENDING').length, updatedAt: r.updatedAt, publishedAt: r.publishedAt,
      sales: sold.get(r.id)?._count._all ?? 0, doctorShareBdt: sold.get(r.id)?._sum.doctorShareBdt ?? 0, platformShareBdt: sold.get(r.id)?._sum.platformShareBdt ?? 0,
      lessons: r.lessons.map((l) => {
        const a = l.mediaAssetId ? asset.get(l.mediaAssetId) : undefined;
        // The reviewer has to be able to watch the lesson before deciding.
        return { id: l.id, title: l.title, isFree: l.isFree, reviewStatus: l.reviewStatus, video: a ? mediaView({ id: l.id, sortOrder: l.sortOrder, mediaAsset: a }) : null };
      }),
    })),
  };
}
export async function listOrders(query: Json): Promise<Page> {
  const page = pageOf(query);
  const status = pick(query['status'], ['PENDING', 'PAID', 'FAILED', 'REFUNDING', 'REFUNDED'] as const);
  const where: Prisma.CommunityCourseOrderWhereInput = query['attention'] === 'true'
    ? { refundReason: { in: ['DUPLICATE_PAYMENT', 'AMOUNT_MISMATCH'] }, status: { in: ['PAID', 'FAILED'] } }
    : status ? { status } : {};
  const [rows, total] = await Promise.all([
    db().communityCourseOrder.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: page * PAGE_SIZE, take: PAGE_SIZE }),
    db().communityCourseOrder.count({ where }),
  ]);
  const [people, courses] = await Promise.all([
    peopleByIds(rows.map((r) => r.userId)),
    db().communityCourse.findMany({ where: { id: { in: rows.map((r) => r.courseId) } }, select: { id: true, title: true } }),
  ]);
  const title = new Map(courses.map((c) => [c.id, c.title]));
  return { page, total, pageSize: PAGE_SIZE, rows: rows.map((r) => ({ ...r, buyerName: nameOf(people, r.userId), courseTitle: title.get(r.courseId) ?? '—' })) };
}
export async function listPurges(query: Json): Promise<Page> {
  const page = pageOf(query);
  const [rows, total] = await Promise.all([
    db().communityPurgeBatch.findMany({ orderBy: { createdAt: 'desc' }, skip: page * PAGE_SIZE, take: PAGE_SIZE }),
    db().communityPurgeBatch.count(),
  ]);
  return { page, total, pageSize: PAGE_SIZE, rows };
}
export async function revenueHistory(): Promise<Json[]> {
  return db().communityRevenueSetting.findMany({ orderBy: [{ effectiveFrom: 'desc' }, { id: 'desc' }], take: 20 });
}
