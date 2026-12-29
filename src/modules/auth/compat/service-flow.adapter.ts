import { z } from 'zod';

import { requireAdminApiActor } from '../../../legacy/web/lib/admin-auth/api-guard.js';
import { jsonError, jsonOk } from '../../../legacy/web/lib/api-response.js';
import { requireMobileCustomer } from '../../../legacy/web/lib/mobile-auth/guard.js';
import { getPrisma } from '../../../shared/database/prisma.js';
import { requirePartnerUser } from '../../partner-auth/partner-guard.js';
import { guardRequestBody } from '../../contact-guard/http.js';
import {
  cancelByCustomer, getCustomerBooking, listCustomerBookings, listSlots, payForBooking, placeBooking, quote,
} from '../../service-flow/booking.service.js';
import {
  adminDecide, adminListReviews, adminOverview, customerReportNotDone, customerWaive, providerFinish,
  providerRequestReview, providerVerifyOtp, submitProof,
} from '../../service-flow/completion.service.js';
import { voucherForRequest } from '../../service-flow/earnings.service.js';
import { listEmergencyProviders } from '../../service-flow/emergency.service.js';
import { liveLocationForCustomer, postLocation } from '../../service-flow/location.service.js';
import { getPresence, heartbeat, setEmergencyEnabled, setToggle } from '../../service-flow/presence.service.js';
import {
  confirmBooking, listProviderBookings, recommendHomeVisit, rejectBooking, revealCustomerPhone, startBooking,
} from '../../service-flow/provider-actions.service.js';
import { BOOKING_SPECIES } from '../../service-flow/policy.rules.js';
import type { FlowResult } from '../../service-flow/result.js';
import { getPolicy, getSmsTemplates, savePolicy, saveSmsTemplates } from '../../service-flow/settings.service.js';
import { creditWallet, getWallet } from '../../service-flow/wallet.service.js';

type IdCtx = { params: Promise<{ id: string }> };

function respond<T>(r: FlowResult<T>, status = 200): Response {
  return r.ok ? jsonOk(r.data, { status }) : jsonError(r.code, r.message, r.httpStatus);
}

async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return undefined;
  }
}

const bad = (): Response => jsonError('VALIDATION_ERROR', 'তথ্য সঠিক নয়', 422);
const speciesEnum = z.enum(BOOKING_SPECIES);

// ── Customer ────────────────────────────────────────────────────────────

const bookingSchema = z
  .object({
    offeringId: z.string().min(1).max(64),
    animalId: z.string().min(1).max(64).optional(),
    species: speciesEnum,
    problemOrSymptom: z.string().min(2).max(4000),
    timing: z.enum(['INSTANT', 'SCHEDULED']).optional(),
    scheduledStart: z.string().datetime().optional().nullable(),
    areaId: z.string().max(64).optional().nullable(),
    villageId: z.string().max(64).optional().nullable(),
    locationText: z.string().max(2000).optional().nullable(),
    serviceLat: z.number().min(-90).max(90).optional().nullable(),
    serviceLng: z.number().min(-180).max(180).optional().nullable(),
    payWith: z.enum(['WALLET', 'GATEWAY']).optional(),
    payChoice: z.enum(['ONLINE', 'CASH']).optional(),
    parentRequestId: z.string().max(64).optional().nullable(),
    metadata: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();

/** GET /api/mobile/bookings/slots?offeringId=&areaId= — areaId limits a home-visit plan to days the doctor is there. */
export async function handleSlots(request: Request): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const q = new URL(request.url).searchParams;
  const id = q.get('offeringId');
  if (!id) return bad();
  return respond(await listSlots(id, new Date(), { areaId: q.get('areaId'), villageId: q.get('villageId') }));
}

/** GET /api/mobile/bookings/quote?offeringId=&species=&choice=&timing= */
export async function handleQuote(request: Request): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const q = new URL(request.url).searchParams;
  const offeringId = q.get('offeringId');
  const species = q.get('species');
  if (!offeringId || !species) return bad();
  return respond(await quote(offeringId, species, q.get('choice') === 'CASH' ? 'CASH' : 'ONLINE',
    q.get('timing') === 'INSTANT' ? 'INSTANT' : 'SCHEDULED'));
}

