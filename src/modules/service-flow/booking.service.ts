import { Prisma, RequestPriority, ServiceRequestEventType, ServiceRequestStatus, ServiceRequestType, UserRole } from '../../generated/prisma/index.js';
import { getPrisma } from '../../shared/database/prisma.js';
import { appendTimelineEvent } from '../timeline/timeline.service.js';
import { isEmergencyMode, needsServiceArea, normalizeMode, type DeliveryMode } from '../partner-auth/service-modes.rules.js';

import { validLatLng } from './geo.rules.js';
import { offeringDeliveryAllowed } from './offering-delivery.service.js';
import { notifyUser } from './notify.service.js';
import { paidTotal, refundRequestPayments, startPayment } from './payment.service.js';
import {
  BOOKING_SPECIES, canTreat, confirmDeadline, confirmMinutesFor, offeringCoversSpecies, prepayPlan, prepayRuleFor,
  speciesGroup, UNPAID_HOLD_MINUTES, type PaymentPolicy, type PolicyMode, type PrepayPlan,
} from './policy.rules.js';
import { HOME_PLAN_DAYS } from './home-visit-plan.rules.js';
import { homeWindows } from './home-visit-plan.service.js';
import { offeringFee, type BookingTiming } from './offering-price.rules.js';
import { doctorWithinRadius } from './doctor-home-coverage.js';
import { allowedSpeciesOf, coversCustomer, customerAreaChain, presenceOf, providerRefOf, type ProviderRef } from './provider.service.js';
import { fail, ok, type FlowResult } from './result.js';
import { checkSlot, generateSlots, type Busy, type Slot } from './schedule.rules.js';
import { getPolicy } from './settings.service.js';
import { checkDoctorEmergency } from './doctor-emergency-review.service.js';
import { bookedVisits, overlaps } from './booked-visits.js';
import { bnDigits, formatSlotBn } from './sms.rules.js';

export type CustomerCtx = { userId: string; customerProfileId: string };

export type BookingInput = {
  offeringId: string;
  /** Optional: booking does not require a registered animal. */
  animalId?: string | undefined;
  species: string;
  problemOrSymptom: string;
  /** Online consultation only. */
  timing?: 'INSTANT' | 'SCHEDULED' | undefined;
  scheduledStart?: string | null | undefined;
  areaId?: string | null | undefined;
  villageId?: string | null | undefined;
  locationText?: string | null | undefined;
  serviceLat?: number | null | undefined;
  serviceLng?: number | null | undefined;
  payWith?: 'WALLET' | 'GATEWAY' | undefined;
  /** Only used when the policy lets the customer choose (OPTIONAL rule). */
  payChoice?: 'ONLINE' | 'CASH' | undefined;
  /** Online consultation this home visit follows. */
  parentRequestId?: string | null | undefined;
  metadata?: Record<string, unknown> | undefined;
};

const dec = (n: number): Prisma.Decimal => new Prisma.Decimal((Math.round(n * 100) / 100).toFixed(2));

export function policyModeOf(mode: DeliveryMode): PolicyMode {
  const m = normalizeMode(mode);
  return m === 'FIELD_SERVICE' ? 'HOME_VISIT' : (m as PolicyMode);
}

function requestTypeFor(mode: DeliveryMode): { type: ServiceRequestType; slug: string } {
  switch (normalizeMode(mode)) {
    case 'ONLINE_CONSULTATION':
      return { type: ServiceRequestType.ONLINE_CONSULTATION_LATER, slug: 'online-consultation' };
    case 'EMERGENCY_CALL':
    case 'EMERGENCY_HOME':
      return { type: ServiceRequestType.EMERGENCY_DOCTOR, slug: 'emergency' };
    case 'FIELD_SERVICE':
      return { type: ServiceRequestType.AI_SERVICE, slug: 'ai-service' };
    default:
      return { type: ServiceRequestType.DOCTOR_HOME_VISIT, slug: 'doctor-visit' };
  }
}

const requestInclude = {
  offering: { select: { id: true, title: true, kind: true, providerId: true, mode: true } },
  customer: { select: { userId: true, displayName: true } },
} as const;

type RequestRow = Prisma.ServiceRequestGetPayload<{ include: typeof requestInclude }>;

