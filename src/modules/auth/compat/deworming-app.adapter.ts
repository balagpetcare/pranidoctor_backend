/**
 * HTTP adapter for the deworming engine — user-app side.
 *   Owner   : setup (history answer), authorized plan, history list/create/delete.
 *   Partner : generate/review/authorize plans, record + verify history (a partner must hold a booking
 *             with the customer; plan review/authorize is vet-only).
 */
import { z } from 'zod';

import { UserRole } from '../../../generated/prisma/index.js';
import { jsonError, jsonOk } from '../../../legacy/web/lib/api-response.js';
import { requireMobileCustomer } from '../../../legacy/web/lib/mobile-auth/guard.js';
import { getPrisma } from '../../../shared/database/prisma.js';
import * as history from '../../deworming/history.service.js';
import * as picker from '../../deworming/history-picker.service.js';
import * as ownerProducts from '../../deworming/owner-products.service.js';
import * as plans from '../../deworming/plan.service.js';
import * as products from '../../deworming/product.service.js';
import { requirePartnerUser } from '../../partner-auth/partner-guard.js';
import type { FlowResult } from '../../service-flow/result.js';
import type { SubjectKind } from '../../vaccination/subject.adapter.js';

type Ctx = { params: Promise<Record<string, string>> };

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
const KINDS: Record<string, SubjectKind> = { animals: 'ANIMAL', flocks: 'FLOCK' };
const kindOf = (s: string | undefined): SubjectKind | null => (s ? (KINDS[s] ?? null) : null);
const dateKey = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const setupSchema = z.object({ historyDeclaration: z.enum(['NONE_GIVEN', 'SOME_GIVEN', 'UNKNOWN']) }).strict();
const eventSchema = z
  .object({
    targetCode: z.string().min(1).max(48),
    administeredOnKey: dateKey,
    weightKg: z.number().positive().max(2000).optional().nullable(),
    doseText: z.string().max(200).optional().nullable(),
    productId: z.string().max(64).optional().nullable(),
    batchNo: z.string().max(80).optional().nullable(),
    administeredByName: z.string().max(120).optional().nullable(),
    coveredCount: z.number().int().optional().nullable(),
    notes: z.string().max(1000).optional().nullable(),
    datePrecision: z.enum(['EXACT', 'APPROX']).optional(),
    ownerTypedName: z.string().max(80).optional().nullable(),
    reportedTimesLastYear: z.number().int().min(1).max(99).optional().nullable(),
  })
  .strict();
const entrySchema = z
  .object({
    targetCode: z.string().max(48).optional().nullable(),
    when: z.enum(['LAST_MONTH', 'M1_3', 'M3_6', 'M6_12', 'OVER_12']).optional().nullable(),
    dateKey: dateKey.optional().nullable(),
    typedName: z.string().max(80).optional().nullable(),
    timesLastYear: z.number().int().min(1).max(99).optional().nullable(),
  })
  .strict();
const toEventInput = (d: z.infer<typeof eventSchema>): history.RecordDewormEventInput => ({
  targetCode: d.targetCode,
  administeredOnKey: d.administeredOnKey,
  weightKg: d.weightKg ?? null,
  doseText: d.doseText ?? null,
  productId: d.productId ?? null,
  batchNo: d.batchNo ?? null,
  administeredByName: d.administeredByName ?? null,
  coveredCount: d.coveredCount ?? null,
  notes: d.notes ?? null,
  ...(d.datePrecision ? { datePrecision: d.datePrecision } : {}),
  ownerTypedName: d.ownerTypedName ?? null,
  reportedTimesLastYear: d.reportedTimesLastYear ?? null,
});

// ── Owner ────────────────────────────────────────────────────────────────────

export async function handleSetupGet(request: Request, ctx: Ctx): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const { kind, id } = await ctx.params;
  const k = kindOf(kind);
  if (!k || !id) return bad();
  return respond(await history.getSetup(auth.ctx.customerProfileId, k, id));
}

