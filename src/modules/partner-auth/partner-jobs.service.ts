import { onlineEarnings } from '../service-flow/earnings.service.js';
import { Prisma, ServiceRequestEventType, UserRole } from '../../generated/prisma/index.js';
import { resolvePlatformCommissionRate } from '../../legacy/web/lib/platform-commission-rate.js';
import { getPrisma } from '../../shared/database/prisma.js';
import { onFreeCompleted } from '../free-zone/free-zone.service.js';
import { appendTimelineEvent } from '../timeline/timeline.service.js';

import { createCallToken, readCallConfig, roomNameFor } from './partner-call.service.js';
import { getAiFeeSettings } from './partner-fee-settings.service.js';
import { aiMonthlyFeeFor } from './partner-fee-policy.js';
import { aiCompletedThisMonth, aiEarningsFor } from './partner-ai-earnings.js';
import {
  allowedFrom,
  checkCompleteInput,
  checkPrescription,
  computeEarnings,
  customerContactVisible,
  statusesForTab,
  type CompleteInput,
  type JobAction,
  type JobStatus,
  type JobTab,
  type RxItemInput,
} from './partner-jobs.rules.js';
import { PARTNER_ROLES, type PartnerRole } from './partner-roles.js';

export type JobResult<T> =
  | { ok: true; data: T }
  | { ok: false; httpStatus: number; code: string; message: string };

const fail = (httpStatus: number, code: string, message: string): JobResult<never> => ({
  ok: false,
  httpStatus,
  code,
  message,
});

type Who = {
  userId: string;
  doctorId: string | null;
  techId: string | null;
  primary: PartnerRole;
  displayName: string;
};

async function whoIs(userId: string): Promise<Who | null> {
  const prisma = getPrisma();
  const [d, t, w] = await Promise.all([
    prisma.doctorProfile.findUnique({
      where: { userId },
      select: { id: true, providerStatus: true, displayName: true },
    }),
    prisma.aiTechnicianProfile.findUnique({
      where: { userId },
      select: { id: true, providerStatus: true, displayName: true },
    }),
    prisma.healthWorkerProfile.findUnique({ where: { userId }, select: { id: true, providerStatus: true } }),
  ]);
  const doctorId = d?.providerStatus === 'ACTIVE' ? d.id : null;
  const techId = t?.providerStatus === 'ACTIVE' ? t.id : null;
  if (!doctorId && !techId && !w) return null;
  const primary = PARTNER_ROLES.find((r) =>
    r === 'DOCTOR' ? Boolean(d) : r === 'AI_TECHNICIAN' ? Boolean(t) : Boolean(w),
  ) as PartnerRole;
  return { userId, doctorId, techId, primary, displayName: d?.displayName ?? t?.displayName ?? 'সেবাদাতা' };
}

const mine = (w: Who): Prisma.ServiceRequestWhereInput => ({
  OR: [
    ...(w.doctorId ? [{ assignedDoctorId: w.doctorId }] : []),
    ...(w.techId ? [{ assignedTechnicianId: w.techId }] : []),
  ],
});

const NOT_ACTIVE = () => fail(409, 'NOT_APPROVED', 'অনুমোদিত সেবাদাতা হিসেবে এই সুবিধা পাবেন।');

const jobSelect = {
  id: true,
  status: true,
  serviceType: true,
  isEmergency: true,
  urgency: true,
  problemOrSymptom: true,
  description: true,
  locationText: true,
  preferredTime: true,
  scheduledStart: true,
  submittedAt: true,
  assignedAt: true,
  startedAt: true,
  completedAt: true,
  assignedDoctorId: true,
  assignedTechnicianId: true,
  customerId: true,
  animalId: true,
  animal: { select: { name: true, species: { select: { labelBn: true } }, breed: { select: { labelBn: true } }, breedNote: true } },
  customer: { select: { displayName: true, user: { select: { phone: true } } } },
} satisfies Prisma.ServiceRequestSelect;

type JobRow = Prisma.ServiceRequestGetPayload<{ select: typeof jobSelect }>;

