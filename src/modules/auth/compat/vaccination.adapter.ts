/**
 * HTTP adapter for the vaccination engine.
 *   Owner (mobile)  : flocks, setup, history, authorized plan (sponsor-free).
 *   Partner (vet/AI): generate/review/authorize plans, record + verify history, product suggestions.
 *   Admin           : catalog, rules + review workflow + rule-pack import, products, sponsorship, co-admin.
 * Sponsorship data is only ever returned by the admin handlers.
 */
import { z } from 'zod';

import { UserRole } from '../../../generated/prisma/index.js';
import { requireAdminApiActor } from '../../../legacy/web/lib/admin-auth/api-guard.js';
import { jsonError, jsonOk } from '../../../legacy/web/lib/api-response.js';
import { requireMobileCustomer } from '../../../legacy/web/lib/mobile-auth/guard.js';
import { getPrisma } from '../../../shared/database/prisma.js';
import { requirePartnerUser } from '../../partner-auth/partner-guard.js';
import type { FlowResult } from '../../service-flow/result.js';
import * as catalog from '../../vaccination/catalog.service.js';
import * as coadmin from '../../vaccination/coadmin.service.js';
import * as flocks from '../../vaccination/flock.service.js';
import * as history from '../../vaccination/history.service.js';
import * as picker from '../../vaccination/history-picker.service.js';
import { listUpcomingForOwner } from '../../vaccination/upcoming.service.js';
import * as plans from '../../vaccination/plan.service.js';
import * as planAdmin from '../../vaccination/plan-admin.service.js';
import { getOwnerGuideline } from '../../vaccination/guideline.service.js';
import { adminWeeklySummary } from '../../vaccination/weekly-summary.service.js';
import * as products from '../../vaccination/product.service.js';
import * as rules from '../../vaccination/rule.service.js';
import type { RuleStatus } from '../../vaccination/rule.rules.js';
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

// ── Owner: flocks ────────────────────────────────────────────────────────────

const flockCreate = z
  .object({
    name: z.string().min(1).max(120),
    groupCode: z.string().min(1).max(48),
    quantity: z.number().int(),
    placementDate: dateKey,
    ageAtPlacementDays: z.number().int(),
    farmId: z.string().max(64).optional().nullable(),
    notes: z.string().max(2000).optional().nullable(),
  })
  .strict();
const flockPatch = flockCreate.partial().strict();

export async function handleGroups(request: Request): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const unit = new URL(request.url).searchParams.get('unit');
  return jsonOk({ groups: await catalog.listPublishedGroups(unit === 'ANIMAL' || unit === 'FLOCK' ? unit : undefined) });
}

export async function handleFlockList(request: Request): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const q = new URL(request.url).searchParams;
  const status = q.get('status');
  const farmId = q.get('farmId');
  return jsonOk({
    flocks: await flocks.listFlocks(auth.ctx.customerProfileId, {
      ...(status === 'ACTIVE' || status === 'CLOSED' ? { status } : {}),
      ...(farmId ? { farmId } : {}),
    }),
  });
}

export async function handleFlockCreate(request: Request): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const p = flockCreate.safeParse(await readJson(request));
  if (!p.success) return bad();
  return respond(await flocks.createFlock(auth.ctx.customerProfileId, p.data as flocks.CreateFlockInput), 201);
}

export async function handleFlockGet(request: Request, ctx: Ctx): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  return respond(await flocks.getFlock(auth.ctx.customerProfileId, (await ctx.params).id ?? ''));
}

export async function handleFlockPatch(request: Request, ctx: Ctx): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const p = flockPatch.safeParse(await readJson(request));
  if (!p.success) return bad();
  return respond(await flocks.updateFlock(auth.ctx.customerProfileId, (await ctx.params).id ?? '', p.data as flocks.UpdateFlockInput));
}

export async function handleFlockClose(request: Request, ctx: Ctx): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  return respond(await flocks.closeFlock(auth.ctx.customerProfileId, (await ctx.params).id ?? ''));
}

export async function handleFlockDelete(request: Request, ctx: Ctx): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  return respond(await flocks.deleteFlock(auth.ctx.customerProfileId, (await ctx.params).id ?? ''));
}

// ── Owner: per-subject setup / plan / history ────────────────────────────────

