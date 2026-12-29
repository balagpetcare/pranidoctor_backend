import { randomUUID } from 'node:crypto';


import { assertNoContact, CommunityError, conflict, DAY_MS, db, forbidden, int, invalid, notFound, str, type Json } from './community.shared.js';
import { claimMedia, imageUrl, videoUrls } from './media.service.js';
import { notify } from './notifications.service.js';
import { isActiveDoctor, peopleByIds } from './people.service.js';
import { assertRate } from './rate-limit.js';
import { assertSalesOpen } from './restrictions.service.js';
import { getRevenueSplit, getSettings } from './settings.service.js';
import type { CommunityCourseEntitlement, Prisma } from '../../generated/prisma/index.js';
import { shopGateway } from '../shop/shop.orders.js';

const lessonOrder = { orderBy: { sortOrder: 'asc' } } satisfies Prisma.CommunityCourse$lessonsArgs;
type CourseRow = Prisma.CommunityCourseGetPayload<{ include: { lessons: true } }>;
type Lesson = CourseRow['lessons'][number];

const entitlementOf = (userId: string, courseId: string): Promise<CommunityCourseEntitlement | null> =>
  db().communityCourseEntitlement.findFirst({ where: { userId, courseId, revokedAt: null } });
/** Buyers and visitors see approved lessons; the doctor sees everything. */
const shownLessons = (course: CourseRow, owner: boolean): Lesson[] => (owner ? course.lessons : course.lessons.filter((l) => l.reviewStatus === 'APPROVED'));

export async function courseCards(where: Prisma.CommunityCourseWhereInput, viewerId: string, take: number): Promise<Json[]> {
  const rows = await db().communityCourse.findMany({ where, include: { lessons: lessonOrder }, orderBy: [{ publishedAt: 'desc' }, { createdAt: 'desc' }], take });
  const [people, mine] = await Promise.all([
    peopleByIds(rows.map((r) => r.doctorId)),
    db().communityCourseEntitlement.findMany({ where: { userId: viewerId, revokedAt: null, courseId: { in: rows.map((r) => r.id) } }, select: { courseId: true } }),
  ]);
  const owned = new Set(mine.map((m) => m.courseId));
  return rows.flatMap((r) => {
    const doctor = people.get(r.doctorId);
    if (!doctor) return [];
    const lessons = shownLessons(r, r.doctorId === viewerId);
    return [{
      id: r.id, doctorId: r.doctorId, doctorName: doctor.name, doctorPhotoUrl: doctor.photoUrl, title: r.title, description: r.description,
      priceBdt: r.priceBdt, status: r.status, reviewNote: r.doctorId === viewerId ? r.reviewNote : null, coverUrl: r.coverAssetId ? imageUrl(r.coverAssetId) : null,
      lessonCount: lessons.length, freeLessonCount: lessons.filter((l) => l.isFree).length, publishedAt: r.publishedAt, createdAt: r.createdAt,
      owned: owned.has(r.id), mine: r.doctorId === viewerId, locked: r.priceBdt > 0 && !owned.has(r.id) && r.doctorId !== viewerId,
    }];
  });
}

async function openCourse(courseId: string, viewerId: string): Promise<{ course: CourseRow; owner: boolean; owned: boolean }> {
  const course = await db().communityCourse.findUnique({ where: { id: courseId }, include: { lessons: lessonOrder } });
  const owner = course?.doctorId === viewerId;
  const owned = !!(await entitlementOf(viewerId, courseId));
  // An archived course is closed to new buyers, but people who paid keep it.
  if (!course || !(owner || course.status === 'PUBLISHED' || (course.status === 'ARCHIVED' && owned))) throw notFound('কোর্সটি পাওয়া যায়নি।');
  return { course, owner, owned };
}

