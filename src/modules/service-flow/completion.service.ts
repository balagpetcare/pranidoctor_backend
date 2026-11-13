import { Prisma, ServiceRequestEventType, UserRole } from '../../generated/prisma/index.js';
import { getPrisma } from '../../shared/database/prisma.js';
import { appendTimelineEvent } from '../timeline/timeline.service.js';

import {
  assessLocation, canDecide, deriveOtp, hashOtp, MAX_OTP_ATTEMPTS, otpMatches, type AdminDecision, type LocationVerdict,
} from './completion.rules.js';
import { notifyUser } from './notify.service.js';
import { refundRequestPayments, settleRequestPayments } from './payment.service.js';
import { providersOfUser, type ProviderRef } from './provider.service.js';
import { fail, ok, type FlowResult } from './result.js';
import { getPolicy } from './settings.service.js';

const HOME_MODES = ['HOME_VISIT', 'EMERGENCY_HOME', 'FIELD_SERVICE'];

export function otpSecret(env: NodeJS.ProcessEnv = process.env): string {
  const s = env['COMPLETION_OTP_SECRET']?.trim() || env['MOBILE_JWT_SECRET']?.trim() || env['AUTH_SECRET']?.trim() || env['JWT_SECRET']?.trim();
  if (s) return s;
  if (env['NODE_ENV'] === 'production') throw new Error('COMPLETION_OTP_SECRET (or a JWT secret) is required in production');
  return 'dev-only-completion-secret';
}

type Row = Prisma.ServiceRequestGetPayload<{ include: { offering: { select: { title: true; kind: true; providerId: true } }; customer: { select: { userId: true } } } }>;
const inc = { offering: { select: { title: true, kind: true, providerId: true } }, customer: { select: { userId: true } } } as const;

/** Home services paid (even partly) online close with a customer OTP; everything else closes directly. */
export function needsOtp(r: { deliveryMode: string | null; prepaidBdt: Prisma.Decimal | null }): boolean {
  return !!r.deliveryMode && HOME_MODES.includes(r.deliveryMode) && Number(r.prepaidBdt ?? 0) > 0;
}

/** The code the customer reads out to the provider (null until the provider says the work is done). */
export async function customerOtpFor(r: Pick<Row, 'id' | 'status' | 'providerClaimedDoneAt' | 'completionOtpExpiresAt'>, now = new Date()): Promise<string | null> {
  if (!r.providerClaimedDoneAt || !r.completionOtpExpiresAt) return null;
  if (r.status === 'COMPLETED' || r.status === 'CANCELLED') return null;
  if (r.completionOtpExpiresAt.getTime() <= now.getTime()) return null;
  return deriveOtp(r.id, r.completionOtpExpiresAt.getTime(), otpSecret());
}

async function ownedBy(userId: string, requestId: string): Promise<{ row: Row; ref: ProviderRef } | null> {
  const refs = await providersOfUser(userId);
  const row = await getPrisma().serviceRequest.findUnique({ where: { id: requestId }, include: inc });
  if (!row || !row.offering) return null;
  const ref = refs.find((r) => r.kind === row.offering!.kind && r.providerId === row.offering!.providerId);
  if (!ref) return null;
  const assigned = ref.kind === 'DOCTOR' ? row.assignedDoctorId : row.assignedTechnicianId;
  return assigned === ref.providerId ? { row, ref } : null;
}

/** Marks the request done, releases the provider's money and frees the emergency busy-lock. */
export async function completeRequest(requestId: string, method: 'PROVIDER' | 'OTP' | 'CUSTOMER_WAIVER' | 'ADMIN', actorRole: UserRole = UserRole.DOCTOR, actorUserId?: string): Promise<boolean> {
  const prisma = getPrisma();
  const now = new Date();
  const upd = await prisma.serviceRequest.updateMany({
    where: { id: requestId, status: { in: ['ACCEPTED', 'ASSIGNED', 'IN_PROGRESS'] } },
    data: { status: 'COMPLETED', completedAt: now, settledAt: now, completionMethod: method },
  });
  if (upd.count === 0) return false;
  await settleRequestPayments(requestId);
  await prisma.providerPresence.updateMany({ where: { activeEmergencyRequestId: requestId }, data: { activeEmergencyRequestId: null } });
  await prisma.serviceDispute.updateMany({ where: { serviceRequestId: requestId, status: 'OPEN' }, data: { status: 'RESOLVED', decision: 'RELEASE_TO_PROVIDER', decidedAt: now } });
  await appendTimelineEvent({ serviceRequestId: requestId, eventType: ServiceRequestEventType.COMPLETED, actorRole, ...(actorUserId ? { actorUserId } : {}), note: `সম্পন্ন (${method})` });
  const row = await prisma.serviceRequest.findUnique({ where: { id: requestId }, include: inc });
  if (row) {
    await notifyUser({ userId: row.customer.userId, title: 'সেবা সম্পন্ন', body: row.offeringTitle ?? 'সেবা', event: 'BOOKING_COMPLETED', serviceRequestId: requestId });
  }
  return true;
}

