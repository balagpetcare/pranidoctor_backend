/**
 * Free Zone live — direct free treatment.
 *
 * A permitted doctor opens a timed window; customers join a FIFO queue with a reserved credit and an
 * intake (text + photos). The doctor connects one customer at a time: connecting opens a fee-free
 * telemedicine consultation, so chat, video call and prescription run on the existing telemedicine
 * stack. A connected treatment that the doctor has not completed stays open (text) for
 * `pendingMaxHours`; after that the credit goes back to the customer.
 */
import { Prisma } from '../../../generated/prisma/index.js';
import { getPrisma } from '../../../shared/database/prisma.js';
import { sendPushToUser } from '../../push/fcm.service.js';
import { awardPoints } from '../free-zone.service.js';

import {
  activityBonusCredits,
  allowedDuration,
  combinedRating,
  computeCredits,
  dhakaMonthKey,
  dhakaMonthStart,
  estimateWaitMinutes,
  nextDhakaMonthStart,
  parseLivePolicy,
  pendingExpiry,
  type CreditBalance,
  type CreditSource,
  type FreeZoneLivePolicy,
} from './live.rules.js';

export type LiveResult<T> = { ok: true; data: T } | { ok: false; httpStatus: number; code: string; message: string };

const ok = <T>(data: T): LiveResult<T> => ({ ok: true, data });
const fail = (httpStatus: number, code: string, message: string): LiveResult<never> => ({ ok: false, httpStatus, code, message });
const DISABLED = () => fail(503, 'FREE_ZONE_DISABLED', 'ফ্রি জোন এখন সাময়িকভাবে বন্ধ আছে।');

export const LIVE_POLICY_KEY = 'FREE_ZONE_LIVE_POLICY';
const MAX_PHOTOS = 4;
const photoUrl = (id: string) => `/api/mobile/uploads/${id}`;
const reviewKey = (entryId: string) => `fzl_${entryId}`;

// ---------------------------------------------------------------- policy

export async function getLivePolicy(): Promise<FreeZoneLivePolicy> {
  const row = await getPrisma().setting.findUnique({ where: { key: LIVE_POLICY_KEY }, select: { valueJson: true } });
  return parseLivePolicy(row?.valueJson);
}

export async function saveLivePolicy(input: unknown): Promise<FreeZoneLivePolicy> {
  const clean = parseLivePolicy(input);
  const json = JSON.parse(JSON.stringify(clean)) as Prisma.InputJsonValue;
  await getPrisma().setting.upsert({
    where: { key: LIVE_POLICY_KEY },
    create: { key: LIVE_POLICY_KEY, valueJson: json },
    update: { valueJson: json },
  });
  return clean;
}

// ---------------------------------------------------------------- push (best effort)

async function push(userId: string, title: string, body: string, data: Record<string, string>): Promise<void> {
  try {
    await sendPushToUser(userId, { title, body, data: { type: 'FREE_ZONE_LIVE', ...data } });
  } catch {
    // push is best-effort
  }
}

// ---------------------------------------------------------------- sweep

let lastSweepAt = 0;
let sweeping: Promise<void> | null = null;

/** Closes finished windows, expires stale treatments and sends reminders. Cheap; runs at most every 15 s. */
export async function sweep(force = false): Promise<void> {
  if (!force && Date.now() - lastSweepAt < 15_000) return;
  if (sweeping) return sweeping;
  lastSweepAt = Date.now();
  sweeping = (async () => {
    const prisma = getPrisma();
    const now = new Date();
    const due = await prisma.freeZoneLiveSession.findMany({
      where: { status: 'ACTIVE', endsAt: { lte: now } },
      select: { id: true },
      take: 50,
    });
    for (const s of due) await closeSession(s.id, 'TIME_UP');

    const stale = await prisma.freeZoneLiveEntry.findMany({
      where: { status: 'CONNECTED', expiresAt: { lte: now } },
      select: { id: true },
      take: 100,
    });
    for (const e of stale) await expireEntry(e.id);

    const policy = await getLivePolicy();
    if (policy.reminderBeforeHours > 0) {
      const soon = new Date(now.getTime() + policy.reminderBeforeHours * 3_600_000);
      const remind = await prisma.freeZoneLiveEntry.findMany({
        where: { status: 'CONNECTED', reminderSentAt: null, expiresAt: { lte: soon, gt: now } },
        select: { id: true, customerUserId: true, doctorUserId: true },
        take: 100,
      });
      for (const r of remind) {
        const claimed = await prisma.freeZoneLiveEntry.updateMany({
          where: { id: r.id, reminderSentAt: null },
          data: { reminderSentAt: now },
        });
        if (claimed.count === 0) continue;
        void push(r.doctorUserId, 'ফ্রি জোন: উত্তর বাকি', 'একজন খামারির চিকিৎসা এখনো সম্পন্ন হয়নি। সময় শেষ হওয়ার আগে উত্তর দিন।', { entryId: r.id });
        void push(r.customerUserId, 'ফ্রি জোন', 'ডাক্তারের উত্তরের সময় শিগগির শেষ হবে। সময়মতো উত্তর না এলে ক্রেডিট ফেরত পাবেন।', { entryId: r.id });
      }
    }
  })()
    .catch(() => undefined)
    .finally(() => {
      sweeping = null;
    });
  return sweeping;
}

let timer: NodeJS.Timeout | null = null;
/** Background sweep once a minute (also runs lazily on every Free Zone request). */
export function startLiveSweeper(intervalMs = 60_000): void {
  if (timer || process.env.FREE_ZONE_LIVE_SWEEPER === 'off') return;
  timer = setInterval(() => void sweep(true), intervalMs);
  timer.unref();
}