export async function getCourse(courseId: string, viewerId: string): Promise<Json> {
  const { course, owner, owned } = await openCourse(courseId, viewerId);
  const [card] = await courseCards({ id: courseId }, viewerId, 1);
  if (!card) throw notFound('কোর্সটি পাওয়া যায়নি।');
  const lessons = shownLessons(course, owner);
  const [assets, progress] = await Promise.all([
    db().communityMediaAsset.findMany({ where: { id: { in: lessons.flatMap((l) => l.mediaAssetId ?? []) } } }),
    db().communityCourseProgress.findMany({ where: { userId: viewerId, courseId } }),
  ]);
  const asset = new Map(assets.map((a) => [a.id, a]));
  const seen = new Map(progress.map((p) => [p.lessonId, p]));
  return {
    ...card,
    lessons: lessons.map((l) => {
      const a = l.mediaAssetId ? asset.get(l.mediaAssetId) : undefined;
      return {
        id: l.id, courseId, title: l.title, sortOrder: l.sortOrder, isFree: l.isFree, previewSeconds: l.previewSeconds,
        locked: !(owner || owned || l.isFree), videoStatus: a?.status ?? null, durationSec: a?.durationMs ? Math.round(a.durationMs / 1000) : null,
        seconds: seen.get(l.id)?.seconds ?? 0, completed: seen.get(l.id)?.completed ?? false,
        // The video's id is only useful to its owner; everyone else goes through the playback route.
        ...(owner ? { mediaAssetId: l.mediaAssetId, reviewStatus: l.reviewStatus } : {}),
      };
    }),
  };
}

export async function lessonPlayback(userId: string, courseId: string, lessonId: string): Promise<Json> {
  const { course, owner, owned } = await openCourse(courseId, userId);
  const lesson = shownLessons(course, owner).find((l) => l.id === lessonId);
  if (!lesson) throw notFound('পাঠটি পাওয়া যায়নি।');
  if (!(owner || owned || lesson.isFree)) throw new CommunityError(403, 'COURSE_LOCKED', 'কোর্সটি কিনলে এই পাঠ দেখতে পারবেন।');
  const asset = lesson.mediaAssetId ? await db().communityMediaAsset.findUnique({ where: { id: lesson.mediaAssetId } }) : null;
  if (asset?.status !== 'READY') throw conflict('ভিডিওটি এখনও প্রস্তুত হয়নি। একটু পরে দেখুন।');
  const durationSec = (asset.durationMs ?? 0) / 1000;
  const progress = await db().communityCourseProgress.findUnique({ where: { userId_lessonId: { userId, lessonId } } });
  const urls = videoUrls(asset.id, durationSec);
  return { playlistUrl: urls.url, posterUrl: urls.posterUrl, expiresAt: urls.expiresAt, durationSec: Math.round(durationSec), resumeAt: progress?.completed ? 0 : progress?.seconds ?? 0 };
}

export async function saveProgress(userId: string, courseId: string, lessonId: string, body: Json): Promise<Json> {
  const { course, owner, owned } = await openCourse(courseId, userId);
  const lesson = shownLessons(course, owner).find((l) => l.id === lessonId);
  if (!lesson) throw notFound('পাঠটি পাওয়া যায়নি।');
  if (!(owner || owned || lesson.isFree)) throw new CommunityError(403, 'COURSE_LOCKED', 'কোর্সটি কিনলে এই পাঠ দেখতে পারবেন।');
  const asset = lesson.mediaAssetId ? await db().communityMediaAsset.findUnique({ where: { id: lesson.mediaAssetId }, select: { durationMs: true } }) : null;
  const duration = asset?.durationMs ? Math.floor(asset.durationMs / 1000) : 3600;
  const seconds = Math.min(duration, Math.max(0, Math.floor(Number(body['seconds']) || 0)));
  const completed = body['completed'] === true || seconds >= duration * 0.9;
  const row = await db().communityCourseProgress.upsert({
    where: { userId_lessonId: { userId, lessonId } }, create: { userId, courseId, lessonId, seconds, completed }, update: { seconds, ...(completed ? { completed } : {}) },
  });
  return { seconds: row.seconds, completed: row.completed };
}

