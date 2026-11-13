import { Prisma, ServiceRequestEventType, UserRole } from '../../generated/prisma/index.js';
import { getPrisma } from '../../shared/database/prisma.js';
import { appendTimelineEvent } from '../timeline/timeline.service.js';
import { isEmergencyMode, type DeliveryMode } from '../partner-auth/service-modes.rules.js';

import { cancelWithRefund } from './booking.service.js';
import { haversineKm } from './geo.rules.js';
import { notifyUser } from './notify.service.js';
import { paidTotal } from './payment.service.js';
import { splitFees } from './policy.rules.js';
import { providersOfUser, type ProviderRef } from './provider.service.js';
import { fail, ok, type FlowResult } from './result.js';
import { getPolicy } from './settings.service.js';
import { formatSlotBn } from './sms.rules.js';

const inc = {
  offering: { select: { title: true, kind: true, providerId: true, mode: true } },
  customer: { select: { userId: true, displayName: true } },
  animal: { select: { name: true, species: true } },
} as const;
type Row = Prisma.ServiceRequestGetPayload<{ include: typeof inc }>;

export type ProviderBookingView = {
  id: string;
  status: string;
  deliveryMode: string | null;
  species: string | null;
  serviceTitle: string | null;
  customerName: string;
  animalName: string | null;
  problem: string | null;
  scheduledStart: string | null;
  confirmDeadlineAt: string | null;
  secondsLeft: number | null;
  totalBdt: number;
  prepaidBdt: number;
  cashDueBdt: number;
  /** Estimated payout of the prepaid part after processing + platform fees. */
  prepaidNetBdt: number;
  /** Map pin is shared only once the provider has confirmed. */
  servicePin: { lat: number; lng: number } | null;
  distanceKm: number | null;
  homeVisitRecommended: boolean;
  needsOtp: boolean;
  awaitingCustomerCode: boolean;
};

async function myRefs(userId: string): Promise<ProviderRef[]> {
  return (await providersOfUser(userId)).filter((r) => r.kind !== 'HEALTH_WORKER');
}

function mineWhere(refs: ProviderRef[]): Prisma.ServiceRequestWhereInput {
  return {
    OR: refs.map((r) => (r.kind === 'DOCTOR' ? { assignedDoctorId: r.providerId } : { assignedTechnicianId: r.providerId })),
  };
}

async function toView(row: Row, now: Date, pres: { lat: number | null; lng: number | null } | null): Promise<ProviderBookingView> {
  const policy = await getPolicy();
  const prepaid = Number(row.prepaidBdt ?? 0);
  const total = Number(row.totalFeeBdt ?? row.offeringPriceBdt ?? 0);
  const confirmed = row.status !== 'PENDING';
  const pin = row.serviceLat != null && row.serviceLng != null ? { lat: row.serviceLat, lng: row.serviceLng } : null;
  const recommended = await getPrisma().serviceRequestTimelineEvent.count({
    where: { serviceRequestId: row.id, eventType: ServiceRequestEventType.NOTE_ADDED, note: 'HOME_VISIT_RECOMMENDED' },
  });
  const home = ['HOME_VISIT', 'EMERGENCY_HOME', 'FIELD_SERVICE'].includes(row.deliveryMode ?? '');
  return {
    id: row.id, status: row.status, deliveryMode: row.deliveryMode, species: row.species, serviceTitle: row.offeringTitle,
    customerName: row.customer.displayName, animalName: row.animal?.name ?? null, problem: row.problemOrSymptom,
    scheduledStart: row.scheduledStart?.toISOString() ?? null,
    confirmDeadlineAt: row.confirmDeadlineAt?.toISOString() ?? null,
    secondsLeft: row.status === 'PENDING' && row.confirmDeadlineAt ? Math.max(0, Math.round((row.confirmDeadlineAt.getTime() - now.getTime()) / 1000)) : null,
    totalBdt: total, prepaidBdt: prepaid, cashDueBdt: Math.max(0, Math.round((total - prepaid) * 100) / 100),
    prepaidNetBdt: splitFees(prepaid, policy).providerNetBdt,
    servicePin: confirmed ? pin : null,
    distanceKm: pin && pres?.lat != null && pres.lng != null ? Math.round(haversineKm(pin, { lat: pres.lat, lng: pres.lng }) * 10) / 10 : null,
    homeVisitRecommended: recommended > 0,
    needsOtp: home && prepaid > 0,
    awaitingCustomerCode: !!row.providerClaimedDoneAt && row.status === 'IN_PROGRESS',
  };
}

