
import { assertNoContact, conflict, db, decodeCursor, encodeCursor, invalid, notFound, str, type Cursor, type Json } from './community.shared.js';
import { claimMedia, mediaView } from './media.service.js';
import { notify } from './notifications.service.js';
import { blockedIds, isBlockedBetween, peopleByIds } from './people.service.js';
import { assertRate } from './rate-limit.js';
import { assertAllowed } from './restrictions.service.js';
import type { Prisma } from '../../generated/prisma/index.js';
import { getRedis, isRedisInitialized } from '../../infra/redis/redis.client.js';

export const POST_TAGS = ['CATTLE', 'GOAT', 'POULTRY', 'DUCK', 'PET', 'FEED', 'GENERAL'] as const;
const MAX_BODY = 2000;
const include = { media: { include: { mediaAsset: true }, orderBy: { sortOrder: 'asc' } } } satisfies Prisma.CommunityPostInclude;
type PostRow = Prisma.CommunityPostGetPayload<{ include: typeof include }>;

const mediaIdsOf = (value: unknown): string[] => (Array.isArray(value) ? value.filter((x): x is string => typeof x === 'string' && x.length <= 64) : []);
const tagsOf = (value: unknown): string[] =>
  Array.isArray(value) ? [...new Set(value.map((v) => String(v).toUpperCase()))].filter((t) => (POST_TAGS as readonly string[]).includes(t)).slice(0, 3) : [];
function scheduleOf(value: unknown): Date | null {
  if (value === undefined || value === null || value === '') return null;
  const at = new Date(str(value, 40));
  if (Number.isNaN(at.valueOf())) throw invalid('পোস্টের সময়টি ঠিক নয়।');
  if (at.getTime() < Date.now() + 30_000) throw invalid('পোস্টের সময় এখনকার পরে হতে হবে।');
  if (at.getTime() > Date.now() + 180 * 86_400_000) throw invalid('সর্বোচ্চ ৬ মাস পরের সময় দেওয়া যায়।');
  return at;
}

/** Turns rows into what the apps draw. Posts of suspended or deleted accounts drop out here. */
export async function presentPosts(rows: PostRow[], viewerId: string): Promise<Json[]> {
  if (!rows.length) return [];
  const [people, likes] = await Promise.all([
    peopleByIds(rows.map((r) => r.authorId)),
    db().communityReaction.findMany({ where: { userId: viewerId, postId: { in: rows.map((r) => r.id) } }, select: { postId: true } }),
  ]);
  const liked = new Set(likes.map((l) => l.postId));
  return rows.flatMap((r) => {
    const author = people.get(r.authorId);
    if (!author) return [];
    return [{
      id: r.id, authorId: r.authorId, authorName: author.name, authorPhotoUrl: author.photoUrl, authorRole: author.role,
      authorIsDoctor: author.isDoctor, authorArea: author.area, bodyText: r.bodyText, kind: r.kind, status: r.status, tags: r.tags,
      scheduledAt: r.scheduledAt, publishedAt: r.publishedAt, createdAt: r.publishedAt ?? r.createdAt, audience: r.audience,
      commentsEnabled: r.commentsEnabled, sharingEnabled: r.sharingEnabled,
      likeCount: Math.max(0, r.likeCount), commentCount: Math.max(0, r.commentCount), shareCount: Math.max(0, r.shareCount),
      liked: liked.has(r.id), mine: r.authorId === viewerId, media: r.media.map(mediaView),
    }];
  });
}

/** What this viewer may read: public posts, follower-only posts of people they follow, and their own. */
async function visibleTo(viewerId: string): Promise<Prisma.CommunityPostWhereInput> {
  const [blocked, follows] = await Promise.all([
    blockedIds(viewerId),
    db().communityFollow.findMany({ where: { followerId: viewerId }, select: { followingId: true }, take: 5000 }),
  ]);
  return {
    status: 'PUBLISHED',
    ...(blocked.length ? { authorId: { notIn: blocked } } : {}),
    OR: [{ audience: 'EVERYONE' }, { authorId: { in: [viewerId, ...follows.map((f) => f.followingId)] } }],
  };
}
async function readablePost(postId: string, viewerId: string): Promise<PostRow> {
  const row = await db().communityPost.findFirst({ where: { AND: [{ id: postId }, await visibleTo(viewerId)] }, include });
  if (!row) throw notFound('পোস্টটি আর নেই।');
  return row;
}