export async function handleListBookings(request: Request): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  return jsonOk({ bookings: await listCustomerBookings(auth.ctx) });
}

export async function handleCreateBooking(request: Request): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const body = await readJson(request);
  const parsed = bookingSchema.safeParse(body);
  if (!parsed.success) return bad();
  const blocked = await guardRequestBody(auth.ctx.userId, 'USER_CHAT', {
    problemOrSymptom: parsed.data.problemOrSymptom,
    locationText: parsed.data.locationText ?? '',
  }).catch(() => null);
  if (blocked) return blocked;
  const r = await placeBooking(auth.ctx, parsed.data);
  return respond(r, 201);
}

export async function handleGetBooking(request: Request, ctx: IdCtx): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  return respond(await getCustomerBooking(auth.ctx, (await ctx.params).id));
}

export async function handleCancelBooking(request: Request, ctx: IdCtx): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  return respond(await cancelByCustomer(auth.ctx, (await ctx.params).id));
}

export async function handlePayBooking(request: Request, ctx: IdCtx): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const parsed = z.object({ payWith: z.enum(['WALLET', 'GATEWAY']) }).strict().safeParse(await readJson(request));
  if (!parsed.success) return bad();
  return respond(await payForBooking(auth.ctx, (await ctx.params).id, parsed.data.payWith));
}

export async function handleWaive(request: Request, ctx: IdCtx): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  return respond(await customerWaive(auth.ctx.userId, auth.ctx.customerProfileId, (await ctx.params).id));
}

export async function handleReportNotDone(request: Request, ctx: IdCtx): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const parsed = z.object({ note: z.string().max(1000).optional() }).strict().safeParse((await readJson(request)) ?? {});
  if (!parsed.success) return bad();
  return respond(await customerReportNotDone(auth.ctx.customerProfileId, (await ctx.params).id, parsed.data.note ?? ''));
}

export async function handleBookingLocation(request: Request, ctx: IdCtx): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  return respond(await liveLocationForCustomer(auth.ctx.customerProfileId, (await ctx.params).id));
}

/** GET /api/mobile/emergency/providers?kind=CALL|HOME&species=&areaId=&villageId=&lat=&lng= */
export async function handleEmergencyProviders(request: Request): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const q = new URL(request.url).searchParams;
  const kind = q.get('kind') === 'CALL' ? 'CALL' : 'HOME';
  const num = (k: string): number | null => {
    const v = q.get(k);
    if (v === null || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  };
  return respond(
    await listEmergencyProviders({
      kind, species: q.get('species') ?? '', areaId: q.get('areaId'), villageId: q.get('villageId'), lat: num('lat'), lng: num('lng'),
    }),
  );
}

export async function handleWallet(request: Request): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  return jsonOk(await getWallet(auth.ctx.userId));
}

/** Public bits of the policy the apps need (never the fee percentages). */
export async function handlePublicPolicy(request: Request): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const p = await getPolicy();
  return jsonOk({
    confirmMinutes: p.confirmMinutes,
    emergencyRadiiKm: p.emergencyRadiiKm,
    locationIntervalSec: p.locationIntervalSec,
    bookingHorizonDays: p.bookingHorizonDays,
    species: BOOKING_SPECIES,
  });
}

// ── Partner ─────────────────────────────────────────────────────────────

export async function handlePartnerBookings(request: Request): Promise<Response> {
  const auth = await requirePartnerUser(request);
  if (!auth.ok) return auth.response;
  const s = new URL(request.url).searchParams.get('scope');
  const scope = s === 'upcoming' || s === 'history' ? s : 'incoming';
  return jsonOk({ bookings: await listProviderBookings(auth.userId, scope) });
}