export type JobView = {
  id: string;
  status: JobStatus;
  serviceType: string;
  isEmergency: boolean;
  urgency: string | null;
  symptoms: string | null;
  description: string | null;
  location: string | null;
  preferredTime: string | null;
  scheduledStart: string | null;
  submittedAt: string;
  startedAt: string | null;
  completedAt: string | null;
  /** Null when the owner booked without a registered animal. */
  animal: { name: string; species: string; breed: string | null } | null;
  customerId: string;
  animalId: string | null;
  customerName: string;
  /** Only after the partner accepted the job. */
  customerPhone: string | null;
  canCall: boolean;
};

function toJob(r: JobRow): JobView {
  const status = r.status as JobStatus;
  return {
    id: r.id,
    status,
    serviceType: r.serviceType,
    isEmergency: r.isEmergency,
    urgency: r.urgency,
    symptoms: r.problemOrSymptom,
    description: r.description,
    location: r.locationText,
    preferredTime: r.preferredTime,
    scheduledStart: r.scheduledStart?.toISOString() ?? null,
    submittedAt: r.submittedAt.toISOString(),
    startedAt: r.startedAt?.toISOString() ?? null,
    completedAt: r.completedAt?.toISOString() ?? null,
    animal: r.animal
      ? { name: r.animal.name ?? '', species: r.animal.species.labelBn, breed: r.animal.breed?.labelBn ?? r.animal.breedNote ?? null }
      : null,
    customerId: r.customerId,
    animalId: r.animalId,
    customerName: r.customer.displayName,
    customerPhone: customerContactVisible(status) ? (r.customer.user.phone ?? null) : null,
    canCall: status === 'ACCEPTED' || status === 'IN_PROGRESS',
  };
}

export async function listJobs(
  userId: string,
  tab: JobTab,
  limit: number,
  offset: number,
): Promise<JobResult<{ jobs: JobView[]; total: number }>> {
  const who = await whoIs(userId);
  if (!who || (!who.doctorId && !who.techId)) return NOT_ACTIVE();
  const where: Prisma.ServiceRequestWhereInput = { AND: [mine(who), { status: { in: statusesForTab(tab) } }] };
  const prisma = getPrisma();
  const [rows, total] = await Promise.all([
    prisma.serviceRequest.findMany({
      where,
      select: jobSelect,
      orderBy: [{ isEmergency: 'desc' }, { submittedAt: 'desc' }],
      take: limit,
      skip: offset,
    }),
    prisma.serviceRequest.count({ where }),
  ]);
  return { ok: true, data: { jobs: rows.map(toJob), total } };
}

async function loadMine(who: Who, id: string): Promise<JobRow | null> {
  return getPrisma().serviceRequest.findFirst({ where: { AND: [{ id }, mine(who)] }, select: jobSelect });
}

export async function getJob(userId: string, id: string): Promise<JobResult<{ job: JobView; prescriptionCount: number }>> {
  const who = await whoIs(userId);
  if (!who || (!who.doctorId && !who.techId)) return NOT_ACTIVE();
  const row = await loadMine(who, id);
  if (!row) return fail(404, 'NOT_FOUND', 'কাজটি পাওয়া যায়নি।');
  const prescriptionCount = await getPrisma().prescription.count({ where: { serviceRequestId: id } });
  return { ok: true, data: { job: toJob(row), prescriptionCount } };
}

function actorRole(who: Who, row: JobRow): UserRole {
  return row.assignedDoctorId && row.assignedDoctorId === who.doctorId ? UserRole.DOCTOR : UserRole.AI_TECHNICIAN;
}