export interface PostPage { posts: Json[]; shown: number; next: Cursor | null }
export async function pagePosts(viewerId: string, cursor: Cursor | null, limit: number, extra: Prisma.CommunityPostWhereInput = {}): Promise<PostPage> {
  const after: Prisma.CommunityPostWhereInput = cursor
    ? { OR: [{ publishedAt: { lt: cursor.t } }, { publishedAt: cursor.t, id: { lt: cursor.i } }] }
    : {};
  const rows = await db().communityPost.findMany({
    where: { AND: [await visibleTo(viewerId), after, extra] }, include, orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }], take: limit + 1,
  });
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  const shown = (cursor?.n ?? 0) + page.length;
  return { posts: await presentPosts(page, viewerId), shown, next: rows.length > limit && last ? { t: last.publishedAt ?? last.createdAt, i: last.id, n: shown } : null };
}
export async function feed(viewerId: string, query: Json, limit: number): Promise<Json> {
  const tag = tagsOf([query['tag']])[0];
  const page = await pagePosts(viewerId, decodeCursor(query['cursor']), limit, tag ? { tags: { has: tag } } : {});
  return { items: page.posts, nextCursor: page.next ? encodeCursor(page.next) : null };
}
export async function getPost(postId: string, viewerId: string): Promise<Json> {
  const own = await db().communityPost.findFirst({ where: { id: postId, authorId: viewerId, status: { not: 'REMOVED' } }, include });
  const [post] = await presentPosts([own ?? (await readablePost(postId, viewerId))], viewerId);
  if (!post) throw notFound('পোস্টটি আর নেই।');
  return post;
}

export async function createPost(authorId: string, body: Json): Promise<Json> {
  const clientPostId = str(body['clientPostId'], 80) || null;
  if (clientPostId) {
    const existing = await db().communityPost.findUnique({ where: { authorId_clientPostId: { authorId, clientPostId } }, include });
    if (existing) return (await presentPosts([existing], authorId))[0] ?? {};
  }
  await assertAllowed(authorId, 'POST');
  await assertRate(authorId, 'post', 10, 10 * 60_000);
  const raw = typeof body['bodyText'] === 'string' ? body['bodyText'].trim() : '';
  if (raw.length > MAX_BODY) throw invalid('পোস্ট সর্বোচ্চ ২০০০ অক্ষরের হতে পারে।');
  const mediaIds = mediaIdsOf(body['mediaAssetIds']);
  if (!raw && !mediaIds.length) throw invalid('কিছু লিখুন, অথবা ছবি বা ভিডিও দিন।');
  const scheduledAt = scheduleOf(body['scheduledAt']);
  if (raw) await assertNoContact(authorId, { post: raw }, 'COMMUNITY_POST');
  const media = await claimMedia(authorId, mediaIds, 'POST');
  const video = media.find((m) => m.kind === 'VIDEO');
  const videoReady = !video || (await db().communityMediaAsset.count({ where: { id: video.id, status: 'READY' } })) > 0;
  const now = new Date();
  // A post whose video is still being prepared waits as "scheduled for now"; the sweeper publishes it once it can play.
  const status = body['draft'] === true ? 'DRAFT' : scheduledAt || !videoReady ? 'SCHEDULED' : 'PUBLISHED';
  const created = await db().communityPost.create({
    data: {
      authorId, clientPostId, bodyText: raw || null, kind: video ? 'VIDEO' : media.length ? 'IMAGE' : 'TEXT', status, tags: tagsOf(body['tags']),
      scheduledAt: status === 'SCHEDULED' ? scheduledAt ?? now : null, publishedAt: status === 'PUBLISHED' ? now : null,
      audience: body['audience'] === 'FOLLOWERS' ? 'FOLLOWERS' : 'EVERYONE',
      commentsEnabled: body['commentsEnabled'] !== false, sharingEnabled: body['sharingEnabled'] !== false,
      media: { create: media.map((m, sortOrder) => ({ mediaAssetId: m.id, kind: m.kind, sortOrder })) },
    },
    include,
  });
  return (await presentPosts([created], authorId))[0] ?? {};
}