// ── The doctor's side ──────────────────────────────────────────────────────

async function ownCourse(courseId: string, doctorId: string): Promise<CourseRow> {
  const course = await db().communityCourse.findFirst({ where: { id: courseId, doctorId }, include: { lessons: lessonOrder } });
  if (!course) throw notFound('কোর্সটি পাওয়া যায়নি।');
  return course;
}
function assertEditable(course: CourseRow): void {
  if (course.status === 'REVIEW') throw conflict('কোর্সটি পর্যালোচনায় আছে। সিদ্ধান্ত আসা পর্যন্ত বদলানো যাবে না।');
  if (course.status === 'ARCHIVED') throw conflict('বন্ধ করা কোর্স বদলানো যায় না।');
}
async function courseFields(doctorId: string, body: Json, partial: boolean): Promise<Prisma.CommunityCourseUncheckedUpdateInput> {
  const data: Prisma.CommunityCourseUncheckedUpdateInput = {};
  if (!partial || body['title'] !== undefined) {
    const title = str(body['title'], 201);
    if (title.length < 3 || title.length > 200) throw invalid('কোর্সের নাম ৩ থেকে ২০০ অক্ষরের মধ্যে দিন।');
    data.title = title;
  }
  if (!partial || body['description'] !== undefined) {
    const description = str(body['description'], 5001);
    if (!description || description.length > 5000) throw invalid('কোর্সের বিবরণ লিখুন (সর্বোচ্চ ৫০০০ অক্ষর)।');
    data.description = description;
  }
  if (!partial || body['priceBdt'] !== undefined) {
    const price = int(body['priceBdt']);
    if (price === null || price < 0 || price > 100_000) throw invalid('দাম ০ থেকে ১,০০,০০০ টাকার মধ্যে পূর্ণ সংখ্যায় দিন।');
    data.priceBdt = price;
  }
  const cover = str(body['coverAssetId'], 64);
  if (cover) data.coverAssetId = (await claimMedia(doctorId, [cover], 'COVER'))[0]!.id;
  await assertNoContact(doctorId, { title: str(data.title), description: str(data.description) }, 'COMMUNITY_COURSE');
  return data;
}
export async function createCourse(doctorId: string, body: Json): Promise<Json> {
  if (!(await isActiveDoctor(doctorId))) throw forbidden('শুধু যাচাই করা ডাক্তার কোর্স তৈরি করতে পারেন।');
  await assertRate(doctorId, 'course', 20, 60 * 60_000);
  const data = (await courseFields(doctorId, body, false)) as Omit<Prisma.CommunityCourseUncheckedCreateInput, 'doctorId'>;
  const course = await db().communityCourse.create({ data: { ...data, doctorId } });
  return getCourse(course.id, doctorId);
}
export async function updateCourse(courseId: string, doctorId: string, body: Json): Promise<Json> {
  assertEditable(await ownCourse(courseId, doctorId));
  const data = await courseFields(doctorId, body, true);
  if (!Object.keys(data).length) throw invalid('কোনো পরিবর্তন দেওয়া হয়নি।');
  await db().communityCourse.update({ where: { id: courseId }, data });
  return getCourse(courseId, doctorId);
}
/** On a published course a new or changed lesson waits for review; the rest of the course stays on sale. */
export async function saveLesson(courseId: string, lessonId: string | null, doctorId: string, body: Json): Promise<Json> {
  const course = await ownCourse(courseId, doctorId);
  assertEditable(course);
  const current = lessonId ? course.lessons.find((l) => l.id === lessonId) : undefined;
  if (lessonId && !current) throw notFound('পাঠটি পাওয়া যায়নি।');
  const title = body['title'] === undefined && current ? current.title : str(body['title'], 201);
  if (title.length < 2 || title.length > 200) throw invalid('পাঠের নাম ২ থেকে ২০০ অক্ষরের মধ্যে দিন।');
  await assertNoContact(doctorId, { lesson: title }, 'COMMUNITY_COURSE', courseId);
  const media = str(body['mediaAssetId'], 64);
  const mediaAssetId = media ? (await claimMedia(doctorId, [media], 'LESSON'))[0]!.id : current?.mediaAssetId ?? null;
  const preview = body['previewSeconds'] === undefined ? current?.previewSeconds ?? 0 : int(body['previewSeconds']);
  if (preview === null || preview < 0 || preview > 300) throw invalid('নমুনা অংশ ০ থেকে ৩০০ সেকেন্ডের মধ্যে দিন।');
  const isFree = typeof body['isFree'] === 'boolean' ? body['isFree'] : current?.isFree ?? false;
  const contentChanged = !current || title !== current.title || mediaAssetId !== current.mediaAssetId;
  const data = { title, mediaAssetId, previewSeconds: preview, isFree, ...(contentChanged ? { reviewStatus: 'PENDING' } : {}) };
  if (current) await db().communityCourseLesson.update({ where: { id: current.id }, data });
  else {
    if (course.lessons.length >= 200) throw invalid('একটি কোর্সে সর্বোচ্চ ২০০টি পাঠ রাখা যায়।');
    await db().communityCourseLesson.create({ data: { ...data, courseId, sortOrder: (course.lessons.at(-1)?.sortOrder ?? -1) + 1 } });
  }
  return getCourse(courseId, doctorId);
}
export async function deleteLesson(courseId: string, lessonId: string, doctorId: string): Promise<Json> {
  const course = await ownCourse(courseId, doctorId);
  assertEditable(course);
  if (course.status === 'PUBLISHED' && course.lessons.filter((l) => l.id !== lessonId && l.reviewStatus === 'APPROVED').length === 0) throw conflict('প্রকাশিত কোর্সে অন্তত একটি পাঠ থাকতে হবে।');
  const sold = await db().communityCourseEntitlement.count({ where: { courseId, source: 'PURCHASE', revokedAt: null } });
  if (sold && course.lessons.find((l) => l.id === lessonId)?.reviewStatus === 'APPROVED') throw conflict('কোর্সটি বিক্রি হয়েছে, তাই অনুমোদিত পাঠ মোছা যাবে না। দরকার হলে ভিডিও বদলান।');
  const done = await db().communityCourseLesson.deleteMany({ where: { id: lessonId, courseId } });
  if (!done.count) throw notFound('পাঠটি পাওয়া যায়নি।');
  return getCourse(courseId, doctorId);
}
export async function reorderLessons(courseId: string, doctorId: string, raw: unknown): Promise<Json> {
  const course = await ownCourse(courseId, doctorId);
  assertEditable(course);
  const ids = Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string') : [];
  if (ids.length !== course.lessons.length || new Set(ids).size !== ids.length || !course.lessons.every((l) => ids.includes(l.id))) throw invalid('সব পাঠের ক্রম দিন।');
  // (course, order) is unique, so everything moves out of the way first.
  await db().$transaction([
    ...ids.map((id, i) => db().communityCourseLesson.update({ where: { id }, data: { sortOrder: 100_000 + i } })),
    ...ids.map((id, i) => db().communityCourseLesson.update({ where: { id }, data: { sortOrder: i } })),
  ]);
  return getCourse(courseId, doctorId);
}
export async function submitCourse(courseId: string, doctorId: string): Promise<Json> {
  const course = await ownCourse(courseId, doctorId);
  if (course.status !== 'DRAFT') throw conflict('শুধু খসড়া কোর্স জমা দেওয়া যায়।');
  if (!course.lessons.length) throw invalid('জমা দেওয়ার আগে অন্তত একটি পাঠ যোগ করুন।');
  if (course.lessons.some((l) => !l.mediaAssetId)) throw invalid('প্রতিটি পাঠে ভিডিও দিন।');
  const { minFreeLessons, maxFreeLessons } = await getSettings();
  const free = course.lessons.filter((l) => l.isFree).length;
  if (course.priceBdt > 0 && free < minFreeLessons) throw invalid(`অন্তত ${minFreeLessons}টি পাঠ ফ্রি রাখতে হবে।`);
  if (course.priceBdt > 0 && maxFreeLessons > 0 && free > maxFreeLessons) throw invalid(`সর্বোচ্চ ${maxFreeLessons}টি পাঠ ফ্রি রাখা যায়।`);
  await db().communityCourse.updateMany({ where: { id: courseId, status: 'DRAFT' }, data: { status: 'REVIEW', reviewNote: null } });
  return getCourse(courseId, doctorId);
}
export async function archiveCourse(courseId: string, doctorId: string): Promise<Json> {
  const done = await db().communityCourse.updateMany({ where: { id: courseId, doctorId, status: { in: ['DRAFT', 'PUBLISHED'] } }, data: { status: 'ARCHIVED', archivedAt: new Date() } });
  if (!done.count) throw conflict('এই কোর্স এখন বন্ধ করা যাচ্ছে না।');
  return getCourse(courseId, doctorId);
}
export async function doctorEarnings(doctorId: string): Promise<Json> {
  const rows = await db().$queryRaw<Array<{ month: string; sales: number; gross: number; share: number }>>`
    SELECT to_char(o.paid_at + INTERVAL '6 hours', 'YYYY-MM') AS month, COUNT(*)::int AS sales, SUM(o.amount_bdt)::int AS gross, SUM(o.doctor_share_bdt)::int AS share
    FROM community_course_orders o JOIN community_courses c ON c.id = o.course_id
    WHERE c.doctor_id = ${doctorId} AND o.status = 'PAID' GROUP BY 1 ORDER BY 1 DESC LIMIT 24`;
  return { months: rows, totalSales: rows.reduce((a, r) => a + r.sales, 0), totalShareBdt: rows.reduce((a, r) => a + r.share, 0) };
}

