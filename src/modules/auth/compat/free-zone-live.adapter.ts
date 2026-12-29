/** HTTP handlers for Free Zone live (direct free treatment). Customer, partner (doctor) and admin. */
import { z } from 'zod';

import { requireAdminPanelApiAccess } from '../../../legacy/web/lib/admin-auth/api-guard.js';
import { jsonError, jsonOk } from '../../../legacy/web/lib/api-response.js';
import { requireMobileCustomer } from '../../../legacy/web/lib/mobile-auth/guard.js';
import {
  adminDoctorAccessList,
  adminEndSession,
  adminGrantCredit,
  adminLiveOverview,
  adminRecomputeAllRatings,
  adminSetDoctorAccess,
  completeEntry,
  connectNext,
  customerState,
  doctorDashboard,
  getLivePolicy,
  joinQueue,
  leaveQueue,
  listLiveDoctors,
  liveDoctorDetail,
  markNoShow,
  parkEntry,
  rateEntry,
  saveLivePolicy,
  startSession,
  stopSession,
  updateIntake,
  type LiveResult,
} from '../../free-zone/live/live.service.js';
import { requirePartnerUser } from '../../partner-auth/partner-guard.js';

type Ctx = { params: Promise<{ id: string }> };

function respond<T>(r: LiveResult<T>): Response {
  return r.ok ? jsonOk(r.data) : jsonError(r.code, r.message, r.httpStatus);
}
async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return undefined;
  }
}
const bad = () => jsonError('VALIDATION_ERROR', 'তথ্য সঠিক নয়', 422);
const id = z.string().min(1).max(64);

// ---------- customer ----------

/** GET /api/mobile/free-zone-live/doctors */
export async function handleLiveDoctors(request: Request): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  return jsonOk(await listLiveDoctors());
}

/** GET /api/mobile/free-zone-live/doctors/:id (id = session id) */
export async function handleLiveDoctor(request: Request, ctx: Ctx): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  return respond(await liveDoctorDetail((await ctx.params).id, auth.ctx.userId));
}

/** GET /api/mobile/free-zone-live/me */
export async function handleCustomerState(request: Request): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  return jsonOk(await customerState(auth.ctx.userId));
}

const intakeFields = {
  text: z.string().max(1500).optional(),
  photoIds: z.array(id).max(4).optional(),
  animalId: id.nullable().optional(),
};
const joinSchema = z.object({ sessionId: id, ...intakeFields }).strict();
const intakeSchema = z.object(intakeFields).strict();

/** POST /api/mobile/free-zone-live/queue */
export async function handleJoin(request: Request): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const p = joinSchema.safeParse(await readJson(request));
  if (!p.success) return bad();
  const { sessionId, ...intake } = p.data;
  return respond(await joinQueue(auth.ctx.customerProfileId, auth.ctx.userId, sessionId, intake));
}

/** PATCH /api/mobile/free-zone-live/queue/:id */
export async function handleUpdateIntake(request: Request, ctx: Ctx): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const p = intakeSchema.safeParse(await readJson(request));
  if (!p.success) return bad();
  return respond(await updateIntake(auth.ctx.customerProfileId, auth.ctx.userId, (await ctx.params).id, p.data));
}

/** DELETE /api/mobile/free-zone-live/queue/:id */
export async function handleLeave(request: Request, ctx: Ctx): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  return respond(await leaveQueue(auth.ctx.userId, (await ctx.params).id));
}

const rateSchema = z.object({ rating: z.number().int().min(1).max(5), comment: z.string().max(1000).optional() }).strict();

/** POST /api/mobile/free-zone-live/queue/:id/rate */
export async function handleRate(request: Request, ctx: Ctx): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const p = rateSchema.safeParse(await readJson(request));
  if (!p.success) return bad();
  return respond(await rateEntry(auth.ctx.customerProfileId, auth.ctx.userId, (await ctx.params).id, p.data.rating, p.data.comment));
}

// ---------- partner (doctor) ----------

/** GET /api/mobile/partner/free-zone-live/dashboard */
export async function handleDashboard(request: Request): Promise<Response> {
  const auth = await requirePartnerUser(request);
  if (!auth.ok) return auth.response;
  return jsonOk(await doctorDashboard(auth.userId));
}

const startSchema = z.object({ minutes: z.number().int().min(10).max(480) }).strict();

/** POST /api/mobile/partner/free-zone-live/session — opens the window. */
export async function handleStart(request: Request): Promise<Response> {
  const auth = await requirePartnerUser(request);
  if (!auth.ok) return auth.response;
  const p = startSchema.safeParse(await readJson(request));
  if (!p.success) return bad();
  return respond(await startSession(auth.userId, p.data.minutes));
}