/** Provider: "the service is done". Online-paid home services then wait for the customer's code. */
export async function providerFinish(userId: string, requestId: string, now = new Date()): Promise<FlowResult<{ awaitingOtp: boolean; completed: boolean }>> {
  const own = await ownedBy(userId, requestId);
  if (!own) return fail(404, 'NOT_FOUND', 'অনুরোধ পাওয়া যায়নি।');
  const { row } = own;
  if (row.status !== 'ACCEPTED' && row.status !== 'ASSIGNED' && row.status !== 'IN_PROGRESS') {
    return fail(409, 'INVALID_STATE', 'এই অনুরোধ এখন শেষ করা যাবে না।');
  }
  if (!needsOtp(row)) {
    const done = await completeRequest(requestId, 'PROVIDER', UserRole.DOCTOR, userId);
    return done ? ok({ awaitingOtp: false, completed: true }) : fail(409, 'INVALID_STATE', 'এই অনুরোধ এখন শেষ করা যাবে না।');
  }
  const policy = await getPolicy();
  const expires = new Date(now.getTime() + policy.otpTtlHours * 3_600_000);
  const otp = deriveOtp(requestId, expires.getTime(), otpSecret());
  await getPrisma().serviceRequest.update({
    where: { id: requestId },
    data: {
      status: 'IN_PROGRESS',
      startedAt: row.startedAt ?? now,
      providerClaimedDoneAt: row.providerClaimedDoneAt ?? now,
      completionOtpExpiresAt: expires,
      completionOtpHash: hashOtp(otp, requestId, otpSecret()),
      completionOtpAttempts: 0,
    },
  });
  await notifyUser({
    userId: row.customer.userId, title: 'সেবা শেষ হয়েছে?', body: 'অ্যাপে আপনার কোড দেখুন এবং ডাক্তারকে বলুন। কাজ না হয়ে থাকলে "হয়নি" জানান।',
    event: 'BOOKING_OTP_READY', serviceRequestId: requestId,
  });
  return ok({ awaitingOtp: true, completed: false });
}

export async function providerVerifyOtp(userId: string, requestId: string, otp: string): Promise<FlowResult<{ completed: true }>> {
  const own = await ownedBy(userId, requestId);
  if (!own) return fail(404, 'NOT_FOUND', 'অনুরোধ পাওয়া যায়নি।');
  const { row } = own;
  if (!row.providerClaimedDoneAt || !row.completionOtpHash || !row.completionOtpExpiresAt) {
    return fail(409, 'OTP_NOT_ISSUED', 'আগে "সেবা শেষ" চাপুন।');
  }
  if (row.completionOtpExpiresAt.getTime() <= Date.now()) return fail(410, 'OTP_EXPIRED', 'কোডের মেয়াদ শেষ। অ্যাডমিন যাচাইয়ের অনুরোধ করুন।');
  if (row.completionOtpAttempts >= MAX_OTP_ATTEMPTS) return fail(429, 'OTP_LOCKED', 'অনেকবার ভুল কোড দেওয়া হয়েছে। অ্যাডমিন যাচাইয়ের অনুরোধ করুন।');
  const bumped = await getPrisma().serviceRequest.updateMany({
    where: { id: requestId, completionOtpAttempts: { lt: MAX_OTP_ATTEMPTS } },
    data: { completionOtpAttempts: { increment: 1 } },
  });
  if (bumped.count === 0) return fail(429, 'OTP_LOCKED', 'অনেকবার ভুল কোড দেওয়া হয়েছে। অ্যাডমিন যাচাইয়ের অনুরোধ করুন।');
  if (!otpMatches(otp.trim(), requestId, otpSecret(), row.completionOtpHash)) return fail(422, 'OTP_WRONG', 'কোডটি মিলছে না।');
  const done = await completeRequest(requestId, 'OTP', UserRole.DOCTOR, userId);
  return done ? ok({ completed: true as const }) : fail(409, 'INVALID_STATE', 'এই অনুরোধ এখন শেষ করা যাবে না।');
}