/** Ends a window: nobody new may join, waiting customers get their credit back, connected ones stay open. */
async function closeSession(sessionId: string, reason: 'TIME_UP' | 'DOCTOR' | 'ADMIN'): Promise<boolean> {
  const prisma = getPrisma();
  const now = new Date();
  const waiting = await prisma.$transaction(async (tx) => {
    const closed = await tx.freeZoneLiveSession.updateMany({
      where: { id: sessionId, status: 'ACTIVE' },
      data: { status: 'ENDED', closeReason: reason, endedAt: now },
    });
    if (closed.count === 0) return null;
    const rows = await tx.freeZoneLiveEntry.findMany({ where: { sessionId, status: 'WAITING' }, select: { id: true, customerUserId: true } });
    await tx.freeZoneLiveEntry.updateMany({
      where: { sessionId, status: 'WAITING' },
      data: { status: 'EXPIRED_UNSERVED', creditState: 'RELEASED', closedAt: now },
    });
    await tx.freeZoneLiveEntry.updateMany({
      where: { sessionId, status: 'CONNECTED' },
      data: { onCall: false, pendingSince: now },
    });
    return rows;
  });
  if (!waiting) return false;
  for (const w of waiting) {
    void push(w.customerUserId, 'ফ্রি জোন সেশন শেষ', 'ডাক্তারের ফ্রি জোন সেশন শেষ হয়েছে। আপনার ক্রেডিট ফেরত দেওয়া হয়েছে, অন্য ডাক্তারের লাইনে যোগ দিতে পারেন।', { entryId: w.id });
  }
  return true;
}

async function setConsultationStatus(consultationId: string | null, to: 'COMPLETED' | 'NO_SHOW_PATIENT' | 'NO_SHOW_DOCTOR', actorUserId: string | null, reason: string) {
  if (!consultationId) return;
  const prisma = getPrisma();
  const now = new Date();
  const changed = await prisma.telemedConsultation.updateMany({
    where: { id: consultationId, status: 'IN_PROGRESS' },
    data: { status: to, ...(to === 'COMPLETED' ? { completedAt: now } : { cancelledAt: now }) },
  });
  if (changed.count > 0) {
    await prisma.telemedConsultationEvent.create({
      data: { consultationId, fromStatus: 'IN_PROGRESS', toStatus: to, actorUserId, reason },
    });
  }
}

async function expireEntry(entryId: string): Promise<void> {
  const prisma = getPrisma();
  const now = new Date();
  const row = await prisma.freeZoneLiveEntry.findUnique({ where: { id: entryId }, select: { customerUserId: true, doctorUserId: true, consultationId: true } });
  if (!row) return;
  const changed = await prisma.freeZoneLiveEntry.updateMany({
    where: { id: entryId, status: 'CONNECTED' },
    data: { status: 'EXPIRED', creditState: 'RELEASED', onCall: false, closedAt: now },
  });
  if (changed.count === 0) return;
  await setConsultationStatus(row.consultationId, 'NO_SHOW_DOCTOR', null, 'FREE_ZONE_PENDING_EXPIRED');
  void push(row.customerUserId, 'ফ্রি জোন', 'ডাক্তার নির্ধারিত সময়ের মধ্যে চিকিৎসা সম্পন্ন করেননি। আপনার ক্রেডিট ফেরত দেওয়া হয়েছে।', { entryId });
  void push(row.doctorUserId, 'ফ্রি জোন', 'একটি অসম্পন্ন চিকিৎসার সময় শেষ হয়েছে; খামারির ক্রেডিট ফেরত গেছে।', { entryId });
}

// ---------------------------------------------------------------- credits

async function creditBalance(customerUserId: string, policy: FreeZoneLivePolicy, now = new Date()) {
  const prisma = getPrisma();
  const since = new Date(Math.min(dhakaMonthStart(now).getTime(), now.getTime() - 8 * 86_400_000));
  const monthStart = dhakaMonthStart(now);
  const monthEnd = nextDhakaMonthStart(now);
  const [uses, grants, activity] = await Promise.all([
    prisma.freeZoneLiveEntry.findMany({
      where: { customerUserId, creditState: { in: ['RESERVED', 'CONSUMED'] }, joinedAt: { gte: since } },
      select: { joinedAt: true, creditSource: true },
    }),
    prisma.freeZoneCreditGrant.aggregate({ where: { customerUserId, monthKey: dhakaMonthKey(now) }, _sum: { amount: true } }),
    activityCounts(customerUserId, monthStart, monthEnd),
  ]);
  const adminBonus = Math.max(0, grants._sum.amount ?? 0);
  const activityBonus = activityBonusCredits(policy.activityBonus, activity);
  const balance = computeCredits({
    now,
    policy,
    uses: uses.map((u) => ({ at: u.joinedAt, source: u.creditSource === 'BONUS' ? 'BONUS' : 'BASE' })),
    bonusEarned: adminBonus + activityBonus,
  });
  return { ...balance, bonus: { activity: activityBonus, admin: adminBonus, activityCounts: activity } };
}

async function activityCounts(userId: string, from: Date, to: Date) {
  const prisma = getPrisma();
  try {
    const [posts, comments, followers] = await Promise.all([
      prisma.communityPost.count({ where: { authorId: userId, status: 'PUBLISHED', createdAt: { gte: from, lt: to } } }),
      prisma.communityComment.count({ where: { authorId: userId, status: 'PUBLISHED', createdAt: { gte: from, lt: to } } }),
      prisma.communityFollow.count({ where: { followingId: userId } }),
    ]);
    return { posts, comments, followers };
  } catch {
    // Community tables missing (migration not applied yet): no activity bonus.
    return { posts: 0, comments: 0, followers: 0 };
  }
}

export type CreditView = CreditBalance & { bonus: { activity: number; admin: number; activityCounts: { posts: number; comments: number; followers: number } } };

// ---------------------------------------------------------------- shared lookups

type DoctorCard = {
  userId: string;
  profileId: string | null;
  name: string;
  photoUrl: string | null;
  specialization: string | null;
  degree: string | null;
  ratingAvg: number;
  ratingCount: number;
  speciesFocus: string[];
};

async function doctorCards(userIds: string[]): Promise<Map<string, DoctorCard>> {
  const ids = [...new Set(userIds)];
  if (ids.length === 0) return new Map();
  const rows = await getPrisma().doctorProfile.findMany({
    where: { userId: { in: ids } },
    select: { id: true, userId: true, displayName: true, profilePhotoUrl: true, specialization: true, degree: true, ratingAvg: true, ratingCount: true, speciesFocus: true },
  });
  const map = new Map<string, DoctorCard>();
  for (const r of rows) {
    map.set(r.userId, {
      userId: r.userId,
      profileId: r.id,
      name: r.displayName?.trim() || 'ডাক্তার',
      photoUrl: r.profilePhotoUrl,
      specialization: r.specialization,
      degree: r.degree,
      ratingAvg: Number(r.ratingAvg.toString()),
      ratingCount: r.ratingCount,
      speciesFocus: r.speciesFocus,
    });
  }
  for (const id of ids) {
    if (!map.has(id)) map.set(id, { userId: id, profileId: null, name: 'ডাক্তার', photoUrl: null, specialization: null, degree: null, ratingAvg: 0, ratingCount: 0, speciesFocus: [] });
  }
  return map;
}