export async function listProviderBookings(userId: string, scope: 'incoming' | 'upcoming' | 'history', now = new Date()): Promise<ProviderBookingView[]> {
  const refs = await myRefs(userId);
  if (refs.length === 0) return [];
  const status =
    scope === 'incoming' ? { in: ['PENDING' as const] }
    : scope === 'upcoming' ? { in: ['ACCEPTED' as const, 'ASSIGNED' as const, 'IN_PROGRESS' as const] }
    : { in: ['COMPLETED' as const, 'CANCELLED' as const, 'REJECTED' as const] };
  const rows = await getPrisma().serviceRequest.findMany({
    where: { AND: [mineWhere(refs), { status, deliveryMode: { not: null } }, scope === 'incoming' ? { confirmDeadlineAt: { gt: now } } : {}] },
    orderBy: scope === 'history' ? { createdAt: 'desc' } : { createdAt: 'asc' },
    take: 50,
    include: inc,
  });
  const pres = await getPrisma().providerPresence.findFirst({
    where: { OR: refs.map((r) => ({ kind: r.kind, providerId: r.providerId })) }, select: { lat: true, lng: true },
  });
  return Promise.all(rows.map((r) => toView(r, now, pres)));
}

async function ownRequest(userId: string, requestId: string): Promise<{ row: Row; ref: ProviderRef } | null> {
  const refs = await myRefs(userId);
  if (refs.length === 0) return null;
  const row = await getPrisma().serviceRequest.findFirst({ where: { AND: [{ id: requestId }, mineWhere(refs)] }, include: inc });
  if (!row?.offering) return null;
  const ref = refs.find((r) => r.kind === row.offering!.kind && r.providerId === row.offering!.providerId);
  return ref ? { row, ref } : null;
}