// ── Buying ─────────────────────────────────────────────────────────────────

/** Whole taka. The platform keeps the rounding remainder so the parts always add up to the net amount. */
export function splitAmount(amountBdt: number, feePercent: number, doctorPercent: number): { gatewayFeeBdt: number; netBdt: number; doctorShareBdt: number; platformShareBdt: number } {
  const gatewayFeeBdt = Math.round((amountBdt * feePercent) / 100);
  const netBdt = amountBdt - gatewayFeeBdt;
  const doctorShareBdt = Math.floor((netBdt * doctorPercent) / 100);
  return { gatewayFeeBdt, netBdt, doctorShareBdt, platformShareBdt: netBdt - doctorShareBdt };
}

export async function purchaseCourse(userId: string, courseId: string): Promise<Json> {
  await assertSalesOpen();
  await assertRate(userId, 'purchase', 10, 10 * 60_000);
  const course = await db().communityCourse.findFirst({ where: { id: courseId, status: 'PUBLISHED' } });
  if (!course) throw notFound('কোর্সটি পাওয়া যায়নি।');
  if (course.doctorId === userId) throw conflict('এটি আপনার নিজের কোর্স।');
  if (await entitlementOf(userId, courseId)) return { status: 'OWNED', orderId: null, redirectUrl: null };
  if (course.priceBdt === 0) {
    await db().communityCourseEntitlement.upsert({
      where: { userId_courseId: { userId, courseId } }, create: { userId, courseId, source: 'FREE' }, update: { source: 'FREE', revokedAt: null, orderId: null, grantedAt: new Date() },
    });
    return { status: 'OWNED', orderId: null, redirectUrl: null };
  }
  const gateway = shopGateway();
  if (!gateway) throw new CommunityError(503, 'PAYMENT_UNAVAILABLE', 'অনলাইন পেমেন্ট এখন পাওয়া যাচ্ছে না।');
  // The customer may have paid and closed the window: settle that first instead of charging again.
  const open = await db().communityCourseOrder.findMany({ where: { userId, courseId, status: 'PENDING', createdAt: { gt: new Date(Date.now() - DAY_MS) } }, orderBy: { createdAt: 'desc' }, take: 5 });
  for (const order of open) if ((await settleOrder(order.id)).status === 'PAID') return { status: 'OWNED', orderId: order.id, redirectUrl: null };

  const [split, settings] = await Promise.all([getRevenueSplit(), getSettings()]);
  const gatewayRef = `CRS${randomUUID().replaceAll('-', '').slice(0, 24)}`;
  const order = await db().communityCourseOrder.create({
    data: { userId, courseId, amountBdt: course.priceBdt, gatewayRef, ...split, ...splitAmount(course.priceBdt, settings.gatewayFeePercent, split.doctorPercent) },
  });
  try {
    const started = await gateway.initialize({ merchantTransactionId: gatewayRef, amountPoisha: BigInt(course.priceBdt) * 100n, currency: 'BDT', customerId: userId, description: `Course ${course.id}` });
    return { status: 'PENDING', orderId: order.id, merchantTransactionId: gatewayRef, amountBdt: course.priceBdt, redirectUrl: started.redirectUrl };
  } catch {
    await db().communityCourseOrder.update({ where: { id: order.id }, data: { status: 'FAILED' } });
    throw new CommunityError(502, 'PAYMENT_START_FAILED', 'পেমেন্ট শুরু করা যায়নি। আবার চেষ্টা করুন।');
  }
}