async function customerCards(customerIds: string[]) {
  const ids = [...new Set(customerIds)];
  if (ids.length === 0) return new Map<string, { name: string; photoUrl: string | null; village: string | null }>();
  const rows = await getPrisma().customerProfile.findMany({
    where: { id: { in: ids } },
    select: { id: true, displayName: true, profilePhotoThumbUrl: true, profilePhotoUrl: true, primaryVillageName: true },
  });
  return new Map(rows.map((r) => [r.id, { name: r.displayName?.trim() || 'খামারি', photoUrl: r.profilePhotoThumbUrl ?? r.profilePhotoUrl, village: r.primaryVillageName }]));
}

async function animalCards(animalIds: string[]) {
  const ids = [...new Set(animalIds)];
  if (ids.length === 0) return new Map<string, { id: string; name: string | null; tagNumber: string | null; speciesBn: string; speciesEn: string }>();
  const rows = await getPrisma().animal.findMany({
    where: { id: { in: ids } },
    select: { id: true, name: true, tagNumber: true, species: { select: { labelBn: true, labelEn: true } } },
  });
  return new Map(rows.map((r) => [r.id, { id: r.id, name: r.name, tagNumber: r.tagNumber, speciesBn: r.species.labelBn, speciesEn: r.species.labelEn }]));
}

const isoOrNull = (d: Date | null) => (d ? d.toISOString() : null);

// ---------------------------------------------------------------- customer

/** Doctors whose Free Zone is open right now. */
export async function listLiveDoctors() {
  await sweep();
  const prisma = getPrisma();
  const policy = await getLivePolicy();
  if (!policy.enabled) return { enabled: false, items: [] };
  const now = new Date();
  const sessions = await prisma.freeZoneLiveSession.findMany({
    where: { status: 'ACTIVE', endsAt: { gt: now } },
    orderBy: { startedAt: 'desc' },
    take: 100,
    select: { id: true, doctorUserId: true, startedAt: true, endsAt: true, durationMinutes: true },
  });
  const ids = sessions.map((s) => s.id);
  const [waiting, onCall, cards] = await Promise.all([
    ids.length ? prisma.freeZoneLiveEntry.groupBy({ by: ['sessionId'], where: { sessionId: { in: ids }, status: 'WAITING' }, _count: { _all: true } }) : [],
    ids.length ? prisma.freeZoneLiveEntry.findMany({ where: { sessionId: { in: ids }, status: 'CONNECTED', onCall: true }, select: { sessionId: true } }) : [],
    doctorCards(sessions.map((s) => s.doctorUserId)),
  ]);
  const waitingBy = new Map(waiting.map((w) => [w.sessionId, w._count._all]));
  const onCallSet = new Set(onCall.map((o) => o.sessionId));
  return {
    enabled: true,
    items: sessions.map((s) => ({
      sessionId: s.id,
      doctor: cards.get(s.doctorUserId)!,
      startedAt: s.startedAt.toISOString(),
      endsAt: s.endsAt.toISOString(),
      minutesLeft: Math.max(0, Math.ceil((s.endsAt.getTime() - now.getTime()) / 60_000)),
      waiting: waitingBy.get(s.id) ?? 0,
      onCall: onCallSet.has(s.id),
      estimatedWaitMinutes: estimateWaitMinutes((waitingBy.get(s.id) ?? 0) + 1, policy.avgMinutesPerPatient, onCallSet.has(s.id)),
    })),
  };
}

export async function liveDoctorDetail(sessionId: string, customerUserId: string): Promise<LiveResult<unknown>> {
  await sweep();
  const list = await listLiveDoctors();
  const item = list.items.find((i) => i.sessionId === sessionId);
  if (!item) return fail(404, 'SESSION_CLOSED', 'এই ডাক্তারের ফ্রি জোন এখন খোলা নেই।');
  const policy = await getLivePolicy();
  return ok({ ...item, credits: await creditBalance(customerUserId, policy) });
}

type EntryRow = Prisma.FreeZoneLiveEntryGetPayload<{ include: { session: { select: { status: true; endsAt: true } } } }>;

async function customerEntryViews(rows: EntryRow[], policy: FreeZoneLivePolicy) {
  const prisma = getPrisma();
  const [cards, animals, reviews] = await Promise.all([
    doctorCards(rows.map((r) => r.doctorUserId)),
    animalCards(rows.map((r) => r.animalId).filter((x): x is string => !!x)),
    rows.length
      ? prisma.freeZoneReview.findMany({ where: { requestId: { in: rows.map((r) => reviewKey(r.id)) } }, select: { requestId: true, rating: true } })
      : [],
  ]);
  const rated = new Map(reviews.map((r) => [r.requestId, r.rating]));
  const views = [];
  for (const r of rows) {
    let position: number | null = null;
    let waitMinutes: number | null = null;
    if (r.status === 'WAITING') {
      const [ahead, busy] = await Promise.all([
        prisma.freeZoneLiveEntry.count({ where: { sessionId: r.sessionId, status: 'WAITING', joinedAt: { lt: r.joinedAt } } }),
        prisma.freeZoneLiveEntry.count({ where: { sessionId: r.sessionId, status: 'CONNECTED', onCall: true } }),
      ]);
      position = ahead + 1;
      waitMinutes = estimateWaitMinutes(position, policy.avgMinutesPerPatient, busy > 0);
    }
    views.push({
      id: r.id,
      status: r.status,
      sessionId: r.sessionId,
      sessionActive: r.session.status === 'ACTIVE' && r.session.endsAt > new Date(),
      sessionEndsAt: r.session.endsAt.toISOString(),
      doctor: cards.get(r.doctorUserId)!,
      animal: r.animalId ? (animals.get(r.animalId) ?? null) : null,
      position,
      waitMinutes,
      onCall: r.onCall,
      intakeText: r.intakeText,
      intakePhotoUrls: r.intakePhotoIds.map(photoUrl),
      consultationId: r.consultationId,
      creditSource: r.creditSource,
      creditState: r.creditState,
      joinedAt: r.joinedAt.toISOString(),
      connectedAt: isoOrNull(r.connectedAt),
      expiresAt: isoOrNull(r.expiresAt),
      completedAt: isoOrNull(r.completedAt),
      closedAt: isoOrNull(r.closedAt),
      rating: rated.get(reviewKey(r.id)) ?? null,
    });
  }
  return views;
}