/** Provider's already-booked time between two instants (unpaid holds count until they expire). */
export async function busyOf(ref: Pick<ProviderRef, 'kind' | 'providerId'> & { userId?: string }, from: Date, to: Date, slotMinutes: number, db: Prisma.TransactionClient = getPrisma()): Promise<Busy[]> {
  const visits = await bookedVisits(db, ref, from, to, slotMinutes);
  // A doctor on a scheduled video consultation cannot be visiting a farm.
  const calls = ref.kind === 'DOCTOR' && ref.userId ? await db.telemedConsultation.findMany({
    where: { doctorUserId: ref.userId, mode: 'SCHEDULED', status: { in: ['PENDING_PAYMENT', 'SCHEDULED', 'IN_PROGRESS'] },
      scheduledStart: { gte: new Date(from.getTime() - 86_400_000), lt: to } },
    select: { scheduledStart: true, scheduledEnd: true },
  }) : [];
  return [...visits, ...calls.map((r) => ({
    start: r.scheduledStart!,
    end: r.scheduledEnd ?? new Date(r.scheduledStart!.getTime() + slotMinutes * 60_000),
  }))];
}

async function windowsOf(userId: string): Promise<{ weekday: number; startMinute: number; endMinute: number }[]> {
  return getPrisma().partnerScheduleSlot.findMany({
    where: { userId },
    select: { weekday: true, startMinute: true, endMinute: true },
  });
}

/** Weekly hours, or the dated plan of a doctor who made one for home visits. */
async function timesOf(ref: ProviderRef, mode: DeliveryMode, areaIds: readonly string[] | null, horizonDays: number, now: Date) {
  const dated = ref.kind === 'DOCTOR' && mode === 'HOME_VISIT' ? await homeWindows(ref.providerId, areaIds, now) : null;
  return { windows: dated ? [] : await windowsOf(ref.userId), dated, days: dated ? HOME_PLAN_DAYS : horizonDays };
}

async function loadOffering(offeringId: string) {
  const offering = await getPrisma().providerServiceOffering.findFirst({
    where: { id: offeringId, isActive: true, adminHidden: false, approval: 'APPROVED' },
  });
  if (!offering || !await offeringDeliveryAllowed(offering.catalogId, offering.mode)) return null;
  return offering;
}

export type SlotsView = { slots: Slot[]; lengthMinutes: number; timingOptions: ('INSTANT' | 'SCHEDULED')[] };

/** Bookable times of a gig for the customer's picker. */
export async function listSlots(
  offeringId: string, now = new Date(), customer: { areaId?: string | null; villageId?: string | null } = {},
): Promise<FlowResult<SlotsView>> {
  const off = await loadOffering(offeringId);
  if (!off) return fail(404, 'NOT_FOUND', 'এই সেবাটি আর পাওয়া যাচ্ছে না।');
  const ref = await providerRefOf(off.kind, off.providerId);
  if (!ref || !ref.active) return fail(409, 'PROVIDER_UNAVAILABLE', 'এই সেবাদাতা এখন সেবা দিচ্ছেন না।');
  const policy = await getPolicy();
  const length = off.durationMinutes && off.durationMinutes > 0 ? off.durationMinutes : policy.slotMinutes;
  const areaIds = customer.areaId || customer.villageId ? await customerAreaChain(customer) : null;
  const { windows, dated, days } = await timesOf(ref, normalizeMode(off.mode as DeliveryMode), areaIds, policy.bookingHorizonDays, now);
  const end = new Date(now.getTime() + (days + 1) * 86_400_000);
  const busy = await busyOf(ref, now, end, length);
  const slots = generateSlots({
    windows, dated, now, days, stepMinutes: policy.slotMinutes,
    lengthMinutes: length, busy, minLeadMinutes: policy.minLeadMinutes,
  });
  // Only online consultations can be instant; home and clinic visits always need a time.
  const modes = off.mode !== 'ONLINE_CONSULTATION' ? ['SCHEDULED'] : off.bookingModes.length > 0 ? off.bookingModes : ['INSTANT', 'SCHEDULED'];
  return ok({
    slots,
    lengthMinutes: length,
    timingOptions: (['INSTANT', 'SCHEDULED'] as const).filter((m) => modes.includes(m)),
  });
}

export type QuoteView = {
  mode: string;
  totalBdt: number;
  rule: string;
  percent: number | null;
  prepayBdt: number;
  cashBdt: number;
  cashChoiceAllowed: boolean;
  mustPayFirst: boolean;
};

export async function quote(offeringId: string, species: string, choice: 'ONLINE' | 'CASH' = 'ONLINE', timing: BookingTiming = 'SCHEDULED'): Promise<FlowResult<QuoteView>> {
  if (!(BOOKING_SPECIES as readonly string[]).includes(species)) return fail(422, 'INVALID_SPECIES', 'প্রাণীর ধরন সঠিক নয়।');
  const off = await loadOffering(offeringId);
  if (!off) return fail(404, 'NOT_FOUND', 'এই সেবাটি আর পাওয়া যাচ্ছে না।');
  const policy = await getPolicy();
  const mode = normalizeMode(off.mode as DeliveryMode);
  const rule = prepayRuleFor(policy, policyModeOf(mode), species);
  const total = Number(offeringFee(off, timing));
  const plan = prepayPlan(rule, total, choice);
  return ok({
    mode, totalBdt: total, rule: rule.type, percent: rule.type === 'PERCENT' ? rule.percent : null,
    prepayBdt: plan.prepayBdt, cashBdt: plan.cashBdt, cashChoiceAllowed: plan.cashChoiceAllowed, mustPayFirst: plan.mustPayFirst,
  });
}