/** accept | reject | start — completion has its own billing flow. */
export async function actOnJob(
  userId: string,
  id: string,
  action: Exclude<JobAction, 'complete'>,
  reason?: string,
): Promise<JobResult<{ job: JobView }>> {
  const who = await whoIs(userId);
  if (!who || (!who.doctorId && !who.techId)) return NOT_ACTIVE();
  const row = await loadMine(who, id);
  if (!row) return fail(404, 'NOT_FOUND', 'কাজটি পাওয়া যায়নি।');

  const to = { accept: 'ACCEPTED', reject: 'REJECTED', start: 'IN_PROGRESS' } as const;
  const prisma = getPrisma();
  const res = await prisma.serviceRequest.updateMany({
    where: { AND: [{ id }, mine(who), { status: { in: allowedFrom(action) } }] },
    data: {
      status: to[action],
      ...(action === 'start' ? { startedAt: new Date() } : {}),
      ...(action === 'reject' ? { cancelReason: `Partner rejected: ${reason?.trim() ?? ''}`.trim() } : {}),
    },
  });
  if (res.count === 0) {
    return fail(409, 'INVALID_STATUS', 'এই অবস্থায় কাজটিতে এই পদক্ষেপ নেওয়া যায় না।');
  }
  const ev = { accept: ServiceRequestEventType.ACCEPTED, reject: ServiceRequestEventType.REJECTED, start: ServiceRequestEventType.STARTED }[action];
  await appendTimelineEvent({
    serviceRequestId: id,
    eventType: ev,
    actorUserId: userId,
    actorRole: actorRole(who, row),
    note: reason?.trim() || null,
  });
  const fresh = await loadMine(who, id);
  return fresh ? { ok: true, data: { job: toJob(fresh) } } : fail(404, 'NOT_FOUND', 'কাজটি পাওয়া যায়নি।');
}

export type CompleteBody = CompleteInput & {
  paymentMethod: 'CASH' | 'BKASH' | 'NAGAD' | 'ROCKET' | 'BANK' | 'OTHER';
  paymentStatus: 'UNPAID' | 'PARTIAL' | 'PAID';
};

export async function completeJob(
  userId: string,
  id: string,
  body: CompleteBody,
): Promise<JobResult<{ job: JobView; earnings: { totalCollected: number; platformCommission: number; providerPayout: number } }>> {
  const who = await whoIs(userId);
  if (!who || (!who.doctorId && !who.techId)) return NOT_ACTIVE();
  const row = await loadMine(who, id);
  if (!row) return fail(404, 'NOT_FOUND', 'কাজটি পাওয়া যায়নি।');
  const bad = checkCompleteInput(body);
  if (bad) return fail(422, 'INVALID_AMOUNT', bad);

  const prisma = getPrisma();
  const asDoctor = row.assignedDoctorId !== null && row.assignedDoctorId === who.doctorId;
  const [ai, setting, customer] = await Promise.all([
    getAiFeeSettings(),
    prisma.setting.findUnique({ where: { key: 'PLATFORM_COMMISSION_RATE' }, select: { valueJson: true } }),
    prisma.serviceRequest.findUnique({ where: { id }, select: { customerId: true } }),
  ]);
  if (!customer) return fail(404, 'NOT_FOUND', 'কাজটি পাওয়া যায়নি।');
  const e = computeEarnings({
    isAiService: row.serviceType === 'AI_SERVICE',
    serviceFee: body.serviceFee,
    travelCost: body.travelCost,
    medicineCost: body.medicineCost,
    discount: body.discount,
    commissionRate: resolvePlatformCommissionRate(setting?.valueJson),
    ai,
  });

  try {
    await prisma.$transaction(async (tx) => {
      const upd = await tx.serviceRequest.updateMany({
        where: { AND: [{ id }, mine(who), { status: { in: allowedFrom('complete') } }] },
        data: { status: 'COMPLETED', completedAt: new Date() },
      });
      if (upd.count === 0) throw new Error('INVALID_STATUS');
      // Free Zone consultations are free: no bill, no commission.
      if (row.serviceType === 'FREE_CONSULTATION') return;
      const dup = await tx.billingRecord.findFirst({
        where: { serviceRequestId: id, ...(asDoctor ? { doctorId: who.doctorId } : { aiTechnicianId: who.techId }) },
        select: { id: true },
      });
      if (dup) throw new Error('BILLING_EXISTS');
      const money = (n: number) => new Prisma.Decimal(n.toFixed(2));
      await tx.billingRecord.create({
        data: {
          serviceRequestId: id,
          customerId: customer.customerId,
          doctorId: asDoctor ? who.doctorId : null,
          aiTechnicianId: asDoctor ? null : who.techId,
          status: body.paymentStatus === 'PAID' ? 'PAID' : body.paymentStatus === 'PARTIAL' ? 'PARTIALLY_PAID' : 'ISSUED',
          currency: 'BDT',
          subtotal: money(e.subtotal),
          total: money(e.totalCollected),
          serviceFee: money(body.serviceFee),
          travelCost: money(body.travelCost),
          medicineCost: money(body.medicineCost),
          discountAmount: money(body.discount),
          totalCollected: money(e.totalCollected),
          platformCommission: money(e.platformCommission),
          providerPayout: money(e.providerPayout),
          paymentMethod: body.paymentMethod,
          paymentStatus: body.paymentStatus,
          issuedAt: new Date(),
          paidAt: body.paymentStatus === 'UNPAID' ? null : new Date(),
        },
      });
    });
  } catch (err) {
    if (err instanceof Error && err.message === 'INVALID_STATUS') {
      return fail(409, 'INVALID_STATUS', 'কাজটি শুরু/গ্রহণ করার পরই সম্পন্ন করা যায়।');
    }
    if (err instanceof Error && err.message === 'BILLING_EXISTS') {
      return fail(409, 'BILLING_EXISTS', 'এই কাজের বিল আগেই তৈরি হয়েছে।');
    }
    throw err;
  }

  if (row.serviceType === 'FREE_CONSULTATION') {
    await onFreeCompleted(userId, id).catch(() => undefined);
  }
  await appendTimelineEvent({
    serviceRequestId: id,
    eventType: ServiceRequestEventType.COMPLETED,
    actorUserId: userId,
    actorRole: actorRole(who, row),
    note: null,
  });
  const fresh = await loadMine(who, id);
  if (!fresh) return fail(404, 'NOT_FOUND', 'কাজটি পাওয়া যায়নি।');
  return {
    ok: true,
    data: {
      job: toJob(fresh),
      earnings: {
        totalCollected: e.totalCollected,
        platformCommission: e.platformCommission,
        providerPayout: e.providerPayout,
      },
    },
  };
}