export async function updatePost(postId: string, authorId: string, body: Json): Promise<Json> {
  const post = await db().communityPost.findFirst({ where: { id: postId, authorId, status: { not: 'REMOVED' } }, include: { media: true } });
  if (!post) throw notFound('পোস্টটি পাওয়া যায়নি।');
  const data: Prisma.CommunityPostUpdateManyMutationInput = {};
  if (typeof body['bodyText'] === 'string') {
    const text = body['bodyText'].trim();
    if (text.length > MAX_BODY) throw invalid('পোস্ট সর্বোচ্চ ২০০০ অক্ষরের হতে পারে।');
    if (!text && !post.media.length) throw invalid('পোস্ট ফাঁকা রাখা যায় না।');
    if (text) await assertNoContact(authorId, { post: text }, 'COMMUNITY_POST', postId);
    data.bodyText = text || null;
  }
  if (body['audience'] === 'EVERYONE' || body['audience'] === 'FOLLOWERS') data.audience = body['audience'];
  if (typeof body['commentsEnabled'] === 'boolean') data.commentsEnabled = body['commentsEnabled'];
  if (typeof body['sharingEnabled'] === 'boolean') data.sharingEnabled = body['sharingEnabled'];
  if (Array.isArray(body['tags'])) data.tags = tagsOf(body['tags']);
  if (body['scheduledAt'] !== undefined) {
    if (post.status === 'PUBLISHED') throw conflict('প্রকাশিত পোস্টের সময় বদলানো যায় না।');
    const at = scheduleOf(body['scheduledAt']);
    data.scheduledAt = at;
    data.status = at ? 'SCHEDULED' : 'DRAFT';
  }
  if (!Object.keys(data).length) throw invalid('কোনো পরিবর্তন দেওয়া হয়নি।');
  const done = await db().communityPost.updateMany({ where: { id: postId, authorId, status: post.status }, data });
  if (!done.count) throw conflict('পোস্টটি এইমাত্র বদলেছে। আবার খুলে দেখুন।');
  return getPost(postId, authorId);
}

export async function publishNow(postId: string, authorId: string): Promise<Json> {
  const post = await db().communityPost.findFirst({ where: { id: postId, authorId, status: { in: ['DRAFT', 'SCHEDULED'] } }, include });
  if (!post) throw notFound('খসড়া বা নির্ধারিত পোস্টটি পাওয়া যায়নি।');
  const states = post.media.map((m) => m.mediaAsset.status);
  if (states.includes('FAILED')) throw conflict('ভিডিওটি প্রস্তুত করা যায়নি। অন্য ভিডিও দিন।');
  const now = new Date();
  const ready = states.every((s) => s === 'READY');
  await db().communityPost.updateMany({
    where: { id: postId, authorId, status: post.status },
    data: ready ? { status: 'PUBLISHED', publishedAt: now, scheduledAt: null } : { status: 'SCHEDULED', scheduledAt: now },
  });
  return getPost(postId, authorId);
}
export async function cancelSchedule(postId: string, authorId: string): Promise<Json> {
  const done = await db().communityPost.updateMany({ where: { id: postId, authorId, status: 'SCHEDULED' }, data: { status: 'DRAFT', scheduledAt: null } });
  if (!done.count) throw notFound('নির্ধারিত পোস্টটি পাওয়া যায়নি।');
  return getPost(postId, authorId);
}
export async function deletePost(postId: string, authorId: string): Promise<Json> {
  const done = await db().communityPost.updateMany({ where: { id: postId, authorId, status: { not: 'REMOVED' } }, data: { status: 'REMOVED', removedReason: 'AUTHOR', scheduledAt: null } });
  if (!done.count) throw notFound('পোস্টটি পাওয়া যায়নি।');
  return { deleted: true };
}
export async function myPosts(authorId: string, status: unknown, limit: number): Promise<Json> {
  const wanted = (['DRAFT', 'SCHEDULED', 'PUBLISHED'] as const).find((s) => s === status);
  const rows = await db().communityPost.findMany({
    where: { authorId, status: wanted ?? { in: ['DRAFT', 'SCHEDULED', 'PUBLISHED'] } }, include,
    orderBy: wanted === 'SCHEDULED' ? [{ scheduledAt: 'asc' }] : [{ createdAt: 'desc' }, { id: 'desc' }], take: limit,
  });
  return { items: await presentPosts(rows, authorId) };
}