export type BookingView = {
  id: string;
  status: string;
  deliveryMode: string | null;
  species: string | null;
  serviceTitle: string | null;
  providerName: string | null;
  totalBdt: number;
  prepaidBdt: number;
  cashDueBdt: number;
  awaitingPayment: boolean;
  scheduledStart: string | null;
  scheduledEnd: string | null;
  confirmDeadlineAt: string | null;
  secondsLeft: number | null;
  /** Clinic services only: where the patient goes. */
  clinicAddress: string | null;
  serviceLat: number | null;
  serviceLng: number | null;
  homeVisitRecommended: boolean;
  /** Shown only to the customer once the provider says the service is done. */
  completionOtp: string | null;
  completionMethod: string | null;
  createdAt: string;
};

export function isAwaitingPayment(r: Pick<RequestRow, 'paymentMode' | 'prepaidBdt' | 'status'>): boolean {
  return (r.paymentMode === 'PREPAID' || r.paymentMode === 'PARTIAL') && r.prepaidBdt === null && r.status === 'PENDING';
}

export async function viewOf(row: RequestRow, now = new Date(), opts: { otp?: string | null; providerName?: string | null } = {}): Promise<BookingView> {
  const recommended = await getPrisma().serviceRequestTimelineEvent.count({
    where: { serviceRequestId: row.id, eventType: ServiceRequestEventType.NOTE_ADDED, note: 'HOME_VISIT_RECOMMENDED' },
  });
  const total = Number(row.totalFeeBdt ?? row.offeringPriceBdt ?? 0);
  const prepaid = Number(row.prepaidBdt ?? 0);
  return {
    id: row.id,
    status: row.status,
    deliveryMode: row.deliveryMode,
    species: row.species,
    serviceTitle: row.offeringTitle ?? row.offering?.title ?? null,
    providerName: opts.providerName ?? null,
    totalBdt: total,
    prepaidBdt: prepaid,
    cashDueBdt: Math.max(0, Math.round((total - prepaid) * 100) / 100),
    awaitingPayment: isAwaitingPayment(row),
    scheduledStart: row.scheduledStart?.toISOString() ?? null,
    scheduledEnd: row.scheduledEnd?.toISOString() ?? null,
    confirmDeadlineAt: row.confirmDeadlineAt?.toISOString() ?? null,
    secondsLeft:
      row.confirmDeadlineAt && row.status === 'PENDING'
        ? Math.max(0, Math.round((row.confirmDeadlineAt.getTime() - now.getTime()) / 1000))
        : null,
    clinicAddress: row.deliveryMode === 'CLINIC_VISIT' ? row.locationText : null,
    serviceLat: row.serviceLat,
    serviceLng: row.serviceLng,
    homeVisitRecommended: recommended > 0,
    completionOtp: opts.otp ?? null,
    completionMethod: row.completionMethod,
    createdAt: row.createdAt.toISOString(),
  };
}

function checkPin(input: BookingInput, required: boolean): string | null {
  const has = input.serviceLat != null || input.serviceLng != null;
  if (has && !validLatLng(input.serviceLat, input.serviceLng)) return 'মানচিত্রের অবস্থান সঠিক নয়।';
  if (required && !has) return 'সেবার ঠিকানা মানচিত্রে চিহ্নিত করুন।';
  return null;
}