export async function handleSetupPut(request: Request, ctx: Ctx): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const { kind, id } = await ctx.params;
  const k = kindOf(kind);
  const p = setupSchema.safeParse(await readJson(request));
  if (!k || !id || !p.success) return bad();
  return respond(await history.updateSetup(auth.ctx.customerProfileId, k, id, p.data, auth.ctx.userId));
}

export async function handleOwnerPlan(request: Request, ctx: Ctx): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const { kind, id } = await ctx.params;
  const k = kindOf(kind);
  if (!k || !id) return bad();
  return respond(await plans.getOwnerPlan(auth.ctx.customerProfileId, k, id));
}

/** Owner: brands to buy for one planned dose, in the engine's order. GET ?itemId=…&excludeProductIds=a,b (brands not in the local shop). */
export async function handleOwnerProducts(request: Request, ctx: Ctx): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const { kind, id } = await ctx.params;
  const k = kindOf(kind);
  const q = new URL(request.url).searchParams;
  const itemId = q.get('itemId');
  if (!k || !id || !itemId) return bad();
  const exclude = (q.get('excludeProductIds') ?? '').split(',').map((x) => x.trim()).filter(Boolean).slice(0, 50);
  const w = Number(q.get('weightKg'));
  return respond(await ownerProducts.ownerBrandsForItem(auth.ctx.customerProfileId, k, id, itemId, exclude, Number.isFinite(w) && w > 0 && w <= 2000 ? w : null));
}

export async function handleOwnerEvents(request: Request, ctx: Ctx): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const { kind, id } = await ctx.params;
  const k = kindOf(kind);
  if (!k || !id) return bad();
  return jsonOk({ events: await history.listEvents(auth.ctx.customerProfileId, k, id) });
}

export async function handleOwnerEventCreate(request: Request, ctx: Ctx): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const { kind, id } = await ctx.params;
  const k = kindOf(kind);
  const p = eventSchema.safeParse(await readJson(request));
  if (!k || !id || !p.success) return bad();
  return respond(await plans.recordEventAndSync(auth.ctx.customerProfileId, k, id, toEventInput(p.data), { userId: auth.ctx.userId, role: 'OWNER' }), 201);
}

export async function handleHistoryGet(request: Request, ctx: Ctx): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const { kind, id } = await ctx.params;
  const k = kindOf(kind);
  if (!k || !id) return bad();
  return respond(await picker.getDewormHistory(auth.ctx.customerProfileId, k, id));
}

export async function handleHistoryPost(request: Request, ctx: Ctx): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const { kind, id } = await ctx.params;
  const k = kindOf(kind);
  const p = entrySchema.safeParse(await readJson(request));
  if (!k || !id || !p.success) return bad();
  return respond(await picker.recordDewormEntry(auth.ctx.customerProfileId, k, id, { targetCode: p.data.targetCode ?? null, when: p.data.when ?? null, dateKey: p.data.dateKey ?? null, typedName: p.data.typedName ?? null, timesLastYear: p.data.timesLastYear ?? null }, { userId: auth.ctx.userId, role: 'OWNER' }), 201);
}

export async function handleOwnerEventDelete(request: Request, ctx: Ctx): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const eventId = (await ctx.params).id ?? '';
  const r = await history.deleteEvent(auth.ctx.customerProfileId, eventId);
  if (r.ok) await plans.afterEventRemoved(eventId);
  return respond(r);
}

// ── Partner ──────────────────────────────────────────────────────────────────

type Partner = { userId: string; role: 'VET' | 'TECHNICIAN' };

async function partner(request: Request): Promise<Partner | Response> {
  const a = await requirePartnerUser(request);
  if (!a.ok) return a.response;
  const user = await getPrisma().user.findUnique({ where: { id: a.userId }, select: { role: true } });
  if (!user || user.role === UserRole.CUSTOMER) return jsonError('FORBIDDEN', 'এই কাজ শুধু সেবা প্রদানকারীর জন্য', 403);
  return { userId: a.userId, role: user.role === UserRole.DOCTOR ? 'VET' : 'TECHNICIAN' };
}