export type RxView = {
  id: string;
  instructions: string | null;
  createdAt: string;
  items: Array<{ medicineName: string; dosage: string | null; duration: string | null; instruction: string | null }>;
};

export async function listPrescriptions(userId: string, id: string): Promise<JobResult<RxView[]>> {
  const who = await whoIs(userId);
  if (!who || (!who.doctorId && !who.techId)) return NOT_ACTIVE();
  if (!(await loadMine(who, id))) return fail(404, 'NOT_FOUND', 'কাজটি পাওয়া যায়নি।');
  const rows = await getPrisma().prescription.findMany({
    where: { serviceRequestId: id, status: 'ACTIVE' },
    orderBy: { createdAt: 'desc' },
    include: { items: { orderBy: { createdAt: 'asc' } } },
  });
  return {
    ok: true,
    data: rows.map((p) => ({
      id: p.id,
      instructions: p.instructions,
      createdAt: p.createdAt.toISOString(),
      items: p.items.map((i) => ({
        medicineName: i.medicineName,
        dosage: i.dosage,
        duration: i.duration,
        instruction: i.instruction,
      })),
    })),
  };
}

export async function createPrescription(
  userId: string,
  id: string,
  input: { instructions?: string | undefined; items: RxItemInput[] },
): Promise<JobResult<RxView[]>> {
  const who = await whoIs(userId);
  if (!who || (!who.doctorId && !who.techId)) return NOT_ACTIVE();
  const prisma = getPrisma();
  const row = await prisma.serviceRequest.findFirst({
    where: { AND: [{ id }, mine(who)] },
    select: { status: true, animalId: true, assignedDoctorId: true },
  });
  if (!row) return fail(404, 'NOT_FOUND', 'কাজটি পাওয়া যায়নি।');
  if (!['ACCEPTED', 'IN_PROGRESS', 'COMPLETED'].includes(row.status)) {
    return fail(409, 'INVALID_STATUS', 'কাজটি গ্রহণ করার পর প্রেসক্রিপশন দিতে পারবেন।');
  }
  const bad = checkPrescription(input.items, input.instructions);
  if (bad) return fail(422, 'INVALID_PRESCRIPTION', bad);
  const asDoctor = row.assignedDoctorId !== null && row.assignedDoctorId === who.doctorId;
  const clean = (s?: string) => s?.trim() || null;
  await prisma.prescription.create({
    data: {
      serviceRequestId: id,
      animalId: row.animalId,
      doctorId: asDoctor ? who.doctorId : null,
      aiTechnicianId: asDoctor ? null : who.techId,
      instructions: clean(input.instructions),
      items: {
        create: input.items.map((m) => ({
          medicineName: m.medicineName.trim(),
          dosage: clean(m.dosage),
          duration: clean(m.duration),
          instruction: clean(m.instruction),
        })),
      },
    },
  });
  return listPrescriptions(userId, id);
}