const setupSchema = z.object({ groupCode: z.string().min(1).max(48).optional(), historyDeclaration: z.enum(['NONE_GIVEN', 'SOME_GIVEN', 'UNKNOWN']).optional(), lactationState: z.enum(['LACTATING', 'NOT_LACTATING']).optional(), pregnancyState: z.enum(['PREGNANT', 'NOT_PREGNANT']).optional(), pregnancyMonth: z.number().int().min(1).max(10).optional() }).strict();

const eventSchema = z
  .object({
    diseaseCode: z.string().min(1).max(48),
    administeredOnKey: dateKey,
    doseNo: z.number().int().min(1).max(50).optional().nullable(),
    productId: z.string().max(64).optional().nullable(),
    batchNo: z.string().max(80).optional().nullable(),
    expiryOnKey: dateKey.optional().nullable(),
    administeredByName: z.string().max(120).optional().nullable(),
    coveredCount: z.number().int().optional().nullable(),
    evidenceUploadId: z.string().max(64).optional().nullable(),
    notes: z.string().max(1000).optional().nullable(),
    datePrecision: z.enum(['EXACT', 'APPROX']).optional(),
    ownerTypedName: z.string().max(80).optional().nullable(),
  })
  .strict();

const historyBatchSchema = z
  .object({
    entries: z
      .array(
        z
          .object({
            diseaseCode: z.string().min(1).max(48),
            answer: z.enum(['GIVEN', 'NOT_GIVEN', 'UNKNOWN']),
            when: z.enum(['LAST_MONTH', 'M1_3', 'M3_6', 'M6_12', 'OVER_12']).optional().nullable(),
            dateKey: dateKey.optional().nullable(),
            typedName: z.string().max(80).optional().nullable(),
          })
          .strict(),
      )
      .min(1)
      .max(60),
  })
  .strict();

function toEventInput(d: z.infer<typeof eventSchema>): history.RecordEventInput {
  return {
    diseaseCode: d.diseaseCode,
    administeredOnKey: d.administeredOnKey,
    doseNo: d.doseNo ?? null,
    productId: d.productId ?? null,
    batchNo: d.batchNo ?? null,
    expiryOnKey: d.expiryOnKey ?? null,
    administeredByName: d.administeredByName ?? null,
    coveredCount: d.coveredCount ?? null,
    evidenceUploadId: d.evidenceUploadId ?? null,
    notes: d.notes ?? null,
    ...(d.datePrecision ? { datePrecision: d.datePrecision } : {}),
    ownerTypedName: d.ownerTypedName ?? null,
  };
}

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
  return respond(await history.updateSetup(auth.ctx.customerProfileId, k, id, { ...(p.data.groupCode ? { groupCode: p.data.groupCode } : {}), ...(p.data.historyDeclaration ? { historyDeclaration: p.data.historyDeclaration } : {}), ...(p.data.lactationState ? { lactationState: p.data.lactationState } : {}), ...(p.data.pregnancyState ? { pregnancyState: p.data.pregnancyState } : {}), ...(p.data.pregnancyMonth !== undefined ? { pregnancyMonth: p.data.pregnancyMonth } : {}) }, auth.ctx.userId));
}

export async function handleOwnerUpcoming(request: Request): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  return jsonOk({ items: await listUpcomingForOwner(auth.ctx.customerProfileId) });
}

export async function handleOwnerPlan(request: Request, ctx: Ctx): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const { kind, id } = await ctx.params;
  const k = kindOf(kind);
  if (!k || !id) return bad();
  return respond(await plans.getOwnerPlan(auth.ctx.customerProfileId, k, id));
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

export async function handleOwnerEventDelete(request: Request, ctx: Ctx): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const eventId = (await ctx.params).id ?? '';
  const r = await history.deleteEvent(auth.ctx.customerProfileId, eventId);
  if (r.ok) await plans.afterEventRemoved(eventId);
  return respond(r);
}

export async function handleHistoryOptions(request: Request, ctx: Ctx): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const { kind, id } = await ctx.params;
  const k = kindOf(kind);
  if (!k || !id) return bad();
  return respond(await picker.getHistoryOptions(auth.ctx.customerProfileId, k, id));
}