/** Customer: "the provider came, release the money" (no OTP needed). */
export async function customerWaive(customerUserId: string, customerProfileId: string, requestId: string): Promise<FlowResult<{ completed: true }>> {
  const row = await getPrisma().serviceRequest.findFirst({ where: { id: requestId, customerId: customerProfileId }, include: inc });
  if (!row) return fail(404, 'NOT_FOUND', 'বুকিং পাওয়া যায়নি।');
  if (!row.providerClaimedDoneAt) return fail(409, 'NOT_FINISHED', 'ডাক্তার এখনো সেবা শেষ করেননি।');
  if (!needsOtp(row)) return fail(409, 'NOT_NEEDED', 'এই বুকিংয়ের জন্য নিশ্চিতকরণ লাগে না।');
  await getPrisma().serviceRequest.update({ where: { id: requestId }, data: { customerWaivedAt: new Date() } });
  const done = await completeRequest(requestId, 'CUSTOMER_WAIVER', UserRole.CUSTOMER, customerUserId);
  return done ? ok({ completed: true as const }) : fail(409, 'INVALID_STATE', 'এই বুকিং এখন সম্পন্ন করা যাবে না।');
}

/** Either side opens (or adds to) an admin review. */
async function openDispute(requestId: string, side: 'PROVIDER' | 'CUSTOMER', claim: string): Promise<void> {
  const prisma = getPrisma();
  const existing = await prisma.serviceDispute.findFirst({ where: { serviceRequestId: requestId, status: 'OPEN' } });
  const data = side === 'PROVIDER' ? { providerClaim: claim } : { customerClaim: claim };
  if (existing) await prisma.serviceDispute.update({ where: { id: existing.id }, data });
  else await prisma.serviceDispute.create({ data: { serviceRequestId: requestId, ...data } });
}

export async function customerReportNotDone(customerProfileId: string, requestId: string, note: string): Promise<FlowResult<{ queued: true }>> {
  const row = await getPrisma().serviceRequest.findFirst({ where: { id: requestId, customerId: customerProfileId } });
  if (!row) return fail(404, 'NOT_FOUND', 'বুকিং পাওয়া যায়নি।');
  if (!needsOtp(row)) return fail(409, 'NOT_NEEDED', 'এই বুকিংয়ের জন্য প্রযোজ্য নয়।');
  if (!['ACCEPTED', 'ASSIGNED', 'IN_PROGRESS'].includes(row.status)) return fail(409, 'INVALID_STATE', 'এই বুকিং এখন আর বিরোধযোগ্য নয়।');
  await openDispute(requestId, 'CUSTOMER', note.trim().slice(0, 1000) || 'সেবা পাইনি');
  return ok({ queued: true as const });
}

export async function providerRequestReview(userId: string, requestId: string, note: string): Promise<FlowResult<{ queued: true }>> {
  const own = await ownedBy(userId, requestId);
  if (!own) return fail(404, 'NOT_FOUND', 'অনুরোধ পাওয়া যায়নি।');
  if (!needsOtp(own.row)) return fail(409, 'NOT_NEEDED', 'এই অনুরোধের জন্য প্রযোজ্য নয়।');
  if (!['ACCEPTED', 'ASSIGNED', 'IN_PROGRESS'].includes(own.row.status)) return fail(409, 'INVALID_STATE', 'এই অনুরোধ এখন আর যাচাইযোগ্য নয়।');
  await getPrisma().serviceRequest.update({ where: { id: requestId }, data: { providerClaimedDoneAt: own.row.providerClaimedDoneAt ?? new Date() } });
  await openDispute(requestId, 'PROVIDER', note.trim().slice(0, 1000) || 'সেবা দিয়েছি');
  return ok({ queued: true as const });
}