/** Video/audio room credentials for an accepted job (LiveKit). */
export async function createJobCall(
  userId: string,
  id: string,
): Promise<JobResult<{ url: string; token: string; room: string }>> {
  const who = await whoIs(userId);
  if (!who || (!who.doctorId && !who.techId)) return NOT_ACTIVE();
  const row = await loadMine(who, id);
  if (!row) return fail(404, 'NOT_FOUND', 'কাজটি পাওয়া যায়নি।');
  if (row.status !== 'ACCEPTED' && row.status !== 'IN_PROGRESS') {
    return fail(409, 'INVALID_STATUS', 'কাজটি গ্রহণ করার পর কল শুরু করা যায়।');
  }
  const cfg = readCallConfig();
  if (!cfg) return fail(503, 'CALL_UNAVAILABLE', 'কল সার্ভার এখনো চালু হয়নি। কিছুক্ষণ পরে চেষ্টা করুন।');
  const room = roomNameFor(id);
  const token = await createCallToken(cfg, { room, identity: `partner_${userId}`, name: who.displayName });
  return { ok: true, data: { url: cfg.url, token, room } };
}

const startOfDhakaDay = (now = new Date()): Date => {
  const local = new Date(now.getTime() + 6 * 3600_000);
  return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) - 6 * 3600_000);
};

async function payoutSince(w: Who, since: Date) {
  const agg = await getPrisma().billingRecord.aggregate({
    where: {
      issuedAt: { gte: since },
      status: { not: 'VOIDED' },
      OR: [
        ...(w.doctorId ? [{ doctorId: w.doctorId }] : []),
        ...(w.techId ? [{ aiTechnicianId: w.techId }] : []),
      ],
    },
    _sum: { providerPayout: true, platformCommission: true, totalCollected: true },
    _count: { _all: true },
  });
  const n = (d: Prisma.Decimal | null) => (d ? Number(d.toString()) : 0);
  return {
    payout: n(agg._sum.providerPayout),
    commission: n(agg._sum.platformCommission),
    collected: n(agg._sum.totalCollected),
    count: agg._count._all,
  };
}