/** The customer's credits, current place (waiting / connected) and history. */
export async function customerState(customerUserId: string) {
  await sweep();
  const prisma = getPrisma();
  const policy = await getLivePolicy();
  const [credits, open, history] = await Promise.all([
    creditBalance(customerUserId, policy),
    prisma.freeZoneLiveEntry.findMany({
      where: { customerUserId, status: { in: ['WAITING', 'CONNECTED'] } },
      orderBy: { joinedAt: 'desc' },
      include: { session: { select: { status: true, endsAt: true } } },
    }),
    prisma.freeZoneLiveEntry.findMany({
      where: { customerUserId, status: { notIn: ['WAITING', 'CONNECTED'] } },
      orderBy: { joinedAt: 'desc' },
      take: 20,
      include: { session: { select: { status: true, endsAt: true } } },
    }),
  ]);
  return {
    enabled: policy.enabled,
    pendingMaxHours: policy.pendingMaxHours,
    credits,
    open: await customerEntryViews(open, policy),
    history: await customerEntryViews(history, policy),
  };
}

export type IntakeInput = { text?: string | undefined; photoIds?: string[] | undefined; animalId?: string | null | undefined };

async function cleanIntake(customerId: string, customerUserId: string, input: IntakeInput): Promise<LiveResult<{ text: string | null; photoIds: string[]; animalId: string | null }>> {
  const prisma = getPrisma();
  const text = input.text?.trim() ? input.text.trim().slice(0, 1500) : null;
  const photoIds = [...new Set(input.photoIds ?? [])];
  if (photoIds.length > MAX_PHOTOS) return fail(422, 'TOO_MANY_PHOTOS', `সর্বোচ্চ ${MAX_PHOTOS}টি ছবি দেওয়া যাবে।`);
  if (photoIds.length) {
    const owned = await prisma.uploadedFile.count({ where: { id: { in: photoIds }, ownerUserId: customerUserId, status: 'ACTIVE' } });
    if (owned !== photoIds.length) return fail(422, 'INVALID_PHOTO', 'ছবিগুলো আবার আপলোড করুন।');
  }
  let animalId: string | null = null;
  if (input.animalId) {
    const animal = await prisma.animal.findFirst({ where: { id: input.animalId, ownerId: customerId }, select: { id: true } });
    if (!animal) return fail(422, 'INVALID_ANIMAL', 'প্রাণীটি আপনার তালিকায় পাওয়া যায়নি।');
    animalId = animal.id;
  }
  return ok({ text, photoIds, animalId });
}

function isSerializationConflict(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && (err.code === 'P2034' || err.code === 'P2002');
}

/** Joins a doctor's queue, reserving one credit. */
export async function joinQueue(customerId: string, customerUserId: string, sessionId: string, input: IntakeInput): Promise<LiveResult<{ entryId: string; position: number }>> {
  await sweep();
  const policy = await getLivePolicy();
  if (!policy.enabled) return DISABLED();
  const intake = await cleanIntake(customerId, customerUserId, input);
  if (!intake.ok) return intake;
  if (!intake.data.text && intake.data.photoIds.length === 0) return fail(422, 'INTAKE_REQUIRED', 'সমস্যাটি সংক্ষেপে লিখুন বা ছবি দিন।');
  const prisma = getPrisma();
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const result = await prisma.$transaction(
        async (tx): Promise<LiveResult<{ entryId: string; position: number; doctorUserId: string }>> => {
          const now = new Date();
          const session = await tx.freeZoneLiveSession.findUnique({ where: { id: sessionId }, select: { status: true, endsAt: true, doctorUserId: true } });
          if (!session || session.status !== 'ACTIVE' || session.endsAt <= now) return fail(409, 'SESSION_CLOSED', 'এই ডাক্তারের ফ্রি জোন এখন খোলা নেই।');
          if (session.doctorUserId === customerUserId) return fail(409, 'OWN_SESSION', 'নিজের ফ্রি জোনে যোগ দেওয়া যায় না।');
          const open = await tx.freeZoneLiveEntry.findFirst({ where: { customerUserId, status: { in: ['WAITING', 'CONNECTED'] } }, select: { status: true } });
          if (open?.status === 'WAITING') return fail(409, 'ALREADY_WAITING', 'আপনি আগেই একটি লাইনে আছেন।');
          if (open?.status === 'CONNECTED') return fail(409, 'PENDING_TREATMENT', 'আগের চিকিৎসাটি শেষ না হওয়া পর্যন্ত নতুন লাইনে যোগ দেওয়া যাবে না।');
          const credits = await creditBalance(customerUserId, policy, now);
          if (!credits.nextSource) {
            return fail(409, 'NO_CREDIT', 'এখন আপনার কোনো ফ্রি ক্রেডিট নেই। পরের সপ্তাহে নতুন ক্রেডিট পাবেন।');
          }
          const source: CreditSource = credits.nextSource;
          const entry = await tx.freeZoneLiveEntry.create({
            data: {
              sessionId,
              doctorUserId: session.doctorUserId,
              customerId,
              customerUserId,
              creditSource: source,
              intakeText: intake.data.text,
              intakePhotoIds: intake.data.photoIds,
              animalId: intake.data.animalId,
            },
            select: { id: true, joinedAt: true },
          });
          const ahead = await tx.freeZoneLiveEntry.count({ where: { sessionId, status: 'WAITING', joinedAt: { lt: entry.joinedAt } } });
          return ok({ entryId: entry.id, position: ahead + 1, doctorUserId: session.doctorUserId });
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      );
      if (result.ok) {
        void push(result.data.doctorUserId, 'ফ্রি জোন: নতুন খামারি', 'একজন খামারি আপনার ফ্রি জোনের লাইনে যোগ দিয়েছেন।', { entryId: result.data.entryId });
        return ok({ entryId: result.data.entryId, position: result.data.position });
      }
      return result;
    } catch (err) {
      if (isSerializationConflict(err) && attempt < 2) continue;
      throw err;
    }
  }
  return fail(409, 'BUSY', 'আবার চেষ্টা করুন।');
}

