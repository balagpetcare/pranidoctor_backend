import { db, decodeCursor, encodeCursor, forbidden, invalid, notFound, type Json } from './community.shared.js';
import { courseCards } from './courses.service.js';
import { acceptsMessages } from './messaging.service.js';
import { notify } from './notifications.service.js';
import { blockedIds, isActiveDoctor, isBlockedBetween, peopleByIds, personById, type Person } from './people.service.js';
import { pagePosts } from './posts.service.js';
import { assertRate } from './rate-limit.js';

export async function getProfile(userId: string, viewerId: string, query: Json, limit: number): Promise<Json> {
  const person = await personById(userId);
  if (!person || (await db().communityBlock.count({ where: { blockerId: userId, blockedId: viewerId } }))) throw notFound('প্রোফাইলটি পাওয়া যায়নি।');
  const self = userId === viewerId;
  const [page, courses, followers, following, postCount, isFollowing, isBlocked, accepts, about] = await Promise.all([
    pagePosts(viewerId, decodeCursor(query['cursor']), limit, { authorId: userId }),
    person.isDoctor ? courseCards({ doctorId: userId, status: 'PUBLISHED' }, viewerId, 20) : [],
    db().communityFollow.count({ where: { followingId: userId } }),
    db().communityFollow.count({ where: { followerId: userId } }),
    db().communityPost.count({ where: { authorId: userId, status: 'PUBLISHED' } }),
    db().communityFollow.count({ where: { followerId: viewerId, followingId: userId } }),
    db().communityBlock.count({ where: { blockerId: viewerId, blockedId: userId } }),
    acceptsMessages(userId),
    person.isDoctor
      ? db().doctorProfile.findUnique({ where: { userId }, select: { bio: true, experienceYears: true, publicId: true, ratingAvg: true, ratingCount: true } })
      : null,
  ]);
  return {
    ...person, userId, name: person.name, role: person.role, area: person.area,
    profile: { ...person, acceptsMessages: accepts, canMessage: !self && !isBlocked && accepts },
    about: about ? { ...about, ratingAvg: Number(about.ratingAvg) } : null,
    mine: self, posts: page.posts, nextCursor: page.next ? encodeCursor(page.next) : null, courses,
    postCount, followers, following, isFollowing: isFollowing > 0, isBlocked: isBlocked > 0,
  };
}

export async function follow(viewerId: string, targetId: string): Promise<Json> {
  if (viewerId === targetId) throw invalid('নিজেকে অনুসরণ করা যায় না।');
  await assertRate(viewerId, 'follow', 60);
  if (!(await personById(targetId)) || (await isBlockedBetween(viewerId, targetId))) throw notFound('প্রোফাইলটি পাওয়া যায়নি।');
  const made = await db().communityFollow.createMany({ data: [{ followerId: viewerId, followingId: targetId }], skipDuplicates: true });
  if (made.count) void notify({ to: targetId, from: viewerId, type: 'FOLLOW', targetId, payload: { userId: viewerId } });
  return { following: true };
}
export async function unfollow(viewerId: string, targetId: string): Promise<Json> {
  await db().communityFollow.deleteMany({ where: { followerId: viewerId, followingId: targetId } });
  return { following: false };
}
export async function block(viewerId: string, targetId: string): Promise<Json> {
  if (viewerId === targetId) throw invalid('নিজেকে ব্লক করা যায় না।');
  if (!(await personById(targetId))) throw notFound('প্রোফাইলটি পাওয়া যায়নি।');
  await db().$transaction([
    db().communityFollow.deleteMany({ where: { OR: [{ followerId: viewerId, followingId: targetId }, { followerId: targetId, followingId: viewerId }] } }),
    db().communityBlock.createMany({ data: [{ blockerId: viewerId, blockedId: targetId }], skipDuplicates: true }),
  ]);
  return { blocked: true };
}
export async function unblock(viewerId: string, targetId: string): Promise<Json> {
  await db().communityBlock.deleteMany({ where: { blockerId: viewerId, blockedId: targetId } });
  return { blocked: false };
}
export async function myBlocks(viewerId: string): Promise<Person[]> {
  const rows = await db().communityBlock.findMany({ where: { blockerId: viewerId }, orderBy: { createdAt: 'desc' }, take: 200 });
  const people = await peopleByIds(rows.map((r) => r.blockedId));
  return rows.flatMap((r) => people.get(r.blockedId) ?? []);
}

/** The on/off switch for incoming messages belongs to doctors only. */
export async function setDoctorMessaging(userId: string, accepts: unknown): Promise<Json> {
  if (typeof accepts !== 'boolean') throw invalid('চালু না বন্ধ, জানান।');
  if (!(await isActiveDoctor(userId))) throw forbidden('এই সেটিং শুধু যাচাই করা ডাক্তারদের জন্য।');
  await db().communityDoctorSetting.upsert({ where: { doctorId: userId }, create: { doctorId: userId, acceptsMessages: accepts }, update: { acceptsMessages: accepts } });
  return { isDoctor: true, acceptsMessages: accepts };
}
export async function getDoctorMessaging(userId: string): Promise<Json> {
  const isDoctor = await isActiveDoctor(userId);
  return { isDoctor, acceptsMessages: await acceptsMessages(userId) };
}

export async function search(viewerId: string, raw: unknown): Promise<Json> {
  const q = typeof raw === 'string' ? raw.trim().slice(0, 80) : '';
  if (q.length < 2) return { profiles: [], posts: [], courses: [] };
  await assertRate(viewerId, 'search', 60);
  const like = { contains: q, mode: 'insensitive' as const };
  const [users, page, courses, blocked] = await Promise.all([
    db().user.findMany({
      where: {
        status: 'ACTIVE',
        OR: [
          { doctorProfile: { providerStatus: 'ACTIVE', OR: [{ displayName: like }, { specialization: like }] } },
          { aiTechnicianProfile: { providerStatus: 'ACTIVE', displayName: like } },
          { customerProfile: { displayName: like } },
        ],
      },
      select: { id: true }, take: 30,
    }),
    pagePosts(viewerId, null, 20, { bodyText: like }),
    courseCards({ status: 'PUBLISHED', OR: [{ title: like }, { description: like }] }, viewerId, 20),
    blockedIds(viewerId),
  ]);
  const people = await peopleByIds(users.map((u) => u.id).filter((id) => !blocked.includes(id)));
  const rank = { DOCTOR: 0, TECHNICIAN: 1, MEMBER: 2 };
  return { profiles: [...people.values()].sort((a, b) => rank[a.role] - rank[b.role]).slice(0, 20), posts: page.posts, courses };
}