export async function handleHistoryBatch(request: Request, ctx: Ctx): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const { kind, id } = await ctx.params;
  const k = kindOf(kind);
  const p = historyBatchSchema.safeParse(await readJson(request));
  if (!k || !id || !p.success) return bad();
  const entries = p.data.entries.map((e) => ({ diseaseCode: e.diseaseCode, answer: e.answer, when: e.when ?? null, dateKey: e.dateKey ?? null, typedName: e.typedName ?? null }));
  return respond(await picker.recordHistoryBatch(auth.ctx.customerProfileId, k, id, entries, { userId: auth.ctx.userId, role: 'OWNER' }), 201);
}

export async function handleOwnerLegacy(request: Request, ctx: Ctx): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const { kind, id } = await ctx.params;
  const k = kindOf(kind);
  if (!k || !id) return bad();
  return jsonOk({ records: await history.listLegacyRecords(auth.ctx.customerProfileId, k, id) });
}

// ── Partner (vet / AI technician / health worker) ────────────────────────────

type Partner = { userId: string; role: 'VET' | 'TECHNICIAN' };

async function partner(request: Request): Promise<Partner | Response> {
  const a = await requirePartnerUser(request);
  if (!a.ok) return a.response;
  const user = await getPrisma().user.findUnique({ where: { id: a.userId }, select: { role: true } });
  if (!user || user.role === UserRole.CUSTOMER) return jsonError('FORBIDDEN', 'এই কাজ শুধু সেবা প্রদানকারীর জন্য', 403);
  return { userId: a.userId, role: user.role === UserRole.DOCTOR ? 'VET' : 'TECHNICIAN' };
}

/** A partner may work on a customer's animals only if they hold a booking with that customer. */
async function hasRelationship(userId: string, customerId: string): Promise<boolean> {
  const n = await getPrisma().serviceRequest.count({
    where: {
      customerId,
      status: { notIn: ['CANCELLED'] },
      OR: [{ assignedDoctor: { userId } }, { assignedTechnician: { userId } }],
    },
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
  const plan = await getPrisma().vaccinationPlan.findUnique({ where: { id: planId }, select: { customerId: true } });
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
  z.object({ type: z.literal('SET_DATE'), plannedOnKey: dateKey, windowEndKey: dateKey.optional().nullable(), doseNo: z.number().int().min(1).optional().nullable(), reason: z.string().min(3).max(500) }).strict(),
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
  const action: plans.ReviewAction =
    d.type === 'SET_DATE'
      ? { type: 'SET_DATE', plannedOnKey: d.plannedOnKey, windowEndKey: d.windowEndKey ?? null, ...(d.doseNo !== undefined ? { doseNo: d.doseNo } : {}), reason: d.reason }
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
  const ev = await getPrisma().vaccinationEvent.findFirst({ where: { id: recordId, deletedAt: null }, select: { customerId: true } });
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
  const diseaseCode = q.get('diseaseCode');
  const groupCode = q.get('groupCode');
  if (!diseaseCode || !groupCode) return bad();
  const rs = q.get('reproductiveState');
  const ls = q.get('lactationState');
  return jsonOk({
    products: await products.suggestProducts({
      diseaseCode,
      groupCode,
      actorUserId: p.userId,
      ...(rs === 'PREGNANT' || rs === 'NOT_PREGNANT' || rs === 'NOT_APPLICABLE' ? { reproductiveState: rs } : {}),
      ...(ls === 'LACTATING' || ls === 'NOT_LACTATING' || ls === 'NOT_APPLICABLE' ? { lactationState: ls } : {}),
    }),
  });
}

// ── Admin ────────────────────────────────────────────────────────────────────

async function admin(request: Request): Promise<{ id: string } | Response> {
  const a = await requireAdminApiActor(request);
  return a.ok ? { id: a.actor.id } : a.response;
}

const status3 = z.enum(['DRAFT', 'PUBLISHED', 'ARCHIVED']);
const codeParam = (v: string | undefined) => (v && /^[A-Za-z0-9_]{1,96}$/.test(v) ? v : null);

/** Read-only pick list from the dedicated company registry (VetCompany); companies are managed there, not here. */
export async function handleAdminCompaniesGet(request: Request): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  const search = (new URL(request.url).searchParams.get('search') ?? '').trim().slice(0, 80);
  const rows = await getPrisma().vetCompany.findMany({
    where: {
      status: 'ACTIVE',
      ...(search ? { OR: [{ nameBn: { contains: search, mode: 'insensitive' } }, { nameEn: { contains: search, mode: 'insensitive' } }, { companyCode: { contains: search, mode: 'insensitive' } }] } : {}),
    },
    orderBy: [{ isVerified: 'desc' }, { sortOrder: 'asc' }, { nameEn: 'asc' }],
    take: 200,
    select: { id: true, companyCode: true, nameBn: true, nameEn: true, isVerified: true },
  });
  return jsonOk({ companies: rows });
}

export async function handleAdminCatalogGet(request: Request): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  return jsonOk(await catalog.adminListCatalog());
}