/** Creates a booking (any mode). Payment is started when the policy requires it. */
export async function placeBooking(
  customer: CustomerCtx,
  input: BookingInput,
  now = new Date(),
): Promise<FlowResult<{ booking: BookingView; payment: { status: 'NONE' | 'CAPTURED' | 'PENDING' | 'FAILED'; code?: string | undefined; message?: string | undefined; redirectUrl?: string | undefined } }>> {
  const prisma = getPrisma();
  if (!(BOOKING_SPECIES as readonly string[]).includes(input.species)) return fail(422, 'INVALID_SPECIES', 'প্রাণীর ধরন বেছে নিন।');
  if (input.problemOrSymptom.trim().length < 2) return fail(422, 'VALIDATION_ERROR', 'সমস্যার বিবরণ লিখুন।');

  const off = await loadOffering(input.offeringId);
  if (!off) return fail(404, 'NOT_FOUND', 'এই সেবাটি আর পাওয়া যাচ্ছে না।');
  const mode = normalizeMode(off.mode as DeliveryMode);
  const clinic = mode === 'CLINIC_VISIT';
  const emergency = isEmergencyMode(mode);

  const ref = await providerRefOf(off.kind, off.providerId);
  if (!ref || !ref.active) return fail(409, 'PROVIDER_UNAVAILABLE', 'এই সেবাদাতা এখন সেবা দিচ্ছেন না।');
  if (ref.kind === 'HEALTH_WORKER') return fail(422, 'PROVIDER_KIND_UNSUPPORTED', 'এই ধরনের সেবাদাতার বুকিং এখনো চালু হয়নি।');
  if (ref.userId === customer.userId) return fail(422, 'SELF_BOOKING', 'নিজের সেবা নিজে বুক করা যাবে না।');

  // The patient comes to the doctor, so the booking carries the chamber's address.
  let clinicPlace: string | null = null;
  if (clinic) {
    const d = await prisma.doctorProfile.findUnique({ where: { id: ref.providerId }, select: { clinicName: true, clinicAddress: true } });
    if (!d?.clinicAddress) return fail(409, 'CLINIC_ADDRESS_MISSING', 'ডাক্তার এখনো চেম্বারের ঠিকানা দেননি।');
    clinicPlace = [d.clinicName, d.clinicAddress].filter(Boolean).join(', ');
  }

  let animal: { id: string } | null = null;
  if (input.animalId) {
    animal = await prisma.animal.findFirst({
      where: { id: input.animalId, ownerId: customer.customerProfileId, deletedAt: null, status: 'ACTIVE' },
      select: { id: true },
    });
    if (!animal) return fail(404, 'NOT_FOUND', 'প্রাণীটি পাওয়া যায়নি।');
  }

  if (off.kind !== 'DOCTOR') return fail(422, 'PROVIDER_KIND_UNSUPPORTED', 'এই ধরনের সেবাদাতার বুকিং এখনো চালু হয়নি।');
  // Species must match the selected doctor offering. Price remains database-owned.
  if (!offeringCoversSpecies(off.species, input.species)) {
    return fail(422, 'SPECIES_MISMATCH', 'এই সেবাটি এই প্রাণীর জন্য নয়।');
  }
  const allowed = await allowedSpeciesOf(ref.userId);
  if (mode === 'EMERGENCY_CALL' && (ref.kind !== 'DOCTOR' ||
      !(await checkDoctorEmergency(ref.providerId, input.species)).eligible))
    return fail(403, 'EMERGENCY_NOT_APPROVED', 'এই প্রাণীর জন্য জরুরি পরামর্শের অনুমোদন নেই।');
  if (!canTreat(allowed, input.species)) {
    return fail(422, 'SPECIES_NOT_APPROVED', 'এই সেবাদাতা এই প্রাণীর চিকিৎসায় অনুমোদিত নন।');
  }

  const policy = await getPolicy();
  const pres = await presenceOf(ref.kind, ref.providerId, policy.heartbeatStaleSec, now);
  const length = off.durationMinutes && off.durationMinutes > 0 ? off.durationMinutes : policy.slotMinutes;

  // Travelling modes only inside the provider's service area (also enforced here, not only in the app).
  if (needsServiceArea(mode)) {
    if (!input.areaId && !input.villageId) return fail(422, 'LOCATION_REQUIRED', 'সেবার এলাকা বেছে নিন।');
    const covered = await coversCustomer(ref, { areaId: input.areaId, villageId: input.villageId });
    if (!covered) {
      return fail(422, 'OUT_OF_AREA', 'এই সেবাদাতা আপনার এলাকায় বাসায় গিয়ে সেবা দেন না। অনলাইন কনসালটেশন বেছে নিতে পারেন।');
    }
    const pinError = checkPin(input, ref.kind === 'DOCTOR' || mode === 'HOME_VISIT' || mode === 'EMERGENCY_HOME');
    if (pinError) return fail(422, 'PIN_REQUIRED', pinError);
    if (ref.kind === 'DOCTOR' &&
        !await doctorWithinRadius(ref.providerId, input.serviceLat, input.serviceLng,
          await customerAreaChain({ areaId: input.areaId, villageId: input.villageId }))) {
      return fail(422, 'OUT_OF_RADIUS', 'এই অবস্থান ডাক্তারের অনুমোদিত সেবার সীমার বাইরে।');
    }
  }

  // Timing
  let scheduledStart: Date | null = null;
  let scheduledEnd: Date | null = null;
  let instantLike = false; // provider must confirm within a deadline
  let deadlineMinutes = 0;
  let timing: 'INSTANT' | 'SCHEDULED' = 'SCHEDULED';

  if (emergency) {
    timing = 'INSTANT';
    instantLike = true;
    deadlineMinutes = confirmMinutesFor(policy, 'EMERGENCY');
    if (!pres.emergencyEnabled) return fail(409, 'EMERGENCY_OFF', 'এই ডাক্তার এখন জরুরি সেবা নিচ্ছেন না।');
    if (!pres.reachable) return fail(409, 'PROVIDER_OFFLINE', 'এই ডাক্তার এখন অফলাইন।');
    if (pres.activeEmergencyRequestId) return fail(409, 'PROVIDER_BUSY', 'এই ডাক্তার এখন অন্য জরুরি সেবায় ব্যস্ত।');
    if (mode === 'EMERGENCY_CALL' && !pres.active) return fail(409, 'PROVIDER_NOT_ACTIVE', 'এই ডাক্তার এখন সক্রিয় নেই।');
  } else if (mode === 'ONLINE_CONSULTATION') {
    const allowedTimings = off.bookingModes.length > 0 ? off.bookingModes : ['INSTANT', 'SCHEDULED'];
    timing = input.timing ?? (allowedTimings.includes('SCHEDULED') ? 'SCHEDULED' : 'INSTANT');
    if (!allowedTimings.includes(timing)) return fail(422, 'TIMING_NOT_OFFERED', 'এই ডাক্তার এই ধরনের বুকিং নেন না।');
    if (timing === 'INSTANT') {
      if (!pres.active) return fail(409, 'PROVIDER_NOT_ACTIVE', 'ডাক্তার এখন সক্রিয় নেই। সময় নির্ধারণ করে বুক করুন।');
      instantLike = true;
      deadlineMinutes = confirmMinutesFor(policy, 'INSTANT');
    }
  }
  if (!instantLike) {
    if (!input.scheduledStart) return fail(422, 'SLOT_REQUIRED', 'একটি সময় বেছে নিন।');
    const start = new Date(input.scheduledStart);
    const areaIds = mode === 'HOME_VISIT' ? await customerAreaChain({ areaId: input.areaId, villageId: input.villageId }) : null;
    const { windows, dated, days } = await timesOf(ref, mode, areaIds, policy.bookingHorizonDays, now);
    const busy = await busyOf(ref, now, new Date(now.getTime() + (days + 1) * 86_400_000), length);
    const slot = checkSlot(start, {
      windows, dated, now, stepMinutes: policy.slotMinutes, lengthMinutes: length, busy,
      minLeadMinutes: policy.minLeadMinutes, horizonDays: days,
    });
    if (!slot.ok) return fail(409, `SLOT_${slot.code}`, slot.message);
    scheduledStart = start;
    scheduledEnd = slot.end;
  }

  // Follow-up home visit after an online consultation.
  if (input.parentRequestId) {
    const parent = await prisma.serviceRequest.findFirst({
      where: { id: input.parentRequestId, customerId: customer.customerProfileId, deliveryMode: 'ONLINE_CONSULTATION' },
      select: { id: true, offering: { select: { providerId: true, kind: true } } },
    });
    if (!parent || parent.offering?.providerId !== off.providerId) {
      return fail(422, 'PARENT_INVALID', 'আগের কনসালটেশন পাওয়া যায়নি।');
    }
    const rec = await prisma.serviceRequestTimelineEvent.count({
      where: { serviceRequestId: parent.id, eventType: ServiceRequestEventType.NOTE_ADDED, note: 'HOME_VISIT_RECOMMENDED' },
    });
    if (rec === 0) return fail(422, 'NOT_RECOMMENDED', 'ডাক্তার এখনো বাসায় ভিজিটের সুপারিশ করেননি।');
  }

  // Money
  const fee = offeringFee(off, timing);
  const total = Number(fee);
  const rule = prepayRuleFor(policy, policyModeOf(mode), input.species);
  const plan = prepayPlan(rule, total, input.payChoice ?? 'ONLINE');
  const paymentMode = plan.prepayBdt > 0 ? (plan.cashBdt > 0 ? 'PARTIAL' : 'PREPAID') : 'CASH';

  const cat = requestTypeFor(mode);
  const category = await prisma.serviceCategory.findUnique({ where: { slug: cat.slug }, select: { id: true } });
  if (!category) return fail(500, 'CATEGORY_MISSING', 'সেবার ক্যাটাগরি সেটআপ করা নেই।');

  const row = await prisma.$transaction(async (tx) => {
    // Same lock as online appointments, so two customers cannot take one time together.
    await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtext(${ref.providerId}))`;
    if (scheduledStart && scheduledEnd &&
      overlaps(await busyOf(ref, scheduledStart, scheduledEnd, length, tx), scheduledStart, scheduledEnd)) return null;
    return tx.serviceRequest.create({
      data: {
        customerId: customer.customerProfileId,
        animalId: animal?.id ?? null,
        serviceCategoryId: category.id,
        serviceType: cat.type,
        problemOrSymptom: input.problemOrSymptom.trim(),
        areaId: input.areaId?.trim() || null,
        villageId: input.villageId?.trim() || null,
        locationText: clinicPlace ? `চেম্বার: ${clinicPlace}` : input.locationText?.trim() || null,
        preferredTime: instantLike ? 'INSTANT' : null,
        offeringId: off.id,
        offeringTitle: off.title,
        offeringPriceBdt: fee,
        deliveryMode: mode,
        species: input.species,
        parentRequestId: input.parentRequestId ?? null,
        paymentMode,
        totalFeeBdt: dec(total),
        serviceLat: input.serviceLat ?? null,
        serviceLng: input.serviceLng ?? null,
        scheduledStart,
        scheduledEnd,
        status: 'PENDING',
        isEmergency: emergency,
        priority: emergency ? RequestPriority.EMERGENCY : RequestPriority.NORMAL,
      },
      include: requestInclude,
    });
  });
  if (!row) return fail(409, 'SLOT_TAKEN', 'এই সময়টি এইমাত্র বুক হয়ে গেছে। অন্য সময় বেছে নিন।');
  await appendTimelineEvent({
    serviceRequestId: row.id,
    eventType: ServiceRequestEventType.CREATED,
    actorRole: UserRole.CUSTOMER,
    actorUserId: customer.userId,
    note: input.problemOrSymptom.trim(),
    metadata: {
      deliveryMode: mode,
      timing,
      species: input.species,
      ...(input.metadata ?? {}),
    },
  });

  // Provider is contacted only after any required payment is captured.
  let payment: { status: 'NONE' | 'CAPTURED' | 'PENDING' | 'FAILED'; code?: string | undefined; message?: string | undefined; redirectUrl?: string | undefined } = { status: 'NONE' };
  if (plan.mustPayFirst) {
    const started = await startPayment({
      serviceRequestId: row.id,
      customerUserId: customer.userId,
      amountBdt: plan.prepayBdt,
      method: input.payWith ?? 'WALLET',
    });
    if (!started.ok) payment = { status: 'FAILED', code: started.code, message: started.message };
    else if (started.data.captured) payment = { status: 'CAPTURED' };
    else payment = { status: 'PENDING', redirectUrl: started.data.redirectUrl };
  }
  if (!plan.mustPayFirst || payment.status === 'CAPTURED') {
    await activateBooking(row.id, { instantLike, deadlineMinutes, now });
  }
  const fresh = await prisma.serviceRequest.findUniqueOrThrow({ where: { id: row.id }, include: requestInclude });
  return ok({ booking: await viewOf(fresh, now, { providerName: ref.displayName }), payment });
}

/**
 * Sends a paid (or free) booking to its provider. Scheduled bookings are confirmed on the spot;
 * instant / emergency ones wait for the provider until the deadline.
 */
export async function activateBooking(
  requestId: string,
  hint?: { instantLike?: boolean; deadlineMinutes?: number; now?: Date },
): Promise<boolean> {
  const prisma = getPrisma();
  const now = hint?.now ?? new Date();
  const row = await prisma.serviceRequest.findUnique({ where: { id: requestId }, include: requestInclude });
  if (!row || row.status !== 'PENDING' || !row.offering) return false;
  if (row.assignedDoctorId || row.assignedTechnicianId) return false;
  const policy = await getPolicy();
  const mode = (row.deliveryMode ?? 'HOME_VISIT') as DeliveryMode;
  const instantLike = hint?.instantLike ?? (row.scheduledStart === null);
  const minutes =
    hint?.deadlineMinutes ?? confirmMinutesFor(policy, isEmergencyMode(mode) ? 'EMERGENCY' : 'INSTANT');
  const paid = await paidTotal(requestId);
  const ref = await providerRefOf(row.offering.kind, row.offering.providerId);
  if (!ref) return false;

  const assign =
    ref.kind === 'DOCTOR' ? { assignedDoctorId: ref.providerId } : { assignedTechnicianId: ref.providerId };
  const claimed = await prisma.serviceRequest.updateMany({
    where: { id: requestId, status: 'PENDING', assignedDoctorId: null, assignedTechnicianId: null },
    data: {
      ...assign,
      assignedAt: now,
      prepaidBdt: dec(paid),
      ...(instantLike
        ? { confirmDeadlineAt: confirmDeadline(now, minutes) }
        : { status: 'ACCEPTED', confirmedAt: now }),
    },
  });
  if (claimed.count === 0) return false;

  const title = row.offeringTitle ?? 'সেবা';
  if (instantLike) {
    await notifyUser({
      userId: row.customer.userId, title: 'অনুরোধ পাঠানো হয়েছে', body: `${title} — ডাক্তারের কনফার্মের অপেক্ষা`,
      event: 'BOOKING_SENT', serviceRequestId: requestId,
      sms: { key: 'BOOKING_INSTANT', vars: { service: title, minutes: bnDigits(minutes) } },
    });
  } else if (row.scheduledStart) {
    await notifyUser({
      userId: row.customer.userId, title: 'বুকিং নিশ্চিত', body: `${title} — ${formatSlotBn(row.scheduledStart)}`,
      event: 'BOOKING_CONFIRMED', serviceRequestId: requestId,
      sms: { key: 'BOOKING_SCHEDULED', vars: { service: title, time: formatSlotBn(row.scheduledStart) } },
    });
  }
  await notifyUser({
    userId: ref.userId, title: 'নতুন অনুরোধ', body: `${title}${row.scheduledStart ? ` — ${formatSlotBn(row.scheduledStart)}` : ''}`,
    event: 'PROVIDER_NEW_REQUEST', serviceRequestId: requestId,
    ...(instantLike ? { sms: { key: 'PROVIDER_NEW_REQUEST' as const, vars: { service: title } } } : {}),
  });
  return true;
}

export async function getCustomerBooking(customer: CustomerCtx, requestId: string, now = new Date()): Promise<FlowResult<BookingView>> {
  let row = await getPrisma().serviceRequest.findFirst({
    where: { id: requestId, customerId: customer.customerProfileId, deliveryMode: { not: null } },
    include: requestInclude,
  });
  if (!row) return fail(404, 'NOT_FOUND', 'বুকিং পাওয়া যায়নি।');
  // The customer is watching the countdown: settle an overdue request right now instead of waiting for the sweeper.
  if (row.status === 'PENDING' && row.confirmDeadlineAt && row.confirmDeadlineAt.getTime() <= now.getTime()) {
    if (await cancelWithRefund(row.id, 'SYSTEM', 'ডাক্তার সময়মতো সাড়া দেননি')) {
      row = await getPrisma().serviceRequest.findUniqueOrThrow({ where: { id: row.id }, include: requestInclude });
    }
  }
  const ref = row.offering ? await providerRefOf(row.offering.kind, row.offering.providerId) : null;
  const { customerOtpFor } = await import('./completion.service.js');
  return ok(await viewOf(row, now, { providerName: ref?.displayName ?? null, otp: await customerOtpFor(row) }));
}

export async function listCustomerBookings(customer: CustomerCtx, limit = 30, now = new Date()): Promise<BookingView[]> {
  const rows = await getPrisma().serviceRequest.findMany({
    where: { customerId: customer.customerProfileId, deliveryMode: { not: null } },
    orderBy: { createdAt: 'desc' },
    take: Math.min(60, limit),
    include: requestInclude,
  });
  return Promise.all(rows.map((r) => viewOf(r, now)));
}

/** Customer pays (again) for a booking that is still waiting for its prepayment. */
export async function payForBooking(
  customer: CustomerCtx,
  requestId: string,
  payWith: 'WALLET' | 'GATEWAY',
): Promise<FlowResult<{ booking: BookingView; payment: { status: 'CAPTURED' | 'PENDING'; redirectUrl?: string } }>> {
  const prisma = getPrisma();
  const row = await prisma.serviceRequest.findFirst({
    where: { id: requestId, customerId: customer.customerProfileId },
    include: requestInclude,
  });
  if (!row) return fail(404, 'NOT_FOUND', 'বুকিং পাওয়া যায়নি।');
  if (!isAwaitingPayment(row)) return fail(409, 'NOT_AWAITING_PAYMENT', 'এই বুকিংয়ে পেমেন্ট বাকি নেই।');
  const policy = await getPolicy();
  const mode = (row.deliveryMode ?? 'HOME_VISIT') as DeliveryMode;
  const rule = prepayRuleFor(policy, policyModeOf(mode), row.species ?? 'cow');
  const total = Number(row.totalFeeBdt ?? 0);
  const plan = prepayPlan(rule, total, row.paymentMode === 'CASH' ? 'CASH' : 'ONLINE');
  const amount = plan.prepayBdt > 0 ? plan.prepayBdt : total;
  const started = await startPayment({ serviceRequestId: row.id, customerUserId: customer.userId, amountBdt: amount, method: payWith });
  if (!started.ok) return started;
  if (started.data.captured) {
    await activateBooking(row.id, { instantLike: row.scheduledStart === null });
    const fresh = await prisma.serviceRequest.findUniqueOrThrow({ where: { id: row.id }, include: requestInclude });
    return ok({ booking: await viewOf(fresh), payment: { status: 'CAPTURED' } });
  }
  return ok({ booking: await viewOf(row), payment: { status: 'PENDING', ...(started.data.redirectUrl ? { redirectUrl: started.data.redirectUrl } : {}) } });
}

/** Gateway return / webhook: payment captured → activate the booking. */
export async function onGatewayCaptured(requestId: string): Promise<void> {
  await activateBooking(requestId);
}

/**
 * Customer cancellation. Unpaid: free. Paid: not possible before the provider has answered
 * (the system refunds automatically if they do not); after that, no refund — the provider is paid.
 */
export async function cancelByCustomer(customer: CustomerCtx, requestId: string): Promise<FlowResult<BookingView>> {
  const prisma = getPrisma();
  const row = await prisma.serviceRequest.findFirst({
    where: { id: requestId, customerId: customer.customerProfileId },
    include: requestInclude,
  });
  if (!row) return fail(404, 'NOT_FOUND', 'বুকিং পাওয়া যায়নি।');
  if (row.status !== 'PENDING' && row.status !== 'ACCEPTED' && row.status !== 'ASSIGNED') {
    return fail(409, 'NOT_CANCELLABLE', 'এই বুকিং এখন আর বাতিল করা যাবে না।');
  }
  const paid = await paidTotal(requestId);
  if (paid > 0 && row.status === 'PENDING' && row.confirmDeadlineAt) {
    return fail(409, 'WAIT_FOR_PROVIDER', 'অনুরোধ ডাক্তারের কাছে পাঠানো হয়েছে। সময়ের মধ্যে সাড়া না দিলে পুরো টাকা ওয়ালেটে ফেরত যাবে।');
  }
  const { settleRequestPayments } = await import('./payment.service.js');
  const upd = await prisma.serviceRequest.updateMany({
    where: { id: requestId, status: { in: ['PENDING', 'ACCEPTED', 'ASSIGNED'] } },
    data: { status: 'CANCELLED', cancelledAt: new Date(), cancelReason: 'গ্রাহক বাতিল করেছেন' },
  });
  if (upd.count === 0) return fail(409, 'NOT_CANCELLABLE', 'এই বুকিং এখন আর বাতিল করা যাবে না।');
  if (paid > 0) await settleRequestPayments(requestId); // no refund after payment
  await prisma.serviceRequest.update({ where: { id: requestId }, data: paid > 0 ? { settledAt: new Date(), completionMethod: 'CUSTOMER_CANCEL' } : {} });
  await appendTimelineEvent({
    serviceRequestId: requestId, eventType: ServiceRequestEventType.CANCELLED, actorRole: UserRole.CUSTOMER,
    actorUserId: customer.userId, note: paid > 0 ? 'পেমেন্টের পর গ্রাহক বাতিল — ফেরত নেই' : 'গ্রাহক বাতিল',
  });
  const fresh = await prisma.serviceRequest.findUniqueOrThrow({ where: { id: requestId }, include: requestInclude });
  return ok(await viewOf(fresh));
}

/** Cancels a booking because of the provider/system and refunds everything to the wallet. */
export async function cancelWithRefund(
  requestId: string,
  by: 'PROVIDER' | 'SYSTEM',
  reason: string,
  smsKey: 'BOOKING_REFUNDED' | 'BOOKING_CANCELLED' = 'BOOKING_REFUNDED',
): Promise<boolean> {
  const prisma = getPrisma();
  const upd = await prisma.serviceRequest.updateMany({
    where: { id: requestId, status: { in: ['PENDING', 'ACCEPTED', 'ASSIGNED'] } },
    data: { status: by === 'PROVIDER' ? 'REJECTED' : 'CANCELLED', cancelledAt: new Date(), cancelReason: reason },
  });
  if (upd.count === 0) return false;
  const refunded = await refundRequestPayments(requestId);
  const row = await prisma.serviceRequest.findUnique({ where: { id: requestId }, include: requestInclude });
  if (row) {
    await appendTimelineEvent({
      serviceRequestId: requestId, eventType: by === 'PROVIDER' ? ServiceRequestEventType.REJECTED : ServiceRequestEventType.CANCELLED,
      actorRole: by === 'PROVIDER' ? UserRole.DOCTOR : null, note: reason, metadata: { refundedBdt: refunded },
    });
    await notifyUser({
      userId: row.customer.userId, title: refunded > 0 ? 'টাকা ফেরত' : 'বুকিং বাতিল', body: reason,
      event: 'BOOKING_CANCELLED', serviceRequestId: requestId,
      sms: { key: refunded > 0 ? smsKey : 'BOOKING_CANCELLED', vars: { service: row.offeringTitle ?? 'সেবা', amount: bnDigits(refunded) } },
    });
  }
  return true;
}

export { UNPAID_HOLD_MINUTES, speciesGroup };
export type { PaymentPolicy, PrepayPlan };