/**
 * Asks the gateway itself, server to server. Paid and access granted in one transaction, once:
 * the PENDING → PAID update is conditional, so a repeated callback, a double tap and the sweeper cannot grant twice.
 */
export async function settleOrder(orderId: string): Promise<{ status: string }> {
  const order = await db().communityCourseOrder.findUnique({ where: { id: orderId } });
  if (!order) throw notFound('অর্ডারটি পাওয়া যায়নি।');
  if (order.status !== 'PENDING' || !order.gatewayRef) return { status: order.status };
  const gateway = shopGateway();
  if (!gateway) throw new CommunityError(503, 'PAYMENT_UNAVAILABLE', 'পেমেন্ট এখন যাচাই করা যাচ্ছে না।');
  const result = await gateway.verify(order.gatewayRef);
  if (result.status === 'PENDING') return { status: 'PENDING' };
  const amountOk = result.amountPoisha === BigInt(order.amountBdt) * 100n;
  if (result.status !== 'CAPTURED' || !amountOk) {
    await db().communityCourseOrder.updateMany({ where: { id: orderId, status: 'PENDING' }, data: { status: 'FAILED', ...(result.status === 'CAPTURED' ? { refundReason: 'AMOUNT_MISMATCH' } : {}) } });
    return { status: 'FAILED' };
  }
  const paid = await db().$transaction(async (tx) => {
    const claimed = await tx.communityCourseOrder.updateMany({ where: { id: orderId, status: 'PENDING' }, data: { status: 'PAID', paidAt: new Date() } });
    if (!claimed.count) return false;
    const where = { userId_courseId: { userId: order.userId, courseId: order.courseId } };
    const current = await tx.communityCourseEntitlement.findUnique({ where });
    if (current && !current.revokedAt) {
      // Paid twice through two windows: access stays with the first order, this one goes to the refund queue.
      await tx.communityCourseOrder.update({ where: { id: orderId }, data: { refundReason: 'DUPLICATE_PAYMENT' } });
      return false;
    }
    const grant = { source: 'PURCHASE', orderId, revokedAt: null, grantedAt: new Date() };
    await tx.communityCourseEntitlement.upsert({ where, create: { userId: order.userId, courseId: order.courseId, ...grant }, update: grant });
    return true;
  });
  if (paid) {
    const course = await db().communityCourse.findUnique({ where: { id: order.courseId }, select: { title: true, doctorId: true } });
    const payload = { courseId: order.courseId, title: course?.title ?? '' };
    void notify({ to: order.userId, type: 'COURSE_PURCHASED', targetId: order.courseId, payload });
    if (course) void notify({ to: course.doctorId, type: 'COURSE_SOLD', targetId: orderId, payload });
  }
  return { status: 'PAID' };
}
export async function verifyMyOrder(userId: string, orderId: string): Promise<Json> {
  const order = await db().communityCourseOrder.findFirst({ where: { id: orderId, userId }, select: { id: true, courseId: true } });
  if (!order) throw notFound('অর্ডারটি পাওয়া যায়নি।');
  const { status } = await settleOrder(order.id);
  return { status, orderId, courseId: order.courseId, owned: !!(await entitlementOf(userId, order.courseId)) };
}
/** Payments whose window was closed before the app could confirm them. */
export async function settlePendingOrders(now = new Date()): Promise<number> {
  if (!shopGateway()) return 0;
  const rows = await db().communityCourseOrder.findMany({
    where: { status: 'PENDING', createdAt: { lt: new Date(now.getTime() - 2 * 60_000), gt: new Date(now.getTime() - 3 * DAY_MS) } }, orderBy: { createdAt: 'desc' }, take: 50, select: { id: true },
  });
  let settled = 0;
  for (const row of rows) {
    try {
      if ((await settleOrder(row.id)).status !== 'PENDING') settled += 1;
    } catch {
      // The next sweep tries again.
    }
  }
  return settled;
}