type Action = (userId: string, id: string) => Promise<FlowResult<unknown>>;
const simple = (fn: Action) => async (request: Request, ctx: IdCtx): Promise<Response> => {
  const auth = await requirePartnerUser(request);
  if (!auth.ok) return auth.response;
  return respond(await fn(auth.userId, (await ctx.params).id));
};
export const handlePartnerConfirm = simple((u, id) => confirmBooking(u, id));
export const handlePartnerReject = simple(rejectBooking);
export const handlePartnerStart = simple(startBooking);
export const handlePartnerFinish = simple((u, id) => providerFinish(u, id));
export const handlePartnerRecommendHome = simple(recommendHomeVisit);

export async function handlePartnerVerifyOtp(request: Request, ctx: IdCtx): Promise<Response> {
  const auth = await requirePartnerUser(request);
  if (!auth.ok) return auth.response;
  const parsed = z.object({ otp: z.string().regex(/^\d{6}$/) }).strict().safeParse(await readJson(request));
  if (!parsed.success) return bad();
  return respond(await providerVerifyOtp(auth.userId, (await ctx.params).id, parsed.data.otp));
}

export async function handlePartnerRequestReview(request: Request, ctx: IdCtx): Promise<Response> {
  const auth = await requirePartnerUser(request);
  if (!auth.ok) return auth.response;
  const parsed = z.object({ note: z.string().max(1000).optional() }).strict().safeParse((await readJson(request)) ?? {});
  if (!parsed.success) return bad();
  return respond(await providerRequestReview(auth.userId, (await ctx.params).id, parsed.data.note ?? ''));
}

export async function handlePartnerRevealPhone(request: Request, ctx: IdCtx): Promise<Response> {
  const auth = await requirePartnerUser(request);
  if (!auth.ok) return auth.response;
  const parsed = z.object({ confirm: z.boolean() }).strict().safeParse(await readJson(request));
  if (!parsed.success) return bad();
  return respond(await revealCustomerPhone(auth.userId, (await ctx.params).id, parsed.data.confirm));
}

const proofSchema = z
  .object({
    kind: z.enum(['HOME_PHOTO', 'ANIMAL_PHOTO', 'OTHER']),
    mediaUrl: z.string().min(5).max(1000),
    lat: z.number().min(-90).max(90).optional().nullable(),
    lng: z.number().min(-180).max(180).optional().nullable(),
    takenAt: z.string().datetime(),
  })
  .strict();

export async function handlePartnerProof(request: Request, ctx: IdCtx): Promise<Response> {
  const auth = await requirePartnerUser(request);
  if (!auth.ok) return auth.response;
  const parsed = proofSchema.safeParse(await readJson(request));
  if (!parsed.success) return bad();
  return respond(await submitProof(auth.userId, (await ctx.params).id, parsed.data), 201);
}

export async function handlePartnerVoucher(request: Request, ctx: IdCtx): Promise<Response> {
  const auth = await requirePartnerUser(request);
  if (!auth.ok) return auth.response;
  return respond(await voucherForRequest(auth.userId, (await ctx.params).id));
}

export async function handlePartnerPresenceGet(request: Request): Promise<Response> {
  const auth = await requirePartnerUser(request);
  if (!auth.ok) return auth.response;
  return respond(await getPresence(auth.userId));
}

export async function handlePartnerToggle(request: Request): Promise<Response> {
  const auth = await requirePartnerUser(request);
  if (!auth.ok) return auth.response;
  const parsed = z.object({ online: z.boolean(), offlineMinutes: z.number().int().min(0).max(1440).optional().nullable() }).strict().safeParse(await readJson(request));
  if (!parsed.success) return bad();
  return respond(await setToggle(auth.userId, parsed.data.online, parsed.data.offlineMinutes));
}