/** DELETE /api/mobile/partner/free-zone-live/session — closes the window early. */
export async function handleStop(request: Request): Promise<Response> {
  const auth = await requirePartnerUser(request);
  if (!auth.ok) return auth.response;
  return respond(await stopSession(auth.userId));
}

const connectSchema = z.object({ entryId: id.optional() }).strict();

/** POST /api/mobile/partner/free-zone-live/connect — takes the next customer. */
export async function handleConnect(request: Request): Promise<Response> {
  const auth = await requirePartnerUser(request);
  if (!auth.ok) return auth.response;
  const p = connectSchema.safeParse((await readJson(request)) ?? {});
  if (!p.success) return bad();
  return respond(await connectNext(auth.userId, p.data.entryId));
}

/** POST /api/mobile/partner/free-zone-live/entries/:id/park */
export async function handlePark(request: Request, ctx: Ctx): Promise<Response> {
  const auth = await requirePartnerUser(request);
  if (!auth.ok) return auth.response;
  return respond(await parkEntry(auth.userId, (await ctx.params).id));
}

const completeSchema = z.object({ notes: z.string().max(2000).optional() }).strict();

/** POST /api/mobile/partner/free-zone-live/entries/:id/complete */
export async function handleComplete(request: Request, ctx: Ctx): Promise<Response> {
  const auth = await requirePartnerUser(request);
  if (!auth.ok) return auth.response;
  const p = completeSchema.safeParse((await readJson(request)) ?? {});
  if (!p.success) return bad();
  return respond(await completeEntry(auth.userId, (await ctx.params).id, p.data.notes));
}

/** POST /api/mobile/partner/free-zone-live/entries/:id/no-show */
export async function handleNoShow(request: Request, ctx: Ctx): Promise<Response> {
  const auth = await requirePartnerUser(request);
  if (!auth.ok) return auth.response;
  return respond(await markNoShow(auth.userId, (await ctx.params).id));
}

// ---------- admin ----------

/** GET /api/admin/free-zone-live/overview */
export async function handleAdminOverview(request: Request): Promise<Response> {
  const e = await requireAdminPanelApiAccess(request);
  if (e) return e;
  return jsonOk(await adminLiveOverview());
}

/** GET /api/admin/free-zone-live/policy */
export async function handleAdminGetPolicy(request: Request): Promise<Response> {
  const e = await requireAdminPanelApiAccess(request);
  if (e) return e;
  return jsonOk(await getLivePolicy());
}

/** PUT /api/admin/free-zone-live/policy */
export async function handleAdminPutPolicy(request: Request): Promise<Response> {
  const e = await requireAdminPanelApiAccess(request);
  if (e) return e;
  const body = await readJson(request);
  if (!body || typeof body !== 'object' || Array.isArray(body)) return bad();
  return jsonOk(await saveLivePolicy(body));
}

/** GET /api/admin/free-zone-live/doctors?q= */
export async function handleAdminDoctors(request: Request): Promise<Response> {
  const e = await requireAdminPanelApiAccess(request);
  if (e) return e;
  const q = new URL(request.url).searchParams.get('q') ?? undefined;
  return jsonOk(await adminDoctorAccessList(q));
}

const accessSchema = z.object({ allowed: z.boolean(), note: z.string().max(300).optional() }).strict();

/** PUT /api/admin/free-zone-live/doctors/:id (id = doctor user id) */
export async function handleAdminSetAccess(request: Request, ctx: Ctx): Promise<Response> {
  const e = await requireAdminPanelApiAccess(request);
  if (e) return e;
  const p = accessSchema.safeParse(await readJson(request));
  if (!p.success) return bad();
  return respond(await adminSetDoctorAccess((await ctx.params).id, p.data.allowed, p.data.note, null));
}

const grantSchema = z.object({ phone: z.string().min(6).max(20), amount: z.number().int().min(1).max(10), note: z.string().max(300).optional() }).strict();

/** POST /api/admin/free-zone-live/credits */
export async function handleAdminGrant(request: Request): Promise<Response> {
  const e = await requireAdminPanelApiAccess(request);
  if (e) return e;
  const p = grantSchema.safeParse(await readJson(request));
  if (!p.success) return bad();
  return respond(await adminGrantCredit(p.data.phone, p.data.amount, p.data.note, null));
}

/** POST /api/admin/free-zone-live/sessions/:id/end */
export async function handleAdminEndSession(request: Request, ctx: Ctx): Promise<Response> {
  const e = await requireAdminPanelApiAccess(request);
  if (e) return e;
  return respond(await adminEndSession((await ctx.params).id));
}

/** POST /api/admin/free-zone-live/recompute-ratings */
export async function handleAdminRecompute(request: Request): Promise<Response> {
  const e = await requireAdminPanelApiAccess(request);
  if (e) return e;
  return jsonOk(await adminRecomputeAllRatings());
}