const groupCreate = z.object({ code: z.string().min(2).max(48), speciesCode: z.string().min(2).max(32), unit: z.enum(['ANIMAL', 'FLOCK']), nameBn: z.string().min(1).max(160), nameEn: z.string().min(1).max(160), descriptionBn: z.string().max(1000).optional().nullable(), farmTypeCode: z.string().max(48).optional().nullable(), sortOrder: z.number().int().optional() }).strict();
const groupPatch = z.object({ nameBn: z.string().min(1).max(160), nameEn: z.string().min(1).max(160), descriptionBn: z.string().max(1000).nullable(), farmTypeCode: z.string().max(48).nullable(), sortOrder: z.number().int() }).partial().strict();
const diseaseCreate = z.object({ code: z.string().min(2).max(48), nameBn: z.string().min(1).max(160), nameEn: z.string().min(1).max(160), aliases: z.array(z.string().max(80)).max(20).optional(), notesBn: z.string().max(1000).optional().nullable(), sortOrder: z.number().int().optional() }).strict();
const diseasePatch = diseaseCreate.omit({ code: true }).partial().strict();

export async function handleAdminGroupCreate(request: Request): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  const p = groupCreate.safeParse(await readJson(request));
  if (!p.success) return bad();
  return respond(await catalog.adminCreateGroup(p.data as catalog.GroupInput), 201);
}
export async function handleAdminGroupPatch(request: Request, ctx: Ctx): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  const code = codeParam((await ctx.params).code);
  const p = groupPatch.safeParse(await readJson(request));
  if (!code || !p.success) return bad();
  return respond(await catalog.adminUpdateGroup(code, p.data as Parameters<typeof catalog.adminUpdateGroup>[1]));
}
export async function handleAdminGroupStatus(request: Request, ctx: Ctx): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  const code = codeParam((await ctx.params).code);
  const p = z.object({ status: status3 }).strict().safeParse(await readJson(request));
  if (!code || !p.success) return bad();
  return respond(await catalog.adminSetGroupStatus(code, p.data.status));
}
export async function handleAdminGroupDelete(request: Request, ctx: Ctx): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  const code = codeParam((await ctx.params).code);
  return code ? respond(await catalog.adminDeleteGroup(code)) : bad();
}
export async function handleAdminDiseaseCreate(request: Request): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  const p = diseaseCreate.safeParse(await readJson(request));
  if (!p.success) return bad();
  return respond(await catalog.adminCreateDisease(p.data as catalog.DiseaseInput), 201);
}
export async function handleAdminDiseasePatch(request: Request, ctx: Ctx): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  const code = codeParam((await ctx.params).code);
  const p = diseasePatch.safeParse(await readJson(request));
  if (!code || !p.success) return bad();
  return respond(await catalog.adminUpdateDisease(code, p.data as Parameters<typeof catalog.adminUpdateDisease>[1]));
}
export async function handleAdminDiseaseStatus(request: Request, ctx: Ctx): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  const code = codeParam((await ctx.params).code);
  const p = z.object({ status: status3 }).strict().safeParse(await readJson(request));
  if (!code || !p.success) return bad();
  return respond(await catalog.adminSetDiseaseStatus(code, p.data.status));
}
export async function handleAdminDiseaseDelete(request: Request, ctx: Ctx): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  const code = codeParam((await ctx.params).code);
  return code ? respond(await catalog.adminDeleteDisease(code)) : bad();
}
const linkBody = z.object({ groupCode: z.string().min(1).max(48), diseaseCode: z.string().min(1).max(48), notesBn: z.string().max(1000).optional().nullable(), sortOrder: z.number().int().optional() }).strict();
export async function handleAdminLinkCreate(request: Request): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  const p = linkBody.safeParse(await readJson(request));
  if (!p.success) return bad();
  return respond(await catalog.adminLinkDisease(p.data.groupCode, p.data.diseaseCode, { notesBn: p.data.notesBn ?? null, ...(p.data.sortOrder !== undefined ? { sortOrder: p.data.sortOrder } : {}) }), 201);
}
export async function handleAdminLinkStatus(request: Request): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  const p = z.object({ groupCode: z.string().max(48), diseaseCode: z.string().max(48), status: status3 }).strict().safeParse(await readJson(request));
  if (!p.success) return bad();
  return respond(await catalog.adminSetLinkStatus(p.data.groupCode, p.data.diseaseCode, p.data.status));
}
export async function handleAdminLinkDelete(request: Request): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  const p = z.object({ groupCode: z.string().max(48), diseaseCode: z.string().max(48) }).strict().safeParse(await readJson(request));
  if (!p.success) return bad();
  return respond(await catalog.adminUnlinkDisease(p.data.groupCode, p.data.diseaseCode));
}