export async function handlePartnerEmergency(request: Request): Promise<Response> {
  const auth = await requirePartnerUser(request);
  if (!auth.ok) return auth.response;
  const parsed = z.object({ enabled: z.boolean() }).strict().safeParse(await readJson(request));
  if (!parsed.success) return bad();
  return respond(await setEmergencyEnabled(auth.userId, parsed.data.enabled));
}

export async function handlePartnerHeartbeat(request: Request): Promise<Response> {
  const auth = await requirePartnerUser(request);
  if (!auth.ok) return auth.response;
  return respond(await heartbeat(auth.userId));
}

export async function handlePartnerLocation(request: Request): Promise<Response> {
  const auth = await requirePartnerUser(request);
  if (!auth.ok) return auth.response;
  const parsed = z
    .object({
      lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180),
      accuracyM: z.number().min(0).max(100000).optional().nullable(), serviceRequestId: z.string().max(64).optional().nullable(),
    })
    .strict()
    .safeParse(await readJson(request));
  if (!parsed.success) return bad();
  return respond(await postLocation(auth.userId, parsed.data));
}

// ── Admin ───────────────────────────────────────────────────────────────

async function admin(request: Request): Promise<{ id: string } | Response> {
  const a = await requireAdminApiActor(request);
  return a.ok ? { id: a.actor.id } : a.response;
}

export async function handleAdminPolicyGet(request: Request): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  return jsonOk({ policy: await getPolicy(), smsTemplates: await getSmsTemplates() });
}

export async function handleAdminPolicyPut(request: Request): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  const body = (await readJson(request)) as { policy?: unknown; smsTemplates?: unknown } | undefined;
  if (!body || typeof body !== 'object') return bad();
  if (body.policy !== undefined) {
    const r = await savePolicy(body.policy);
    if (!r.ok) return respond(r);
  }
  if (body.smsTemplates !== undefined) {
    const r = await saveSmsTemplates(body.smsTemplates);
    if (!r.ok) return respond(r);
  }
  return jsonOk({ policy: await getPolicy(), smsTemplates: await getSmsTemplates() });
}

export async function handleAdminReviews(request: Request): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  const status = new URL(request.url).searchParams.get('status') === 'RESOLVED' ? 'RESOLVED' : 'OPEN';
  return jsonOk({ items: await adminListReviews(status) });
}

export async function handleAdminReviewGet(request: Request, ctx: IdCtx): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  return respond(await adminOverview((await ctx.params).id));
}

export async function handleAdminReviewDecide(request: Request, ctx: IdCtx): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  const parsed = z
    .object({ decision: z.enum(['RELEASE_TO_PROVIDER', 'REFUND_TO_CUSTOMER']), note: z.string().min(3).max(1000) })
    .strict()
    .safeParse(await readJson(request));
  if (!parsed.success) return bad();
  return respond(await adminDecide((await ctx.params).id, a.id, parsed.data.decision, parsed.data.note));
}

/** Manual wallet credit (top-up while no gateway exists, goodwill adjustments). Ledger-backed and idempotent. */
export async function handleAdminWalletCredit(request: Request): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  const parsed = z
    .object({ phone: z.string().min(6).max(20), amountBdt: z.number().positive().max(100000), note: z.string().min(3).max(300), requestKey: z.string().min(8).max(64) })
    .strict()
    .safeParse(await readJson(request));
  if (!parsed.success) return bad();
  const user = await getPrisma().user.findUnique({ where: { phone: parsed.data.phone }, select: { id: true } });
  if (!user) return jsonError('NOT_FOUND', 'এই নম্বরে ব্যবহারকারী নেই', 404);
  return respond(
    await creditWallet({
      userId: user.id, amountBdt: parsed.data.amountBdt, reason: 'ADMIN_ADJUST',
      idempotencyKey: `admin:${parsed.data.requestKey}`, note: `${parsed.data.note} (অ্যাডমিন ${a.id})`,
    }),
  );
}