// ── Admin: review and refund ───────────────────────────────────────────────

export async function reviewCourse(courseId: string, reviewerId: string, decision: unknown, notes: string): Promise<Json> {
  const course = await db().communityCourse.findUnique({ where: { id: courseId }, include: { lessons: true } });
  if (!course) throw notFound('কোর্সটি পাওয়া যায়নি।');
  if (course.doctorId === reviewerId) throw forbidden('নিজের কোর্স নিজে অনুমোদন করা যায় না।');
  const pending = course.lessons.filter((l) => l.reviewStatus === 'PENDING');
  if (decision === 'APPROVE') {
    if (course.status !== 'REVIEW' && !(course.status === 'PUBLISHED' && pending.length)) throw conflict('এই কোর্স এখন অনুমোদনের অপেক্ষায় নেই।');
    const assets = await db().communityMediaAsset.count({ where: { id: { in: pending.flatMap((l) => l.mediaAssetId ?? []) }, status: 'READY' } });
    if (assets !== new Set(pending.map((l) => l.mediaAssetId)).size) throw conflict('সব পাঠের ভিডিও প্রস্তুত হয়নি। প্রস্তুত হলে অনুমোদন দিন।');
  } else if (decision === 'REJECT') {
    if (course.status !== 'REVIEW' && !(course.status === 'PUBLISHED' && pending.length)) throw conflict('এই কোর্স এখন অনুমোদনের অপেক্ষায় নেই।');
    if (notes.length < 3) throw invalid('কী ঠিক করতে হবে, লিখুন।');
  } else if (decision === 'UNPUBLISH') {
    if (course.status !== 'PUBLISHED') throw conflict('কোর্সটি প্রকাশিত নেই।');
    if (notes.length < 3) throw invalid('বন্ধ করার কারণ লিখুন।');
  } else throw invalid('সিদ্ধান্তটি ঠিক নয়।');

  const now = new Date();
  const reviewed = { reviewNote: notes || null, reviewedBy: reviewerId, reviewedAt: now };
  await db().$transaction(async (tx) => {
    const status = decision === 'APPROVE' ? 'PUBLISHED' : decision === 'UNPUBLISH' ? 'ARCHIVED' : course.status === 'REVIEW' ? 'DRAFT' : 'PUBLISHED';
    const moved = await tx.communityCourse.updateMany({
      where: { id: courseId, status: course.status },
      data: { ...reviewed, status, ...(decision === 'APPROVE' && !course.publishedAt ? { publishedAt: now } : {}), ...(decision === 'UNPUBLISH' ? { archivedAt: now } : {}) },
    });
    if (!moved.count) throw conflict('কোর্সটি এইমাত্র বদলেছে। আবার খুলুন।');
    if (decision === 'APPROVE') await tx.communityCourseLesson.updateMany({ where: { id: { in: pending.map((l) => l.id) } }, data: { reviewStatus: 'APPROVED' } });
    await tx.communityCourseReview.create({ data: { courseId, reviewerId, decision: String(decision), notes: notes || null } });
  });
  void notify({ to: course.doctorId, type: 'COURSE_REVIEWED', targetId: courseId, payload: { courseId, title: course.title, approved: decision === 'APPROVE', note: notes } });
  return { id: courseId, decision };
}