// rules
const doseSchema = z.object({ doseNo: z.number().int().min(1), offsetDays: z.number().int().nullable().optional(), graceDays: z.number().int().optional() }).strict();
const catchUpSchema = z.object({ minAgeDays: z.number().int(), maxAgeDays: z.number().int().nullable(), action: z.enum(['START_PRIMARY', 'BOOSTER_ONLY', 'SKIP', 'VET_REVIEW']), doseNo: z.number().int().nullable().optional(), noteBn: z.string().max(500).nullable().optional() }).strict();
const contentSchema = z
  .object({
    groupCodes: z.array(z.string().max(48)).max(20),
    sex: z.enum(['ALL', 'MALE', 'FEMALE']),
    minAgeDays: z.number().int().nullable(),
    maxAgeDays: z.number().int().nullable(),
    doses: z.array(doseSchema).max(30),
    recurringIntervalDays: z.number().int().nullable(),
    recurringGraceDays: z.number().int().nullable(),
    pregnancyPolicy: z.enum(['NO_RESTRICTION', 'DEFER', 'CONTRAINDICATED']).nullable(),
    lactationPolicy: z.enum(['NO_RESTRICTION', 'DEFER', 'CONTRAINDICATED']).nullable(),
    unknownHistoryPolicy: z.enum(['ALLOW_CATCH_UP', 'VET_REVIEW', 'DO_NOT_GIVE']).nullable(),
    instructionsBn: z.string().max(4000).nullable(),
    sourceNote: z.string().max(2000).nullable(),
    catchUps: z.array(catchUpSchema).max(30),
  })
  .strict();
const toContent = (d: z.infer<typeof contentSchema>) => ({
  ...d,
  doses: d.doses.map((x) => ({ doseNo: x.doseNo, offsetDays: x.offsetDays ?? null, graceDays: x.graceDays ?? 0 })),
  catchUps: d.catchUps.map((c) => ({ minAgeDays: c.minAgeDays, maxAgeDays: c.maxAgeDays, action: c.action, doseNo: c.doseNo ?? null, noteBn: c.noteBn ?? null })),
});