/** Provider accepts. Emergency requests lock the provider as busy; competing emergency requests are refunded. */
export async function confirmBooking(userId: string, requestId: string, now = new Date()): Promise<FlowResult<ProviderBookingView>> {
  const prisma = getPrisma();
  const own = await ownRequest(userId, requestId);
  if (!own) return fail(404, 'NOT_FOUND', 'অনুরোধ পাওয়া যায়নি।');
  const { row, ref } = own;
  const mode = (row.deliveryMode ?? 'HOME_VISIT') as DeliveryMode;
  if (row.status !== 'PENDING') return fail(409, 'INVALID_STATE', 'এই অনুরোধ এখন আর কনফার্ম করা যাবে না।');
  if (row.confirmDeadlineAt && row.confirmDeadlineAt.getTime() <= now.getTime()) {
    return fail(410, 'EXPIRED', 'কনফার্মের সময় শেষ হয়ে গেছে।');
  }
  const emergency = isEmergencyMode(mode);
  if (emergency) {
    const lock = await prisma.providerPresence.updateMany({
      where: { kind: ref.kind, providerId: ref.providerId, OR: [{ activeEmergencyRequestId: null }, { activeEmergencyRequestId: requestId }] },
      data: { activeEmergencyRequestId: requestId },
    });
    if (lock.count === 0) {
      await cancelWithRefund(requestId, 'SYSTEM', 'ডাক্তার অন্য জরুরি সেবায় ব্যস্ত ছিলেন');
      return fail(409, 'PROVIDER_BUSY', 'আপনি এখন অন্য জরুরি সেবায় আছেন। এই অনুরোধ বাতিল হয়েছে।');
    }
  }
  const call = mode === 'EMERGENCY_CALL' || (mode === 'ONLINE_CONSULTATION' && row.scheduledStart === null);
  const upd = await prisma.serviceRequest.updateMany({
    where: { id: requestId, status: 'PENDING', OR: [{ confirmDeadlineAt: null }, { confirmDeadlineAt: { gt: now } }] },
    data: { status: call ? 'IN_PROGRESS' : 'ACCEPTED', confirmedAt: now, ...(call ? { startedAt: now } : {}) },
  });
  if (upd.count === 0) {
    if (emergency) await prisma.providerPresence.updateMany({ where: { activeEmergencyRequestId: requestId }, data: { activeEmergencyRequestId: null } });
    return fail(409, 'INVALID_STATE', 'এই অনুরোধ এখন আর কনফার্ম করা যাবে না।');
  }
  await appendTimelineEvent({ serviceRequestId: requestId, eventType: ServiceRequestEventType.ACCEPTED, actorRole: UserRole.DOCTOR, actorUserId: userId });
  if (emergency) {
    // Same provider, other waiting emergency requests: the first confirmed one wins.
    const others = await prisma.serviceRequest.findMany({
      where: { id: { not: requestId }, status: 'PENDING', isEmergency: true, ...(ref.kind === 'DOCTOR' ? { assignedDoctorId: ref.providerId } : { assignedTechnicianId: ref.providerId }) },
      select: { id: true },
    });
    for (const o of others) await cancelWithRefund(o.id, 'SYSTEM', 'ডাক্তার অন্য জরুরি সেবা গ্রহণ করেছেন');
  }
  await notifyUser({
    userId: row.customer.userId, title: 'ডাক্তার কনফার্ম করেছেন', body: row.offeringTitle ?? 'সেবা', event: 'BOOKING_PROVIDER_CONFIRMED', serviceRequestId: requestId,
    sms: { key: 'BOOKING_CONFIRMED', vars: { service: row.offeringTitle ?? 'সেবা' } },
  });
  const fresh = await prisma.serviceRequest.findUniqueOrThrow({ where: { id: requestId }, include: inc });
  return ok(await toView(fresh, now, null));
}

export async function rejectBooking(userId: string, requestId: string): Promise<FlowResult<{ refunded: true }>> {
  const own = await ownRequest(userId, requestId);
  if (!own) return fail(404, 'NOT_FOUND', 'অনুরোধ পাওয়া যায়নি।');
  if (own.row.status !== 'PENDING' && own.row.status !== 'ACCEPTED') return fail(409, 'INVALID_STATE', 'এই অনুরোধ এখন আর বাতিল করা যাবে না।');
  const done = await cancelWithRefund(requestId, 'PROVIDER', 'ডাক্তার সেবা দিতে পারছেন না');
  if (!done) return fail(409, 'INVALID_STATE', 'এই অনুরোধ এখন আর বাতিল করা যাবে না।');
  await getPrisma().providerPresence.updateMany({ where: { activeEmergencyRequestId: requestId }, data: { activeEmergencyRequestId: null } });
  return ok({ refunded: true as const });
}

export async function startBooking(userId: string, requestId: string, now = new Date()): Promise<FlowResult<{ started: true }>> {
  const own = await ownRequest(userId, requestId);
  if (!own) return fail(404, 'NOT_FOUND', 'অনুরোধ পাওয়া যায়নি।');
  const upd = await getPrisma().serviceRequest.updateMany({ where: { id: requestId, status: { in: ['ACCEPTED', 'ASSIGNED'] } }, data: { status: 'IN_PROGRESS', startedAt: now } });
  if (upd.count === 0) return fail(409, 'INVALID_STATE', 'এই অনুরোধ এখন শুরু করা যাবে না।');
  await appendTimelineEvent({ serviceRequestId: requestId, eventType: ServiceRequestEventType.STARTED, actorRole: UserRole.DOCTOR, actorUserId: userId });
  return ok({ started: true as const });
}