/** EPS has no refund API, so a refund made by hand is recorded with its transfer reference. */
export async function refundOrder(orderId: string, reason: string, manualRef: string): Promise<Json> {
  if (reason.length < 3) throw invalid('ফেরতের কারণ লিখুন।');
  const order = await db().communityCourseOrder.findUnique({ where: { id: orderId } });
  if (!order?.gatewayRef) throw notFound('অর্ডারটি পাওয়া যায়নি।');
  const gateway = shopGateway();
  const viaGateway = !manualRef && gateway?.capabilities.refundApi === true && typeof gateway.refund === 'function';
  if (!viaGateway && manualRef.length < 4) throw new CommunityError(422, 'MANUAL_REF_REQUIRED', 'এই গেটওয়ে থেকে সরাসরি ফেরত দেওয়া যায় না। হাতে টাকা ফেরত দিয়ে লেনদেনের নম্বর লিখুন।');
  // A mismatched payment is stored as FAILED but the money did arrive, so it can be returned too.
  const from = order.status === 'FAILED' && order.refundReason === 'AMOUNT_MISMATCH' ? 'FAILED' : 'PAID';
  const claimed = await db().communityCourseOrder.updateMany({ where: { id: orderId, status: from }, data: { status: 'REFUNDING' } });
  if (!claimed.count) throw conflict('এই অর্ডারের টাকা এখন ফেরত দেওয়া যাচ্ছে না।');
  let refundRef = manualRef;
  if (viaGateway) {
    try {
      refundRef = (await gateway.refund!({ merchantTransactionId: order.gatewayRef, amountPoisha: BigInt(order.amountBdt) * 100n, idempotencyKey: `community-refund:${orderId}` })).refundRef;
    } catch {
      await db().communityCourseOrder.update({ where: { id: orderId }, data: { status: from } });
      throw new CommunityError(502, 'REFUND_FAILED', 'গেটওয়ে টাকা ফেরত দিতে পারেনি। আবার চেষ্টা করুন।');
    }
  }
  await db().$transaction([
    db().communityCourseOrder.update({ where: { id: orderId }, data: { status: 'REFUNDED', refundRef, refundReason: reason, refundedAt: new Date() } }),
    // Only the access this order gave: refunding a duplicate payment leaves the first purchase alone.
    db().communityCourseEntitlement.updateMany({ where: { orderId, revokedAt: null }, data: { revokedAt: new Date() } }),
  ]);
  const course = await db().communityCourse.findUnique({ where: { id: order.courseId }, select: { title: true } });
  void notify({ to: order.userId, type: 'COURSE_REFUNDED', targetId: orderId, payload: { courseId: order.courseId, title: course?.title ?? '' } });
  return { status: 'REFUNDED', refundRef, amountBdt: order.amountBdt };
}