export async function handleAdminRulesGet(request: Request): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  return jsonOk({ rules: await rules.adminListRules() });
}
export async function handleAdminRuleCreate(request: Request): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  const p = z.object({ code: z.string().max(96), diseaseCode: z.string().max(48) }).strict().safeParse(await readJson(request));
  if (!p.success) return bad();
  return respond(await rules.adminCreateRule(p.data), 201);
}
export async function handleAdminVersionCreate(request: Request, ctx: Ctx): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  const p = contentSchema.safeParse(await readJson(request));
  const ruleId = (await ctx.params).id;
  if (!p.success || !ruleId) return bad();
  return respond(await rules.adminCreateVersion(ruleId, toContent(p.data), a.id), 201);
}
export async function handleAdminVersionUpdate(request: Request, ctx: Ctx): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  const p = contentSchema.safeParse(await readJson(request));
  const id = (await ctx.params).id;
  if (!p.success || !id) return bad();
  return respond(await rules.adminUpdateDraft(id, toContent(p.data)));
}
export async function handleAdminVersionTransition(request: Request, ctx: Ctx): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  const p = z.object({ to: z.enum(['DRAFT', 'IN_REVIEW', 'APPROVED', 'ACTIVE', 'SUPERSEDED', 'WITHDRAWN']), effectiveFromKey: dateKey.nullable().optional(), effectiveUntilKey: dateKey.nullable().optional() }).strict().safeParse(await readJson(request));
  const id = (await ctx.params).id;
  if (!p.success || !id) return bad();
  return respond(await rules.adminTransition(id, p.data.to as RuleStatus, a.id, { ...(p.data.effectiveFromKey !== undefined ? { effectiveFromKey: p.data.effectiveFromKey } : {}), ...(p.data.effectiveUntilKey !== undefined ? { effectiveUntilKey: p.data.effectiveUntilKey } : {}) }));
}
export async function handleAdminVersionDelete(request: Request, ctx: Ctx): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  const id = (await ctx.params).id;
  return id ? respond(await rules.adminDeleteDraft(id)) : bad();
}
export async function handleAdminRuleImport(request: Request): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  const body = (await readJson(request)) as { dryRun?: unknown; pack?: unknown } | undefined;
  if (!body || body.pack === undefined) return bad();
  return jsonOk(await rules.adminImportRulePack(body.pack, a.id, { dryRun: body.dryRun === true }));
}

// products + sponsorship
const productSchema = z
  .object({
    code: z.string().max(64),
    brandNameBn: z.string().max(200),
    brandNameEn: z.string().max(200),
    genericNameBn: z.string().max(200),
    genericNameEn: z.string().max(200),
    companyId: z.string().max(64).nullable().optional(),
    diseaseCodes: z.array(z.string().max(48)).max(30),
    groupCodes: z.array(z.string().max(48)).max(30),
    routeBn: z.string().max(200).nullable().optional(),
    doseText: z.string().max(400).nullable().optional(),
    ageRestrictionText: z.string().max(400).nullable().optional(),
    storageText: z.string().max(400).nullable().optional(),
    registrationNumber: z.string().max(64).nullable().optional(),
    registrationExpiryKey: dateKey.nullable().optional(),
    labelVersion: z.string().max(64).nullable().optional(),
    labelUrl: z.string().url().max(500).nullable().optional(),
    pregnancyPolicy: z.enum(['ALLOWED', 'DEFER', 'CONTRAINDICATED', 'UNKNOWN']).optional(),
    lactationPolicy: z.enum(['ALLOWED', 'DEFER', 'CONTRAINDICATED', 'UNKNOWN']).optional(),
    reproNoteBn: z.string().max(1000).nullable().optional(),
    milkWithdrawalDays: z.number().int().min(0).max(365).nullable().optional(),
    meatWithdrawalDays: z.number().int().min(0).max(365).nullable().optional(),
    availabilityChannels: z.array(z.enum(['LOCAL_SHOP', 'GOVT_FACILITY', 'VET_CLINIC', 'COMPANY_DEALER'])).max(4).optional(),
    availabilityNoteBn: z.string().max(300).nullable().optional(),
    labelImageFileIds: z.array(z.string().max(64)).max(8).optional(),
  })
  .strict();
const toProduct = (d: z.infer<typeof productSchema>): products.ProductInput => ({
  code: d.code,
  brandNameBn: d.brandNameBn,
  brandNameEn: d.brandNameEn,
  genericNameBn: d.genericNameBn,
  genericNameEn: d.genericNameEn,
  companyId: d.companyId ?? null,
  diseaseCodes: d.diseaseCodes,
  groupCodes: d.groupCodes,
  routeBn: d.routeBn ?? null,
  doseText: d.doseText ?? null,
  ageRestrictionText: d.ageRestrictionText ?? null,
  storageText: d.storageText ?? null,
  registrationNumber: d.registrationNumber ?? null,
  registrationExpiryKey: d.registrationExpiryKey ?? null,
  labelVersion: d.labelVersion ?? null,
  labelUrl: d.labelUrl ?? null,
  pregnancyPolicy: d.pregnancyPolicy ?? 'UNKNOWN',
  lactationPolicy: d.lactationPolicy ?? 'UNKNOWN',
  reproNoteBn: d.reproNoteBn ?? null,
  milkWithdrawalDays: d.milkWithdrawalDays ?? null,
  meatWithdrawalDays: d.meatWithdrawalDays ?? null,
  ...(d.availabilityChannels !== undefined ? { availabilityChannels: d.availabilityChannels } : {}),
  ...(d.availabilityNoteBn !== undefined ? { availabilityNoteBn: d.availabilityNoteBn } : {}),
  ...(d.labelImageFileIds !== undefined ? { labelImageFileIds: d.labelImageFileIds } : {}),
});