/** Adds to / replaces the intake while waiting or connected. */
export async function updateIntake(customerId: string, customerUserId: string, entryId: string, input: IntakeInput): Promise<LiveResult<{ entryId: string }>> {
  const prisma = getPrisma();
  const row = await prisma.freeZoneLiveEntry.findUnique({ where: { id: entryId }, select: { customerUserId: true, status: true } });
  if (!row || row.customerUserId !== customerUserId) return fail(404, 'NOT_FOUND', 'পাওয়া যায়নি।');
  if (row.status !== 'WAITING' && row.status !== 'CONNECTED') return fail(409, 'CLOSED', 'এই চিকিৎসাটি আর খোলা নেই।');
  const intake = await cleanIntake(customerId, customerUserId, input);
  if (!intake.ok) return intake;
  await prisma.freeZoneLiveEntry.update({
    where: { id: entryId },
    data: {
      ...(input.text !== undefined ? { intakeText: intake.data.text } : {}),
      ...(input.photoIds !== undefined ? { intakePhotoIds: intake.data.photoIds } : {}),
      ...(input.animalId !== undefined ? { animalId: intake.data.animalId } : {}),
    },
  });
  return ok({ entryId });
}

/** Leaves the queue before being connected; the credit goes back. */
export async function leaveQueue(customerUserId: string, entryId: string): Promise<LiveResult<{ entryId: string }>> {
  const prisma = getPrisma();
  const changed = await prisma.freeZoneLiveEntry.updateMany({
    where: { id: entryId, customerUserId, status: 'WAITING' },
    data: { status: 'CANCELLED', creditState: 'RELEASED', closedAt: new Date() },
  });
  if (changed.count === 0) return fail(409, 'NOT_WAITING', 'লাইন থেকে বের হওয়া যায়নি — ডাক্তার হয়তো আগেই কানেক্ট করেছেন।');
  return ok({ entryId });
}

/** Rates a completed treatment once; counts in the doctor's overall rating with the Free Zone weight. */
export async function rateEntry(customerId: string, customerUserId: string, entryId: string, rating: number, comment?: string): Promise<LiveResult<{ ok: true }>> {
  const prisma = getPrisma();
  const row = await prisma.freeZoneLiveEntry.findUnique({ where: { id: entryId }, select: { customerUserId: true, status: true, doctorUserId: true } });
  if (!row || row.customerUserId !== customerUserId) return fail(404, 'NOT_FOUND', 'পাওয়া যায়নি।');
  if (row.status !== 'COMPLETED') return fail(422, 'NOT_COMPLETED', 'চিকিৎসা সম্পন্ন হওয়ার পর রেটিং দেওয়া যাবে।');
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) return fail(422, 'INVALID_RATING', 'রেটিং ১ থেকে ৫ এর মধ্যে দিন।');
  const key = reviewKey(entryId);
  try {
    await prisma.freeZoneReview.create({ data: { requestId: key, customerId, doctorUserId: row.doctorUserId, rating, comment: comment?.trim() || null } });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') return fail(409, 'ALREADY_RATED', 'আপনি আগেই রেটিং দিয়েছেন।');
    throw err;
  }
  try {
    await prisma.pointLedger.create({ data: { userId: row.doctorUserId, eventType: `RATING_${rating}`, refId: key, points: 0 } });
  } catch {
    // already recorded
  }
  if (rating === 5) await awardPoints(row.doctorUserId, 'FIVE_STAR_RATING', key);
  await recomputeDoctorRating(row.doctorUserId);
  return ok({ ok: true });
}

// ---------------------------------------------------------------- rating

/** Writes the doctor's overall rating: paid reviews once, Free Zone reviews with the policy weight. */
export async function recomputeDoctorRating(doctorUserId: string): Promise<void> {
  const prisma = getPrisma();
  const profile = await prisma.doctorProfile.findUnique({ where: { userId: doctorUserId }, select: { id: true } });
  if (!profile) return;
  const policy = await getLivePolicy();
  const [general, offering, free] = await Promise.all([
    prisma.review.aggregate({ where: { doctorId: profile.id, status: 'APPROVED' }, _sum: { rating: true }, _count: { _all: true } }),
    prisma.providerServiceReview.aggregate({
      where: { status: 'APPROVED', offering: { kind: 'DOCTOR', providerId: profile.id } },
      _sum: { rating: true },
      _count: { _all: true },
    }),
    prisma.freeZoneReview.aggregate({ where: { doctorUserId, status: 'APPROVED' }, _sum: { rating: true }, _count: { _all: true } }),
  ]);
  const r = combinedRating({
    paidSum: (general._sum.rating ?? 0) + (offering._sum.rating ?? 0),
    paidCount: general._count._all + offering._count._all,
    freeSum: free._sum.rating ?? 0,
    freeCount: free._count._all,
    weight: policy.ratingWeight,
  });
  await prisma.doctorProfile.update({ where: { id: profile.id }, data: { ratingAvg: new Prisma.Decimal(r.avg.toFixed(2)), ratingCount: r.count } });
}

// ---------------------------------------------------------------- doctor

async function doctorAccess(doctorUserId: string, policy: FreeZoneLivePolicy): Promise<{ allowed: boolean; reason: string | null }> {
  const prisma = getPrisma();
  const [profile, access] = await Promise.all([
    prisma.doctorProfile.findUnique({ where: { userId: doctorUserId }, select: { providerStatus: true } }),
    prisma.freeZoneDoctorAccess.findUnique({ where: { userId: doctorUserId }, select: { allowed: true } }),
  ]);
  if (!profile) return { allowed: false, reason: 'শুধু নিবন্ধিত ডাক্তাররা ফ্রি জোন চালু করতে পারেন।' };
  if (profile.providerStatus !== 'ACTIVE') return { allowed: false, reason: 'আপনার প্রোফাইল অনুমোদনের পর ফ্রি জোন চালু করতে পারবেন।' };
  if (policy.requireDoctorAccess && !access?.allowed) return { allowed: false, reason: 'ফ্রি জোন চালুর অনুমতি অ্যাডমিন এখনো দেননি।' };
  return { allowed: true, reason: null };
}

type DoctorEntryRow = Prisma.FreeZoneLiveEntryGetPayload<object>;