export async function getDashboard(userId: string) {
  const who = await whoIs(userId);
  if (!who || (!who.doctorId && !who.techId)) return NOT_ACTIVE();
  const prisma = getPrisma();
  const today = startOfDhakaDay();
  const local = new Date(Date.now() + 6 * 3600_000);
  const firstOfMonth = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), 1) - 6 * 3600_000);

  const ai = await getAiFeeSettings();
  const [newCount, activeCount, todayE, monthE, aiCompleted, aiMoney] = await Promise.all([
    prisma.serviceRequest.count({ where: { AND: [mine(who), { status: 'ASSIGNED' }] } }),
    prisma.serviceRequest.count({ where: { AND: [mine(who), { status: { in: ['ACCEPTED', 'IN_PROGRESS'] } }] } }),
    payoutSince(who, today),
    payoutSince(who, firstOfMonth),
    who.techId ? aiCompletedThisMonth(who.techId) : Promise.resolve(0),
    who.techId ? aiEarningsFor(who.techId, ai) : Promise.resolve(null),
  ]);
  // The waiver is a count of AI services performed, not of legacy billing rows: they are the technician's own work.
  const completedForWaiver = aiCompleted > monthE.count ? aiCompleted : monthE.count;
  const monthlyFee =
    who.primary === 'AI_TECHNICIAN' ? aiMonthlyFeeFor('AI_TECHNICIAN', ai, completedForWaiver) : 0;
  return {
    ok: true as const,
    data: {
      role: who.primary,
      displayName: who.displayName,
      newJobs: newCount,
      activeJobs: activeCount,
      todayPayoutBdt: todayE.payout,
      monthPayoutBdt: monthE.payout,
      monthCompleted: completedForWaiver,
      monthCommissionBdt: monthE.commission,
      aiMonthlyFeeBdt: monthlyFee,
      aiWaiverTarget: who.primary === 'AI_TECHNICIAN' ? ai.monthlyFeeWaiverServices : null,
      aiCompletedToday: aiMoney?.today.completedCount ?? 0,
      aiCompletedMonth: aiCompleted,
      aiCashReceivedTodayBdt: aiMoney?.today.collectedBdt ?? 0,
      aiCashReceivedMonthBdt: aiMoney?.month.collectedBdt ?? 0,
      aiDueMonthBdt: aiMoney?.month.dueBdt ?? 0,
      aiWaiverRemaining: aiMoney?.waiverRemaining ?? null,
      aiPerServiceFeeBdt: who.primary === 'AI_TECHNICIAN' ? aiMoney?.perServiceFeeBdt ?? null : null,
      aiPerServiceFeePercent: who.primary === 'AI_TECHNICIAN' ? aiMoney?.perServiceFeePercent ?? null : null,
    },
  };
}

export async function getEarnings(userId: string) {
  const who = await whoIs(userId);
  if (!who || (!who.doctorId && !who.techId)) return NOT_ACTIVE();
  const prisma = getPrisma();
  const today = startOfDhakaDay();
  const week = new Date(today.getTime() - 6 * 86400_000);
  const local = new Date(Date.now() + 6 * 3600_000);
  const firstOfMonth = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), 1) - 6 * 3600_000);
  const [t, w, m, recent] = await Promise.all([
    payoutSince(who, today),
    payoutSince(who, week),
    payoutSince(who, firstOfMonth),
    prisma.billingRecord.findMany({
      where: {
        status: { not: 'VOIDED' },
        OR: [
          ...(who.doctorId ? [{ doctorId: who.doctorId }] : []),
          ...(who.techId ? [{ aiTechnicianId: who.techId }] : []),
        ],
      },
      orderBy: { issuedAt: 'desc' },
      take: 30,
      select: {
        id: true,
        issuedAt: true,
        totalCollected: true,
        platformCommission: true,
        providerPayout: true,
        paymentStatus: true,
        serviceRequest: { select: { animal: { select: { name: true } }, serviceType: true } },
      },
    }),
  ]);
  const n = (d: Prisma.Decimal | null) => (d ? Number(d.toString()) : 0);
  const online = await onlineEarnings(userId);
  const ai = who.techId
    ? await aiEarningsFor(who.techId, await getAiFeeSettings())
    : null;  return {
    ok: true as const,
    data: {
      online,
      today: t,
      week: w,
      month: m,
      recent: recent.map((r) => ({
        id: r.id,
        issuedAt: r.issuedAt?.toISOString() ?? null,
        totalCollectedBdt: n(r.totalCollected),
        commissionBdt: n(r.platformCommission),
        payoutBdt: n(r.providerPayout),
        paymentStatus: r.paymentStatus,
        animal: r.serviceRequest.animal?.name ?? '',
        serviceType: r.serviceRequest.serviceType,
      })),
      // AI completions have no billing record; they are reported from their own rows rather than invented ones.
      ai,
    },
  };
}