/** Publishes what is due. Conditional updates, so the API and a worker may both run it without posting twice. */
export async function publishDue(now = new Date()): Promise<number> {
  const due = await db().communityPost.findMany({ where: { status: 'SCHEDULED', scheduledAt: { lte: now } }, include, take: 200, orderBy: { scheduledAt: 'asc' } });
  let published = 0;
  for (const post of due) {
    const states = post.media.map((m) => m.mediaAsset.status);
    const where = { id: post.id, status: 'SCHEDULED' as const, scheduledAt: { lte: now } };
    if (states.includes('FAILED')) {
      const done = await db().communityPost.updateMany({ where, data: { status: 'DRAFT', scheduledAt: null } });
      if (done.count) await notify({ to: post.authorId, type: 'POST_FAILED', targetId: post.id });
    } else if (states.every((s) => s === 'READY')) {
      const done = await db().communityPost.updateMany({ where, data: { status: 'PUBLISHED', publishedAt: now, scheduledAt: null } });
      if (done.count) {
        published += 1;
        await notify({ to: post.authorId, type: 'POST_PUBLISHED', targetId: post.id });
      }
    }
  }
  return published;
}

// ── Likes, comments, shares ────────────────────────────────────────────────

type Counter = 'likeCount' | 'commentCount' | 'shareCount';
const DIRTY = 'community:counters:dirty';
/** With Redis a busy post is written once per flush; without it the row is updated directly. */
async function bump(postId: string, field: Counter, by: 1 | -1): Promise<void> {
  if (isRedisInitialized()) {
    try {
      await getRedis().multi().hincrby(`community:counters:${postId}`, field, by).sadd(DIRTY, postId).exec();
      return;
    } catch {
      // fall through to the database
    }
  }
  await db().communityPost.updateMany({ where: { id: postId }, data: { [field]: { increment: by } } });
}
export async function flushCounters(): Promise<number> {
  if (!isRedisInitialized()) return 0;
  const redis = getRedis();
  const ids = await redis.spop(DIRTY, 500);
  let flushed = 0;
  for (const id of ids) {
    const reply = await redis.multi().hgetall(`community:counters:${id}`).del(`community:counters:${id}`).exec();
    const values = (reply?.[0]?.[1] ?? {}) as Record<string, string>;
    const by = (f: Counter): { increment: number } => ({ increment: Number(values[f] ?? 0) });
    await db().communityPost.updateMany({ where: { id }, data: { likeCount: by('likeCount'), commentCount: by('commentCount'), shareCount: by('shareCount') } });
    flushed += 1;
  }
  return flushed;
}
/** Nightly: the counters are only a cache of the real rows. */
export const recountCounters = (): Promise<number> => db().$executeRaw`
  UPDATE community_posts p SET like_count = c.likes, comment_count = c.comments, share_count = c.shares
  FROM (SELECT x.id,
      (SELECT COUNT(*)::int FROM community_reactions r WHERE r.post_id = x.id) AS likes,
      (SELECT COUNT(*)::int FROM community_comments m WHERE m.post_id = x.id AND m.status = 'PUBLISHED') AS comments,
      (SELECT COUNT(*)::int FROM community_shares s WHERE s.post_id = x.id) AS shares
    FROM community_posts x WHERE x.published_at > NOW() - INTERVAL '60 days') c
  WHERE c.id = p.id AND (p.like_count, p.comment_count, p.share_count) IS DISTINCT FROM (c.likes, c.comments, c.shares)`;