async function doctorEntryViews(rows: DoctorEntryRow[]) {
  const [customers, animals] = await Promise.all([
    customerCards(rows.map((r) => r.customerId)),
    animalCards(rows.map((r) => r.animalId).filter((x): x is string => !!x)),
  ]);
  return rows.map((r, i) => ({
    id: r.id,
    status: r.status,
    position: r.status === 'WAITING' ? i + 1 : null,
    customer: customers.get(r.customerId) ?? { name: 'খামারি', photoUrl: null, village: null },
    animal: r.animalId ? (animals.get(r.animalId) ?? null) : null,
    intakeText: r.intakeText,
    intakePhotoUrls: r.intakePhotoIds.map(photoUrl),
    onCall: r.onCall,
    consultationId: r.consultationId,
    joinedAt: r.joinedAt.toISOString(),
    connectedAt: isoOrNull(r.connectedAt),
    expiresAt: isoOrNull(r.expiresAt),
    completedAt: isoOrNull(r.completedAt),
  }));
}

/** Everything the doctor's Free Zone screen needs. */
export async function doctorDashboard(doctorUserId: string) {
  await sweep();
  const prisma = getPrisma();
  const policy = await getLivePolicy();
  const access = await doctorAccess(doctorUserId, policy);
  const session = await prisma.freeZoneLiveSession.findFirst({
    where: { doctorUserId, status: 'ACTIVE' },
    select: { id: true, startedAt: true, endsAt: true, durationMinutes: true },
  });
  const [waiting, connected, todayDone] = await Promise.all([
    session ? prisma.freeZoneLiveEntry.findMany({ where: { sessionId: session.id, status: 'WAITING' }, orderBy: { joinedAt: 'asc' } }) : [],
    prisma.freeZoneLiveEntry.findMany({ where: { doctorUserId, status: 'CONNECTED' }, orderBy: { connectedAt: 'asc' } }),
    prisma.freeZoneLiveEntry.count({ where: { doctorUserId, status: 'COMPLETED', completedAt: { gte: new Date(Date.now() - 86_400_000) } } }),
  ]);
  const onCallRows = connected.filter((c) => c.onCall);
  const pendingRows = connected.filter((c) => !c.onCall);
  const points = await prisma.pointLedger.aggregate({ where: { userId: doctorUserId }, _sum: { points: true } });
  return {
    enabled: policy.enabled,
    access,
    durationOptions: policy.durationOptions,
    pendingMaxHours: policy.pendingMaxHours,
    session: session
      ? { id: session.id, startedAt: session.startedAt.toISOString(), endsAt: session.endsAt.toISOString(), durationMinutes: session.durationMinutes }
      : null,
    onCall: (await doctorEntryViews(onCallRows))[0] ?? null,
    waiting: await doctorEntryViews(waiting),
    pending: await doctorEntryViews(pendingRows),
    stats: { completedLast24h: todayDone, points: points._sum.points ?? 0 },
  };
}

export async function startSession(doctorUserId: string, minutes: number): Promise<LiveResult<{ sessionId: string; endsAt: string }>> {
  await sweep(true);
  const policy = await getLivePolicy();
  if (!policy.enabled) return DISABLED();
  const access = await doctorAccess(doctorUserId, policy);
  if (!access.allowed) return fail(403, 'NOT_ALLOWED', access.reason ?? 'অনুমতি নেই।');
  const duration = allowedDuration(minutes, policy.durationOptions);
  if (!duration) return fail(422, 'INVALID_DURATION', 'এই সময়সীমা বেছে নেওয়া যাবে না।');
  const prisma = getPrisma();
  const existing = await prisma.freeZoneLiveSession.findFirst({ where: { doctorUserId, status: 'ACTIVE' }, select: { id: true } });
  if (existing) return fail(409, 'ALREADY_OPEN', 'আপনার ফ্রি জোন আগেই চালু আছে।');
  const now = new Date();
  const s = await prisma.freeZoneLiveSession.create({
    data: { doctorUserId, durationMinutes: duration, startedAt: now, endsAt: new Date(now.getTime() + duration * 60_000) },
    select: { id: true, endsAt: true },
  });
  return ok({ sessionId: s.id, endsAt: s.endsAt.toISOString() });
}

export async function stopSession(doctorUserId: string): Promise<LiveResult<{ stopped: boolean }>> {
  const s = await getPrisma().freeZoneLiveSession.findFirst({ where: { doctorUserId, status: 'ACTIVE' }, select: { id: true } });
  if (!s) return fail(409, 'NOT_OPEN', 'আপনার ফ্রি জোন চালু নেই।');
  return ok({ stopped: await closeSession(s.id, 'DOCTOR') });
}

/** Takes the next customer in the queue: opens a fee-free telemedicine consultation for chat and call. */
export async function connectNext(doctorUserId: string, entryId?: string): Promise<LiveResult<{ entryId: string; consultationId: string }>> {
  await sweep();
  const policy = await getLivePolicy();
  const prisma = getPrisma();
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const result = await prisma.$transaction(
        async (tx): Promise<LiveResult<{ entryId: string; consultationId: string; customerUserId: string }>> => {
          const now = new Date();
          const session = await tx.freeZoneLiveSession.findFirst({ where: { doctorUserId, status: 'ACTIVE', endsAt: { gt: now } }, select: { id: true } });
          if (!session) return fail(409, 'NOT_OPEN', 'ফ্রি জোন চালু না থাকলে নতুন কাউকে কানেক্ট করা যাবে না।');
          const busy = await tx.freeZoneLiveEntry.findFirst({ where: { doctorUserId, status: 'CONNECTED', onCall: true }, select: { id: true } });
          if (busy) return fail(409, 'ON_CALL', 'আগে চলমান রোগীর চিকিৎসা সম্পন্ন করুন, নো-শো দিন বা পেন্ডিং-এ রাখুন।');
          const head = await tx.freeZoneLiveEntry.findFirst({ where: { sessionId: session.id, status: 'WAITING' }, orderBy: { joinedAt: 'asc' } });
          if (!head) return fail(404, 'QUEUE_EMPTY', 'লাইনে কেউ নেই।');
          if (entryId && entryId !== head.id) return fail(409, 'NOT_NEXT', 'লাইনের ক্রম অনুযায়ী প্রথমজনকে কানেক্ট করুন।');
          const consultation = await tx.telemedConsultation.create({
            data: {
              mode: 'INSTANT',
              status: 'IN_PROGRESS',
              patientUserId: head.customerUserId,
              doctorUserId,
              feePoisha: BigInt(0),
              acceptedAt: now,
              startedAt: now,
              intakeAnimalId: head.animalId,
              intakeProblem: (head.intakeText?.trim() || 'ফ্রি জোন পরামর্শ').slice(0, 500),
            },
            select: { id: true },
          });
          await tx.telemedConsultationEvent.create({
            data: { consultationId: consultation.id, fromStatus: null, toStatus: 'IN_PROGRESS', actorUserId: doctorUserId, reason: 'FREE_ZONE_CONNECTED' },
          });
          const moved = await tx.freeZoneLiveEntry.updateMany({
            where: { id: head.id, status: 'WAITING' },
            data: { status: 'CONNECTED', onCall: true, connectedAt: now, expiresAt: pendingExpiry(now, policy.pendingMaxHours), consultationId: consultation.id },
          });
          if (moved.count === 0) throw new Prisma.PrismaClientKnownRequestError('changed', { code: 'P2034', clientVersion: 'free-zone' });
          return ok({ entryId: head.id, consultationId: consultation.id, customerUserId: head.customerUserId });
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      );
      if (result.ok) {
        void push(result.data.customerUserId, 'ডাক্তার আপনাকে কানেক্ট করেছেন', 'আপনার ফ্রি জোন চিকিৎসা শুরু হয়েছে। ডাক্তারের কল বা মেসেজের জন্য অ্যাপ খোলা রাখুন।', {
          entryId: result.data.entryId,
          consultationId: result.data.consultationId,
        });
        return ok({ entryId: result.data.entryId, consultationId: result.data.consultationId });
      }
      return result;
    } catch (err) {
      if (isSerializationConflict(err) && attempt < 2) continue;
      throw err;
    }
  }
  return fail(409, 'BUSY', 'আবার চেষ্টা করুন।');
}