export async function handleAdminProductsGet(request: Request): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  return jsonOk({ products: await products.adminListProducts(), sponsorships: await products.adminListSponsorships() });
}
export async function handleAdminProductCreate(request: Request): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  const p = productSchema.safeParse(await readJson(request));
  if (!p.success) return bad();
  return respond(await products.adminCreateProduct(toProduct(p.data)), 201);
}
export async function handleAdminProductUpdate(request: Request, ctx: Ctx): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  const p = productSchema.safeParse(await readJson(request));
  const id = (await ctx.params).id;
  if (!p.success || !id) return bad();
  return respond(await products.adminUpdateProduct(id, toProduct(p.data)));
}
export async function handleAdminProductVerify(request: Request, ctx: Ctx): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  const p = z.object({ to: z.enum(['VERIFIED', 'UNVERIFIED', 'WITHDRAWN']) }).strict().safeParse(await readJson(request));
  const id = (await ctx.params).id;
  if (!p.success || !id) return bad();
  return respond(await products.adminSetVerification(id, p.data.to, a.id));
}
export async function handleAdminProductActive(request: Request, ctx: Ctx): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  const p = z.object({ isActive: z.boolean() }).strict().safeParse(await readJson(request));
  const id = (await ctx.params).id;
  if (!p.success || !id) return bad();
  return respond(await products.adminSetActive(id, p.data.isActive));
}
export async function handleAdminProductDelete(request: Request, ctx: Ctx): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  const id = (await ctx.params).id;
  return id ? respond(await products.adminDeleteProduct(id)) : bad();
}

const sponsorSchema = z.object({ productId: z.string().max(64), sponsorCompanyId: z.string().max(64), boostScore: z.number().min(0).max(999), regionScope: z.array(z.string().max(48)).max(100).optional(), effectiveFromKey: dateKey, effectiveUntilKey: dateKey.nullable().optional(), noteInternal: z.string().max(1000).nullable().optional() }).strict();
export async function handleAdminSponsorCreate(request: Request): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  const p = sponsorSchema.safeParse(await readJson(request));
  if (!p.success) return bad();
  return respond(
    await products.adminCreateSponsorship({ productId: p.data.productId, sponsorCompanyId: p.data.sponsorCompanyId, boostScore: p.data.boostScore, regionScope: p.data.regionScope ?? [], effectiveFromKey: p.data.effectiveFromKey, effectiveUntilKey: p.data.effectiveUntilKey ?? null, noteInternal: p.data.noteInternal ?? null }, a.id),
    201,
  );
}
export async function handleAdminSponsorActive(request: Request, ctx: Ctx): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  const p = z.object({ isActive: z.boolean() }).strict().safeParse(await readJson(request));
  const id = (await ctx.params).id;
  if (!p.success || !id) return bad();
  return respond(await products.adminSetSponsorshipActive(id, p.data.isActive));
}
export async function handleAdminSponsorDelete(request: Request, ctx: Ctx): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  const id = (await ctx.params).id;
  return id ? respond(await products.adminDeleteSponsorship(id)) : bad();
}


// co-admin
const coAdminSchema = z
  .object({
    diseaseCodeA: z.string().max(48),
    diseaseCodeB: z.string().max(48),
    groupCode: z.string().max(48).nullable().optional(),
    state: z.enum(['ALLOWED_SAME_VISIT', 'ALLOWED_WITH_CONDITIONS', 'SEPARATE_VISIT_REQUIRED', 'DO_NOT_COADMINISTER', 'EVIDENCE_INSUFFICIENT']),
    conditionsBn: z.string().max(1000).nullable().optional(),
    sourceNote: z.string().max(2000).nullable().optional(),
  })
  .strict();