export async function setLike(postId: string, userId: string, want: boolean | 'toggle'): Promise<Json> {
  await assertRate(userId, 'like', 120);
  const post = await readablePost(postId, userId);
  const where = { postId, userId };
  const removed = want === true ? 0 : (await db().communityReaction.deleteMany({ where })).count;
  if (removed) await bump(postId, 'likeCount', -1);
  let active = false;
  if (want === true || (want === 'toggle' && !removed)) {
    active = true;
    const made = await db().communityReaction.createMany({ data: [where], skipDuplicates: true });
    if (made.count) {
      await bump(postId, 'likeCount', 1);
      void notify({ to: post.authorId, from: userId, type: 'POST_LIKE', targetId: postId, payload: { postId } });
    }
  }
  return { active, likeCount: await db().communityReaction.count({ where: { postId } }) };
}

export async function listComments(postId: string, viewerId: string, limit: number, cursor: Cursor | null): Promise<Json[]> {
  await readablePost(postId, viewerId);
  const blocked = await blockedIds(viewerId);
  const rows = await db().communityComment.findMany({
    where: { postId, status: 'PUBLISHED', authorId: { notIn: blocked }, ...(cursor ? { OR: [{ createdAt: { gt: cursor.t } }, { createdAt: cursor.t, id: { gt: cursor.i } }] } : {}) },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: limit,
  });
  const people = await peopleByIds(rows.map((r) => r.authorId));
  return rows.flatMap((r) => {
    const a = people.get(r.authorId);
    return a ? [{
      id: r.id, postId, parentId: r.parentId, authorId: r.authorId, authorName: a.name, authorPhotoUrl: a.photoUrl, authorIsDoctor: a.isDoctor,
      bodyText: r.bodyText, createdAt: r.createdAt, mine: r.authorId === viewerId, cursor: encodeCursor({ t: r.createdAt, i: r.id, n: 0 }),
    }] : [];
  });
}
export async function addComment(postId: string, authorId: string, body: Json, key: string): Promise<Json> {
  await assertAllowed(authorId, 'COMMENT');
  const post = await readablePost(postId, authorId);
  const clientCommentId = (str(body['clientCommentId'], 80) || key.trim().slice(0, 80)) || null;
  const view = async (row: { id: string; parentId: string | null; bodyText: string; createdAt: Date }): Promise<Json> => {
    const me = (await peopleByIds([authorId])).get(authorId);
    return { id: row.id, postId, parentId: row.parentId, authorId, authorName: me?.name ?? 'সদস্য', authorPhotoUrl: me?.photoUrl ?? null, authorIsDoctor: me?.isDoctor ?? false, bodyText: row.bodyText, createdAt: row.createdAt, mine: true };
  };
  if (clientCommentId) {
    const existing = await db().communityComment.findUnique({ where: { authorId_clientCommentId: { authorId, clientCommentId } } });
    if (existing) return view(existing);
  }
  if (!post.commentsEnabled) throw conflict('এই পোস্টে মন্তব্য বন্ধ আছে।');
  await assertRate(authorId, 'comment', 20);
  const text = typeof body['bodyText'] === 'string' ? body['bodyText'].trim() : '';
  if (!text || text.length > 1000) throw invalid('মন্তব্য ১ থেকে ১০০০ অক্ষরের মধ্যে লিখুন।');
  await assertNoContact(authorId, { comment: text }, 'COMMUNITY_POST', postId);
  const parentRef = str(body['parentId'], 64);
  const parent = parentRef ? await db().communityComment.findFirst({ where: { id: parentRef, postId, status: 'PUBLISHED' } }) : null;
  if (parentRef && !parent) throw notFound('যে মন্তব্যের উত্তর দিচ্ছেন সেটি আর নেই।');
  // One level of replies: answering a reply attaches to the same parent.
  const row = await db().communityComment.create({ data: { postId, authorId, bodyText: text, parentId: parent ? parent.parentId ?? parent.id : null, clientCommentId } });
  await bump(postId, 'commentCount', 1);
  if (parent) void notify({ to: parent.authorId, from: authorId, type: 'COMMENT_REPLY', targetId: parent.id, payload: { postId, commentId: row.id } });
  if (parent?.authorId !== post.authorId) void notify({ to: post.authorId, from: authorId, type: 'POST_COMMENT', targetId: postId, payload: { postId, commentId: row.id } });
  return view(row);
}
export async function deleteComment(commentId: string, userId: string): Promise<Json> {
  const row = await db().communityComment.findFirst({ where: { id: commentId, status: 'PUBLISHED' }, include: { post: { select: { authorId: true } } } });
  if (!row || (row.authorId !== userId && row.post.authorId !== userId)) throw notFound('মন্তব্যটি পাওয়া যায়নি।');
  const done = await db().communityComment.updateMany({ where: { id: commentId, status: 'PUBLISHED' }, data: { status: 'REMOVED' } });
  if (done.count) await bump(row.postId, 'commentCount', -1);
  return { deleted: true };
}
export async function sharePost(postId: string, userId: string, channel: string): Promise<Json> {
  await assertRate(userId, 'share', 30);
  const post = await readablePost(postId, userId);
  if (!post.sharingEnabled || post.audience !== 'EVERYONE') throw conflict('এই পোস্ট শেয়ার করা যায় না।');
  await db().communityShare.create({ data: { postId, userId, channel: channel || 'inapp' } });
  await bump(postId, 'shareCount', 1);
  return { shared: true };
}