/**
 * The customer's number is shown to the provider only after payment (or when no payment is needed),
 * once they have confirmed the request, and only on explicit confirmation. Every look is logged.
 */
export async function revealCustomerPhone(userId: string, requestId: string, confirm: boolean): Promise<FlowResult<{ phone: string }>> {
  if (!confirm) return fail(422, 'CONFIRM_REQUIRED', 'নম্বর দেখতে নিশ্চিত করুন।');
  const own = await ownRequest(userId, requestId);
  if (!own) return fail(404, 'NOT_FOUND', 'অনুরোধ পাওয়া যায়নি।');
  const { row } = own;
  if (row.status === 'PENDING' || row.status === 'CANCELLED' || row.status === 'REJECTED') return fail(409, 'NOT_CONFIRMED', 'আগে অনুরোধ কনফার্ম করুন।');
  const needsPay = row.paymentMode === 'PREPAID' || row.paymentMode === 'PARTIAL';
  if (needsPay && (await paidTotal(requestId)) <= 0) return fail(402, 'NOT_PAID', 'পেমেন্টের আগে নম্বর দেখা যাবে না।');
  const user = await getPrisma().user.findUnique({ where: { id: row.customer.userId }, select: { phone: true } });
  if (!user?.phone) return fail(404, 'NO_PHONE', 'গ্রাহকের নম্বর নেই।');
  await appendTimelineEvent({ serviceRequestId: requestId, eventType: ServiceRequestEventType.NOTE_ADDED, actorRole: UserRole.DOCTOR, actorUserId: userId, note: 'CUSTOMER_PHONE_VIEWED' });
  return ok({ phone: user.phone });
}

/** After an online consultation: suggest a home visit (customer gets a push + SMS and can pick a slot). */
export async function recommendHomeVisit(userId: string, requestId: string): Promise<FlowResult<{ recommended: true }>> {
  const own = await ownRequest(userId, requestId);
  if (!own) return fail(404, 'NOT_FOUND', 'অনুরোধ পাওয়া যায়নি।');
  const { row } = own;
  if (row.deliveryMode !== 'ONLINE_CONSULTATION' && row.deliveryMode !== 'EMERGENCY_CALL') return fail(409, 'NOT_CONSULTATION', 'শুধু অনলাইন কনসালটেশনের পর সুপারিশ করা যায়।');
  if (!['ACCEPTED', 'IN_PROGRESS', 'COMPLETED'].includes(row.status)) return fail(409, 'INVALID_STATE', 'কনসালটেশন শুরুর পর সুপারিশ করুন।');
  const prisma = getPrisma();
  const exists = await prisma.serviceRequestTimelineEvent.count({ where: { serviceRequestId: requestId, eventType: ServiceRequestEventType.NOTE_ADDED, note: 'HOME_VISIT_RECOMMENDED' } });
  if (exists === 0) {
    await appendTimelineEvent({ serviceRequestId: requestId, eventType: ServiceRequestEventType.NOTE_ADDED, actorRole: UserRole.DOCTOR, actorUserId: userId, note: 'HOME_VISIT_RECOMMENDED' });
    await notifyUser({
      userId: row.customer.userId, title: 'বাসায় ভিজিটের পরামর্শ', body: 'ডাক্তার আপনাকে বাসায় ভিজিটের পরামর্শ দিয়েছেন। অ্যাপে সময় বেছে নিন।',
      event: 'HOME_VISIT_RECOMMENDED', serviceRequestId: requestId, sms: { key: 'HOME_RECOMMENDED', vars: {} },
    });
  }
  return ok({ recommended: true as const });
}

export { formatSlotBn };