async function ownConnected(doctorUserId: string, entryId: string) {
  const row = await getPrisma().freeZoneLiveEntry.findUnique({
    where: { id: entryId },
    select: { doctorUserId: true, status: true, onCall: true, customerUserId: true, consultationId: true },
  });
  return row && row.doctorUserId === doctorUserId ? row : null;
}

/** Moves the on-call customer to pending (text only) so the next one can be taken. */
export async function parkEntry(doctorUserId: string, entryId: string): Promise<LiveResult<{ entryId: string }>> {
  const row = await ownConnected(doctorUserId, entryId);
  if (!row || row.status !== 'CONNECTED') return fail(404, 'NOT_FOUND', 'পাওয়া যায়নি।');
  await getPrisma().freeZoneLiveEntry.update({ where: { id: entryId }, data: { onCall: false, pendingSince: new Date() } });
  return ok({ entryId });
}

/** Finishes a treatment: the credit is consumed, the consultation completed, the doctor gets points. */
export async function completeEntry(doctorUserId: string, entryId: string, notes?: string): Promise<LiveResult<{ entryId: string }>> {
  const row = await ownConnected(doctorUserId, entryId);
  if (!row || row.status !== 'CONNECTED') return fail(404, 'NOT_FOUND', 'এই চিকিৎসাটি এখন সম্পন্ন করা যাবে না।');
  const now = new Date();
  const changed = await getPrisma().freeZoneLiveEntry.updateMany({
    where: { id: entryId, status: 'CONNECTED' },
    data: { status: 'COMPLETED', creditState: 'CONSUMED', onCall: false, completedAt: now, closedAt: now, ...(notes?.trim() ? { doctorNotes: notes.trim().slice(0, 2000) } : {}) },
  });
  if (changed.count === 0) return fail(409, 'CHANGED', 'অবস্থা বদলে গেছে, আবার দেখুন।');
  await setConsultationStatus(row.consultationId, 'COMPLETED', doctorUserId, 'FREE_ZONE_COMPLETED');
  await awardPoints(doctorUserId, 'FREE_CONSULTATION_COMPLETED', reviewKey(entryId));
  void push(row.customerUserId, 'ফ্রি জোন চিকিৎসা সম্পন্ন', 'আপনার চিকিৎসা সম্পন্ন হয়েছে। অনুগ্রহ করে ডাক্তারকে রেটিং দিন।', { entryId });
  return ok({ entryId });
}

/** The customer did not answer when it was their turn. */
export async function markNoShow(doctorUserId: string, entryId: string): Promise<LiveResult<{ entryId: string }>> {
  const row = await ownConnected(doctorUserId, entryId);
  if (!row || row.status !== 'CONNECTED') return fail(404, 'NOT_FOUND', 'পাওয়া যায়নি।');
  const policy = await getLivePolicy();
  const now = new Date();
  const changed = await getPrisma().freeZoneLiveEntry.updateMany({
    where: { id: entryId, status: 'CONNECTED' },
    data: { status: 'NO_SHOW', creditState: policy.noShowConsumesCredit ? 'CONSUMED' : 'RELEASED', onCall: false, closedAt: now },
  });
  if (changed.count === 0) return fail(409, 'CHANGED', 'অবস্থা বদলে গেছে, আবার দেখুন।');
  await setConsultationStatus(row.consultationId, 'NO_SHOW_PATIENT', doctorUserId, 'FREE_ZONE_NO_SHOW');
  void push(row.customerUserId, 'ফ্রি জোন', policy.noShowConsumesCredit
    ? 'আপনার পালা এলেও সাড়া না পাওয়ায় চিকিৎসাটি বন্ধ হয়েছে। ক্রেডিটটি ব্যবহৃত হিসেবে ধরা হয়েছে।'
    : 'আপনার পালা এলেও সাড়া না পাওয়ায় চিকিৎসাটি বন্ধ হয়েছে। ক্রেডিট ফেরত দেওয়া হয়েছে।', { entryId });
  return ok({ entryId });
}

// ---------------------------------------------------------------- admin