export async function reportTarget(reporterId: string, body: Json, autoHideAt: number): Promise<Json> {
  await assertRate(reporterId, 'report', 20, 60 * 60_000);
  const type = body['targetType'] === 'USER' ? 'PROFILE' : str(body['targetType'], 20);
  const targetId = str(body['targetId'], 64);
  const reasonCode = str(body['reasonCode'], 40);
  if (!['POST', 'COMMENT', 'PROFILE', 'COURSE', 'MESSAGE'].includes(type) || !targetId || !reasonCode) throw invalid('কী নিয়ে অভিযোগ, আর কারণ কী, জানান।');
  let exists = false;
  if (type === 'POST') exists = Boolean(await readablePost(targetId, reporterId));
  if (type === 'COMMENT') exists = (await db().communityComment.count({ where: { id: targetId, status: 'PUBLISHED' } })) > 0;
  if (type === 'PROFILE') exists = targetId !== reporterId && (await peopleByIds([targetId])).has(targetId);
  if (type === 'COURSE') exists = (await db().communityCourse.count({ where: { id: targetId, status: 'PUBLISHED' } })) > 0;
  if (type === 'MESSAGE') {
    const message = await db().communityMessage.findUnique({ where: { id: targetId }, include: { conversation: true } });
    exists = !!message && [message.conversation.userAId, message.conversation.userBId].includes(reporterId) && message.senderId !== reporterId;
  }
  if (!exists) throw notFound('যেটি নিয়ে অভিযোগ করছেন তা পাওয়া যায়নি।');
  await db().communityReport.createMany({ data: [{ reporterId, targetType: type, targetId, reasonCode }], skipDuplicates: true });
  if (type === 'POST' || type === 'COMMENT') {
    const open = await db().communityReport.count({ where: { targetType: type, targetId, status: 'OPEN' } });
    if (open >= autoHideAt) {
      if (type === 'POST') await db().communityPost.updateMany({ where: { id: targetId, status: 'PUBLISHED' }, data: { status: 'REMOVED', removedReason: 'AUTO_REPORTS' } });
      else await db().communityComment.updateMany({ where: { id: targetId, status: 'PUBLISHED' }, data: { status: 'REMOVED' } });
    }
  }
  return { reported: true };
}
export { isBlockedBetween };