async function hasRelationship(userId: string, customerId: string): Promise<boolean> {
  const n = await getPrisma().serviceRequest.count({
    where: { customerId, status: { notIn: ['CANCELLED'] }, OR: [{ assignedDoctor: { userId } }, { assignedTechnician: { userId } }] },
  });
  return n > 0;
}

async function partnerFor(request: Request, customerId: string | undefined, vetOnly = false): Promise<Partner | Response> {
  const p = await partner(request);
  if (p instanceof Response) return p;
  if (vetOnly && p.role !== 'VET') return jsonError('FORBIDDEN', 'এটি শুধু ভেটেরিনারিয়ান করতে পারবেন', 403);
  if (!customerId || !(await hasRelationship(p.userId, customerId))) return jsonError('FORBIDDEN', 'এই গ্রাহকের সাথে আপনার কোনো বুকিং নেই', 403);
  return p;
}

export async function handlePartnerGenerate(request: Request, ctx: Ctx): Promise<Response> {
  const { customerId, kind, id } = await ctx.params;
  const k = kindOf(kind);
  if (!k || !id) return bad();
  const p = await partnerFor(request, customerId, true);
  if (p instanceof Response) return p;
  return respond(await plans.generatePlan(customerId as string, k, id, p.userId), 201);
}

export async function handlePartnerLatestPlan(request: Request, ctx: Ctx): Promise<Response> {
  const { customerId, kind, id } = await ctx.params;
  const k = kindOf(kind);
  if (!k || !id) return bad();
  const p = await partnerFor(request, customerId);
  if (p instanceof Response) return p;
  return jsonOk({ plan: await plans.latestPlanForVet(k, id), events: await history.listEvents(customerId as string, k, id) });
}

export async function handlePartnerEventCreate(request: Request, ctx: Ctx): Promise<Response> {
  const { customerId, kind, id } = await ctx.params;
  const k = kindOf(kind);
  const body = eventSchema.safeParse(await readJson(request));
  if (!k || !id || !body.success) return bad();
  const p = await partnerFor(request, customerId);
  if (p instanceof Response) return p;
  return respond(await plans.recordEventAndSync(customerId as string, k, id, toEventInput(body.data), { userId: p.userId, role: p.role }), 201);
}

async function planAccess(request: Request, planId: string, vetOnly: boolean): Promise<Partner | Response> {
  const plan = await getPrisma().dewormPlan.findUnique({ where: { id: planId }, select: { customerId: true } });
  if (!plan) return jsonError('PLAN_NOT_FOUND', 'প্ল্যান পাওয়া যায়নি।', 404);
  return partnerFor(request, plan.customerId, vetOnly);
}

export async function handlePartnerPlanGet(request: Request, ctx: Ctx): Promise<Response> {
  const planId = (await ctx.params).id ?? '';
  const p = await planAccess(request, planId, false);
  if (p instanceof Response) return p;
  return respond(await plans.getPlanForVet(planId));
}

const reviewSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('SET_DATE'), plannedOnKey: dateKey, windowEndKey: dateKey.optional().nullable(), treatmentNo: z.number().int().min(1).optional().nullable(), reason: z.string().min(3).max(500) }).strict(),
  z.object({ type: z.literal('REMOVE'), reason: z.string().min(3).max(500) }).strict(),
  z.object({ type: z.literal('SET_PRODUCT'), productId: z.string().max(64).nullable() }).strict(),
  z.object({ type: z.literal('NOTE'), vetNoteBn: z.string().max(1000).nullable() }).strict(),
]);

export async function handlePartnerReviewItem(request: Request, ctx: Ctx): Promise<Response> {
  const { id, itemId } = await ctx.params;
  const body = reviewSchema.safeParse(await readJson(request));
  if (!body.success || !id || !itemId) return bad();
  const p = await planAccess(request, id, true);
  if (p instanceof Response) return p;
  const d = body.data;
  const action: plans.DewormReviewAction =
    d.type === 'SET_DATE'
      ? { type: 'SET_DATE', plannedOnKey: d.plannedOnKey, windowEndKey: d.windowEndKey ?? null, ...(d.treatmentNo !== undefined ? { treatmentNo: d.treatmentNo } : {}), reason: d.reason }
      : d;
  return respond(await plans.reviewItem(id, itemId, action));
}