export async function handleAdminCoAdminGet(request: Request): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  return jsonOk({ rules: await coadmin.adminListCoAdmin() });
}
export async function handleAdminCoAdminCreate(request: Request): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  const p = coAdminSchema.safeParse(await readJson(request));
  if (!p.success) return bad();
  return respond(await coadmin.adminCreateCoAdmin({ ...p.data, groupCode: p.data.groupCode ?? null, conditionsBn: p.data.conditionsBn ?? null, sourceNote: p.data.sourceNote ?? null }), 201);
}
export async function handleAdminCoAdminStatus(request: Request, ctx: Ctx): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  const p = z.object({ status: status3 }).strict().safeParse(await readJson(request));
  const id = (await ctx.params).id;
  if (!p.success || !id) return bad();
  return respond(await coadmin.adminSetCoAdminStatus(id, p.data.status, a.id));
}
export async function handleAdminCoAdminDelete(request: Request, ctx: Ctx): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  const id = (await ctx.params).id;
  return id ? respond(await coadmin.adminDeleteCoAdmin(id)) : bad();
}

// ── Owner: guideline (vet-style walk-through of the authorized plan) ─────────

export async function handleOwnerGuideline(request: Request, ctx: Ctx): Promise<Response> {
  const { kind, id } = await ctx.params;
  const k = kindOf(kind);
  if (!k || !id) return bad();
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  return respond(await getOwnerGuideline(auth.ctx.customerProfileId, k, id));
}

// ── Admin: plan review queue ─────────────────────────────────────────────────
// Anyone with panel access can read; reviewing items or authorizing needs a verified vet profile.

async function adminVet(request: Request): Promise<{ id: string } | Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  if (!(await planAdmin.isVerifiedVet(a.id))) return jsonError('VET_ONLY', 'এই কাজ শুধু যাচাইকৃত ডাক্তার করতে পারবেন।', 403);
  return a;
}

export async function handleAdminPlansGet(request: Request): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  const q = new URL(request.url).searchParams;
  const st = q.get('status');
  const status = st === 'DRAFT' || st === 'AUTHORIZED' || st === 'SUPERSEDED' || st === 'CANCELLED' || st === 'ALL' ? st : 'DRAFT';
  const page = Math.max(Number(q.get('page') ?? '1') || 1, 1);
  const take = 25;
  const list = await planAdmin.adminListPlans({ status, scope: q.get('scope') === 'ALL' ? 'ALL' : 'NEEDS_VET', ...(q.get('q') ? { q: q.get('q') as string } : {}), take, skip: (page - 1) * take });
  return jsonOk({ ...list, page, pageSize: take, canApprove: await planAdmin.isVerifiedVet(a.id) });
}

export async function handleAdminWeeklySummary(request: Request): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  return jsonOk(await adminWeeklySummary());
}

export async function handleAdminPlanGet(request: Request, ctx: Ctx): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  const id = (await ctx.params).id ?? '';
  const r = await planAdmin.adminGetPlan(id);
  if (!r.ok) return respond(r);
  return jsonOk({ ...r.data, canApprove: await planAdmin.isVerifiedVet(a.id) });
}

export async function handleAdminPlanReviewItem(request: Request, ctx: Ctx): Promise<Response> {
  const { id, itemId } = await ctx.params;
  const body = reviewSchema.safeParse(await readJson(request));
  if (!body.success || !id || !itemId) return bad();
  const a = await adminVet(request);
  if (a instanceof Response) return a;
  const d = body.data;
  const action: plans.ReviewAction =
    d.type === 'SET_DATE'
      ? { type: 'SET_DATE', plannedOnKey: d.plannedOnKey, windowEndKey: d.windowEndKey ?? null, ...(d.doseNo !== undefined ? { doseNo: d.doseNo } : {}), reason: d.reason }
      : d;
  return respond(await plans.reviewItem(id, itemId, action));
}

export async function handleAdminPlanAuthorize(request: Request, ctx: Ctx): Promise<Response> {
  const planId = (await ctx.params).id ?? '';
  const body = z.object({ vetNoteBn: z.string().max(1000).optional().nullable() }).strict().safeParse((await readJson(request)) ?? {});
  if (!body.success || !planId) return bad();
  const a = await adminVet(request);
  if (a instanceof Response) return a;
  return respond(await plans.authorizePlan(planId, a.id, body.data.vetNoteBn ?? null));
}