export async function adminLiveOverview() {
  await sweep(true);
  const prisma = getPrisma();
  const since = new Date(Date.now() - 86_400_000);
  const [sessions, pending, byStatus, policy] = await Promise.all([
    prisma.freeZoneLiveSession.findMany({ where: { status: 'ACTIVE' }, orderBy: { startedAt: 'desc' }, select: { id: true, doctorUserId: true, startedAt: true, endsAt: true, durationMinutes: true } }),
    prisma.freeZoneLiveEntry.findMany({ where: { status: 'CONNECTED' }, orderBy: { expiresAt: 'asc' }, take: 200 }),
    prisma.freeZoneLiveEntry.groupBy({ by: ['status'], where: { joinedAt: { gte: since } }, _count: { _all: true } }),
    getLivePolicy(),
  ]);
  const ids = sessions.map((s) => s.id);
  const waiting = ids.length
    ? await prisma.freeZoneLiveEntry.groupBy({ by: ['sessionId'], where: { sessionId: { in: ids }, status: 'WAITING' }, _count: { _all: true } })
    : [];
  const waitingBy = new Map(waiting.map((w) => [w.sessionId, w._count._all]));
  const cards = await doctorCards([...sessions.map((s) => s.doctorUserId), ...pending.map((p) => p.doctorUserId)]);
  const customers = await customerCards(pending.map((p) => p.customerId));
  return {
    policy,
    last24h: Object.fromEntries(byStatus.map((b) => [b.status, b._count._all])),
    sessions: sessions.map((s) => ({
      id: s.id,
      doctor: cards.get(s.doctorUserId)!,
      startedAt: s.startedAt.toISOString(),
      endsAt: s.endsAt.toISOString(),
      durationMinutes: s.durationMinutes,
      waiting: waitingBy.get(s.id) ?? 0,
      onCall: pending.some((p) => p.sessionId === s.id && p.onCall),
    })),
    connected: pending.map((p) => ({
      id: p.id,
      doctor: cards.get(p.doctorUserId)!,
      customer: customers.get(p.customerId) ?? { name: 'খামারি', photoUrl: null, village: null },
      onCall: p.onCall,
      connectedAt: isoOrNull(p.connectedAt),
      expiresAt: isoOrNull(p.expiresAt),
    })),
  };
}

export async function adminEndSession(sessionId: string): Promise<LiveResult<{ ended: boolean }>> {
  return ok({ ended: await closeSession(sessionId, 'ADMIN') });
}

export async function adminDoctorAccessList(q?: string) {
  const prisma = getPrisma();
  const term = q?.trim();
  const doctors = await prisma.doctorProfile.findMany({
    where: {
      providerStatus: 'ACTIVE',
      ...(term ? { OR: [{ displayName: { contains: term, mode: 'insensitive' } }, { user: { phone: { contains: term } } }] } : {}),
    },
    orderBy: { displayName: 'asc' },
    take: 300,
    select: { userId: true, displayName: true, specialization: true, ratingAvg: true, ratingCount: true, user: { select: { phone: true } } },
  });
  const ids = doctors.map((d) => d.userId);
  const [access, sessions, done] = await Promise.all([
    prisma.freeZoneDoctorAccess.findMany({ where: { userId: { in: ids } } }),
    ids.length ? prisma.freeZoneLiveSession.groupBy({ by: ['doctorUserId'], where: { doctorUserId: { in: ids } }, _count: { _all: true } }) : [],
    ids.length ? prisma.freeZoneLiveEntry.groupBy({ by: ['doctorUserId'], where: { doctorUserId: { in: ids }, status: 'COMPLETED' }, _count: { _all: true } }) : [],
  ]);
  const accessBy = new Map(access.map((a) => [a.userId, a]));
  const sessionsBy = new Map(sessions.map((s) => [s.doctorUserId, s._count._all]));
  const doneBy = new Map(done.map((s) => [s.doctorUserId, s._count._all]));
  return {
    items: doctors.map((d) => ({
      userId: d.userId,
      name: d.displayName || 'ডাক্তার',
      phone: d.user.phone,
      specialization: d.specialization,
      ratingAvg: Number(d.ratingAvg.toString()),
      ratingCount: d.ratingCount,
      allowed: accessBy.get(d.userId)?.allowed ?? false,
      note: accessBy.get(d.userId)?.note ?? null,
      sessions: sessionsBy.get(d.userId) ?? 0,
      completed: doneBy.get(d.userId) ?? 0,
    })),
  };
}

export async function adminSetDoctorAccess(userId: string, allowed: boolean, note: string | undefined, adminUserId: string | null): Promise<LiveResult<{ userId: string; allowed: boolean }>> {
  const prisma = getPrisma();
  const doctor = await prisma.doctorProfile.findUnique({ where: { userId }, select: { id: true } });
  if (!doctor) return fail(404, 'NOT_FOUND', 'ডাক্তার পাওয়া যায়নি।');
  await prisma.freeZoneDoctorAccess.upsert({
    where: { userId },
    create: { userId, allowed, note: note?.trim() || null, grantedByUserId: adminUserId },
    update: { allowed, note: note?.trim() || null, grantedByUserId: adminUserId },
  });
  if (!allowed) {
    const open = await prisma.freeZoneLiveSession.findFirst({ where: { doctorUserId: userId, status: 'ACTIVE' }, select: { id: true } });
    if (open) await closeSession(open.id, 'ADMIN');
  }
  return ok({ userId, allowed });
}

/** Gives a customer (found by phone) extra credits for the current Dhaka month. */
export async function adminGrantCredit(phone: string, amount: number, note: string | undefined, adminUserId: string | null): Promise<LiveResult<{ customerUserId: string; monthKey: string }>> {
  const prisma = getPrisma();
  const user = await prisma.user.findFirst({ where: { phone: phone.trim() }, select: { id: true, customerProfile: { select: { id: true } } } });
  if (!user?.customerProfile) return fail(404, 'NOT_FOUND', 'এই নম্বরে কোনো গ্রাহক পাওয়া যায়নি।');
  if (!Number.isInteger(amount) || amount < 1 || amount > 10) return fail(422, 'INVALID_AMOUNT', '১ থেকে ১০টি ক্রেডিট দেওয়া যাবে।');
  const monthKey = dhakaMonthKey(new Date());
  await prisma.freeZoneCreditGrant.create({ data: { customerUserId: user.id, monthKey, amount, note: note?.trim() || null, grantedByUserId: adminUserId } });
  void push(user.id, 'ফ্রি জোন ক্রেডিট', `আপনাকে এই মাসের জন্য ${amount}টি অতিরিক্ত ফ্রি ক্রেডিট দেওয়া হয়েছে।`, { kind: 'CREDIT' });
  return ok({ customerUserId: user.id, monthKey });
}

export async function adminRecomputeAllRatings(): Promise<{ doctors: number }> {
  const rows = await getPrisma().doctorProfile.findMany({ select: { userId: true } });
  for (const r of rows) await recomputeDoctorRating(r.userId);
  return { doctors: rows.length };
}