export type ProofInput = { kind: 'HOME_PHOTO' | 'ANIMAL_PHOTO' | 'OTHER'; mediaUrl: string; lat?: number | null | undefined; lng?: number | null | undefined; takenAt: string };

export async function submitProof(userId: string, requestId: string, p: ProofInput, now = new Date()): Promise<FlowResult<{ id: string }>> {
  const own = await ownedBy(userId, requestId);
  if (!own) return fail(404, 'NOT_FOUND', 'অনুরোধ পাওয়া যায়নি।');
  if (!needsOtp(own.row)) return fail(409, 'NOT_NEEDED', 'এই অনুরোধের জন্য প্রমাণ লাগে না।');
  const taken = new Date(p.takenAt);
  if (Number.isNaN(taken.getTime()) || taken.getTime() > now.getTime() + 5 * 60_000) return fail(422, 'INVALID_TIME', 'ছবির সময় সঠিক নয়।');
  if (!/^https:\/\//i.test(p.mediaUrl) && !p.mediaUrl.startsWith('/api/mobile/uploads/')) return fail(422, 'INVALID_MEDIA', 'ছবির লিংক সঠিক নয়।');
  const count = await getPrisma().serviceVisitProof.count({ where: { serviceRequestId: requestId } });
  if (count >= 12) return fail(422, 'TOO_MANY', 'এর বেশি প্রমাণ জমা দেওয়া যাবে না।');
  const row = await getPrisma().serviceVisitProof.create({
    data: { serviceRequestId: requestId, providerUserId: userId, kind: p.kind, mediaUrl: p.mediaUrl, lat: p.lat ?? null, lng: p.lng ?? null, takenAt: taken },
  });
  return ok({ id: row.id });
}

// ── Admin ───────────────────────────────────────────────────────────────

export type DisputeListItem = {
  requestId: string; disputeId: string | null; status: string; serviceTitle: string | null; amountBdt: number;
  providerClaim: string | null; customerClaim: string | null; createdAt: string; proofCount: number;
};

export async function adminListReviews(status: 'OPEN' | 'RESOLVED' = 'OPEN'): Promise<DisputeListItem[]> {
  const rows = await getPrisma().serviceDispute.findMany({
    where: { status }, orderBy: { createdAt: 'asc' }, take: 100,
    include: { serviceRequest: { select: { id: true, offeringTitle: true, prepaidBdt: true, _count: { select: { visitProofs: true } } } } },
  });
  return rows.map((d) => ({
    requestId: d.serviceRequestId, disputeId: d.id, status: d.status, serviceTitle: d.serviceRequest.offeringTitle,
    amountBdt: Number(d.serviceRequest.prepaidBdt ?? 0), providerClaim: d.providerClaim, customerClaim: d.customerClaim,
    createdAt: d.createdAt.toISOString(), proofCount: d.serviceRequest._count.visitProofs,
  }));
}

export type ReviewOverview = {
  requestId: string; status: string; deliveryMode: string | null; serviceTitle: string | null; prepaidBdt: number;
  servicePin: { lat: number; lng: number } | null;
  providerTrail: { lat: number; lng: number; at: string }[];
  location: LocationVerdict;
  proofs: { id: string; kind: string; mediaUrl: string; lat: number | null; lng: number | null; takenAt: string }[];
  dispute: { id: string; status: string; providerClaim: string | null; customerClaim: string | null; decision: string | null } | null;
  payments: { id: string; amountBdt: number; status: string; providerNetBdt: number }[];
  canRelease: boolean;
};

export async function adminOverview(requestId: string): Promise<FlowResult<ReviewOverview>> {
  const prisma = getPrisma();
  const row = await prisma.serviceRequest.findUnique({
    where: { id: requestId },
    include: { offering: { select: { kind: true, providerId: true } }, visitProofs: { orderBy: { takenAt: 'asc' } }, disputes: { orderBy: { createdAt: 'desc' }, take: 1 }, servicePayments: true },
  });
  if (!row) return fail(404, 'NOT_FOUND', 'অনুরোধ পাওয়া যায়নি।');
  const trail = row.offering
    ? await prisma.providerLocationPoint.findMany({
        where: { serviceRequestId: requestId, providerId: row.offering.providerId }, orderBy: { recordedAt: 'asc' }, take: 500,
      })
    : [];
  const pin = row.serviceLat != null && row.serviceLng != null ? { lat: row.serviceLat, lng: row.serviceLng } : null;
  const location = assessLocation(pin, trail.map((t) => ({ lat: t.lat, lng: t.lng, recordedAt: t.recordedAt })));
  const d = row.disputes[0];
  return ok({
    requestId, status: row.status, deliveryMode: row.deliveryMode, serviceTitle: row.offeringTitle, prepaidBdt: Number(row.prepaidBdt ?? 0),
    servicePin: pin,
    providerTrail: trail.map((t) => ({ lat: t.lat, lng: t.lng, at: t.recordedAt.toISOString() })),
    location,
    proofs: row.visitProofs.map((p) => ({ id: p.id, kind: p.kind, mediaUrl: p.mediaUrl, lat: p.lat, lng: p.lng, takenAt: p.takenAt.toISOString() })),
    dispute: d ? { id: d.id, status: d.status, providerClaim: d.providerClaim, customerClaim: d.customerClaim, decision: d.decision } : null,
    payments: row.servicePayments.map((p) => ({ id: p.id, amountBdt: Number(p.amountBdt), status: p.status, providerNetBdt: Number(p.providerNetBdt) })),
    canRelease: canDecide('RELEASE_TO_PROVIDER', row.visitProofs.map((p) => p.kind)).ok,
  });
}

export async function adminDecide(requestId: string, adminId: string, decision: AdminDecision, note: string): Promise<FlowResult<{ decision: AdminDecision }>> {
  const prisma = getPrisma();
  const row = await prisma.serviceRequest.findUnique({ where: { id: requestId }, include: { visitProofs: { select: { kind: true } } } });
  if (!row) return fail(404, 'NOT_FOUND', 'অনুরোধ পাওয়া যায়নি।');
  if (!needsOtp(row)) return fail(409, 'NOT_NEEDED', 'এই অনুরোধ বিরোধ-কিউয়ের নয়।');
  if (row.settledAt || !['ACCEPTED', 'ASSIGNED', 'IN_PROGRESS'].includes(row.status)) return fail(409, 'ALREADY_CLOSED', 'এই অনুরোধ আগেই নিষ্পত্তি হয়েছে।');
  const can = canDecide(decision, row.visitProofs.map((p) => p.kind));
  if (!can.ok) return fail(422, 'PROOF_REQUIRED', can.message);

  const now = new Date();
  const existing = await prisma.serviceDispute.findFirst({ where: { serviceRequestId: requestId, status: 'OPEN' } });
  const disputeData = { status: 'RESOLVED', decision, decisionNote: note.slice(0, 1000), decidedByAdminId: adminId, decidedAt: now };
  if (existing) await prisma.serviceDispute.update({ where: { id: existing.id }, data: disputeData });
  else await prisma.serviceDispute.create({ data: { serviceRequestId: requestId, ...disputeData } });

  if (decision === 'RELEASE_TO_PROVIDER') {
    await completeRequest(requestId, 'ADMIN', UserRole.ADMIN, adminId);
  } else {
    const upd = await prisma.serviceRequest.updateMany({
      where: { id: requestId, status: { in: ['ACCEPTED', 'ASSIGNED', 'IN_PROGRESS'] } },
      data: { status: 'CANCELLED', cancelledAt: now, cancelReason: 'অ্যাডমিন সিদ্ধান্তে ফেরত', settledAt: now, completionMethod: 'ADMIN' },
    });
    if (upd.count === 1) {
      const refunded = await refundRequestPayments(requestId);
      await prisma.providerPresence.updateMany({ where: { activeEmergencyRequestId: requestId }, data: { activeEmergencyRequestId: null } });
      const cust = await prisma.serviceRequest.findUnique({ where: { id: requestId }, select: { customer: { select: { userId: true } }, offeringTitle: true } });
      if (cust) {
        await notifyUser({
          userId: cust.customer.userId, title: 'টাকা ফেরত', body: 'অ্যাডমিন যাচাইয়ের পর টাকা ওয়ালেটে ফেরত দেওয়া হয়েছে।', event: 'BOOKING_REFUNDED', serviceRequestId: requestId,
          sms: { key: 'BOOKING_REFUNDED', vars: { amount: String(refunded) } },
        });
      }
    }
  }
  return ok({ decision });
}