export async function handlePartnerAuthorize(request: Request, ctx: Ctx): Promise<Response> {
  const planId = (await ctx.params).id ?? '';
  const body = z.object({ vetNoteBn: z.string().max(1000).optional().nullable() }).strict().safeParse((await readJson(request)) ?? {});
  if (!body.success) return bad();
  const p = await planAccess(request, planId, true);
  if (p instanceof Response) return p;
  return respond(await plans.authorizePlan(planId, p.userId, body.data.vetNoteBn ?? null));
}

export async function handlePartnerVerifyRecord(request: Request, ctx: Ctx): Promise<Response> {
  const recordId = (await ctx.params).id ?? '';
  const body = z.object({ verdict: z.enum(['VERIFIED', 'REJECTED']) }).strict().safeParse(await readJson(request));
  if (!body.success) return bad();
  const ev = await getPrisma().dewormEvent.findFirst({ where: { id: recordId, deletedAt: null }, select: { customerId: true } });
  if (!ev) return jsonError('EVENT_NOT_FOUND', 'রেকর্ড পাওয়া যায়নি।', 404);
  const p = await partnerFor(request, ev.customerId, true);
  if (p instanceof Response) return p;
  const r = await history.verifyEvent(recordId, body.data.verdict, p.userId);
  if (r.ok && body.data.verdict === 'REJECTED') await plans.afterEventRemoved(recordId);
  return respond(r);
}

export async function handlePartnerSuggest(request: Request): Promise<Response> {
  const p = await partner(request);
  if (p instanceof Response) return p;
  const q = new URL(request.url).searchParams;
  const targetCode = q.get('targetCode');
  const groupCode = q.get('groupCode');
  if (!targetCode || !groupCode) return bad();
  // Unknown state => strict (only products whose label explicitly allows pregnant/lactating use are shown).
  const rs = q.get('reproductiveState');
  const ls = q.get('lactationState');
  const animal = {
    reproductiveState: (rs === 'PREGNANT' || rs === 'NOT_PREGNANT' || rs === 'NOT_APPLICABLE' ? rs : 'UNKNOWN') as 'PREGNANT' | 'NOT_PREGNANT' | 'NOT_APPLICABLE' | 'UNKNOWN',
    lactationState: (ls === 'LACTATING' || ls === 'NOT_LACTATING' || ls === 'NOT_APPLICABLE' ? ls : 'UNKNOWN') as 'LACTATING' | 'NOT_LACTATING' | 'NOT_APPLICABLE' | 'UNKNOWN',
  };
  // Brands the local shop does not have (vet taps "not available here"): the next brand in the priority list moves up.
  const exclude = (q.get('excludeProductIds') ?? '').split(',').map((x) => x.trim()).filter(Boolean).slice(0, 50);
  return jsonOk({ products: await products.suggestProducts(targetCode, groupCode, animal, new Date(), { excludeProductIds: exclude }) });
}

const intentSchema = z.enum(['SLAUGHTER', 'MILK', 'EGG']);

/** Withdrawal check for the owner's own animal/flock: GET ?intent=SLAUGHTER|MILK|EGG&on=YYYY-MM-DD (default today). */
export async function handleOwnerWithdrawal(request: Request, ctx: Ctx): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const { kind, id } = await ctx.params;
  const k = kindOf(kind);
  const q = new URL(request.url).searchParams;
  const intent = intentSchema.safeParse(q.get('intent'));
  const on = q.get('on') ?? new Date().toISOString().slice(0, 10);
  if (!k || !id || !intent.success || !dateKey.safeParse(on).success) return bad();
  const own = await plans.getOwnerPlan(auth.ctx.customerProfileId, k, id);
  if (!own.ok) return respond(own);
  return jsonOk(await products.withdrawalStatus(k, id, intent.data, on));
}
