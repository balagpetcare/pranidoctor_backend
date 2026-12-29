/**
 * HTTP adapter for daily updates, approval queue, ledger and dashboard. Base: /api/mobile/farm-ops/farms/:id
 *   GET  dashboard                      home numbers (milk today, pending approvals, month profit if allowed)
 *   GET/POST daily, DELETE daily/:logId
 *   GET/POST requests, POST requests/:requestId/decide, DELETE requests/:requestId
 *   GET/POST ledger, DELETE ledger/:entryId
 */
import { z } from 'zod';

import { jsonError, jsonOk } from '../../../legacy/web/lib/api-response.js';
import { requireMobileCustomer } from '../../../legacy/web/lib/mobile-auth/guard.js';
import { cancelChangeRequest, createChangeRequest, decideChangeRequest, listChangeRequests } from '../../farm-ops/change-request.service.js';
import { markAttendance, payMonth, payrollMonth, setSalary } from '../../farm-ops/payroll.service.js';
import { rationCoverage } from '../../farm-ops/ration-coverage.service.js';
import { closeDay, farmAlerts, listDayCloses } from '../../farm-ops/day-close.service.js';
import { farmDashboard } from '../../farm-ops/dashboard.service.js';
import { addDailyLog, hideDailyLog, listDay } from '../../farm-ops/daily-log.service.js';
import { addLedgerEntry, hideLedgerEntry, ledgerMonth } from '../../farm-ops/ledger.service.js';

type Ctx = { params: Promise<Record<string, string>> };
type Flow = { ok: true; data: object } | { ok: false; httpStatus: number; code: string; message: string };

const bad = () => jsonError('VALIDATION_ERROR', 'তথ্য সঠিক নয়', 422);
const out = (r: Flow, status = 200): Response => (r.ok ? jsonOk(r.data, { status }) : jsonError(r.code, r.message, r.httpStatus));
async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return undefined;
  }
}
async function start(request: Request, ctx: Ctx): Promise<{ customerId: string; p: Record<string, string> } | Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const p = await ctx.params;
  if (!p.id) return bad();
  return { customerId: auth.ctx.customerProfileId, p };
}
const isResp = (x: unknown): x is Response => x instanceof Response;
const q = (request: Request, key: string): string | undefined => new URL(request.url).searchParams.get(key) ?? undefined;

const id = z.string().trim().min(1).max(100);
const dateKey = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const dailySchema = z
  .object({
    kind: z.enum(['MILK', 'FEED', 'MEDICINE', 'HEALTH', 'NOTE', 'EGG', 'DEATH']),
    animalId: id.nullish(),
    shedId: id.nullish(),
    stage: z.string().trim().max(16).nullish(),
    session: z.enum(['MORNING', 'EVENING']).nullish(),
    quantity: z.number().positive().max(1_000_000).nullish(),
    unit: z.enum(['L', 'KG', 'COUNT']).nullish(),
    asPerRation: z.boolean().optional(),
    title: z.string().trim().max(120).nullish(),
    note: z.string().trim().max(300).nullish(),
    date: dateKey.optional(),
  })
  .strict();

const requestSchema = z.object({ kind: z.enum(['ANIMAL_CREATE', 'STAGE_CHANGE']), animalId: id.nullish(), payload: z.record(z.string(), z.unknown()) }).strict();
const decideSchema = z.object({ approve: z.boolean(), note: z.string().trim().max(200).nullish() }).strict();

const ledgerSchema = z
  .object({
    category: z.string().trim().min(1).max(16),
    amountTk: z.number().positive().max(100_000_000).nullish(),
    quantity: z.number().positive().max(10_000_000).nullish(),
    unit: z.string().trim().max(8).nullish(),
    unitPriceTk: z.number().positive().max(1_000_000).nullish(),
    counterparty: z.string().trim().max(120).nullish(),
    note: z.string().trim().max(300).nullish(),
    date: dateKey.optional(),
    stage: z.string().trim().max(16).nullish(),
    shedId: id.nullish(),
    animalId: id.nullish(),
  })
  .strict();

export async function handleDashboard(request: Request, ctx: Ctx): Promise<Response> {
  const s = await start(request, ctx);
  if (isResp(s)) return s;
  return out(await farmDashboard(s.customerId, s.p.id!));
}

export async function handleDailyGet(request: Request, ctx: Ctx): Promise<Response> {
  const s = await start(request, ctx);
  if (isResp(s)) return s;
  return out(await listDay(s.customerId, s.p.id!, q(request, 'date')));
}
export async function handleDailyPost(request: Request, ctx: Ctx): Promise<Response> {
  const s = await start(request, ctx);
  if (isResp(s)) return s;
  const parsed = dailySchema.safeParse(await readJson(request));
  if (!parsed.success) return bad();
  return out(await addDailyLog(s.customerId, s.p.id!, parsed.data), 201);
}
export async function handleDailyDelete(request: Request, ctx: Ctx): Promise<Response> {
  const s = await start(request, ctx);
  if (isResp(s)) return s;
  if (!s.p.logId) return bad();
  return out(await hideDailyLog(s.customerId, s.p.id!, s.p.logId));
}

export async function handleRequestsGet(request: Request, ctx: Ctx): Promise<Response> {
  const s = await start(request, ctx);
  if (isResp(s)) return s;
  return out(await listChangeRequests(s.customerId, s.p.id!, q(request, 'status')));
}
export async function handleRequestsPost(request: Request, ctx: Ctx): Promise<Response> {
  const s = await start(request, ctx);
  if (isResp(s)) return s;
  const parsed = requestSchema.safeParse(await readJson(request));
  if (!parsed.success) return bad();
  return out(await createChangeRequest(s.customerId, s.p.id!, parsed.data), 201);
}
export async function handleRequestDecide(request: Request, ctx: Ctx): Promise<Response> {
  const s = await start(request, ctx);
  if (isResp(s)) return s;
  const parsed = decideSchema.safeParse(await readJson(request));
  if (!parsed.success || !s.p.requestId) return bad();
  return out(await decideChangeRequest(s.customerId, s.p.id!, s.p.requestId, parsed.data));
}
export async function handleRequestCancel(request: Request, ctx: Ctx): Promise<Response> {
  const s = await start(request, ctx);
  if (isResp(s)) return s;
  if (!s.p.requestId) return bad();
  return out(await cancelChangeRequest(s.customerId, s.p.id!, s.p.requestId));
}

export async function handleLedgerGet(request: Request, ctx: Ctx): Promise<Response> {
  const s = await start(request, ctx);
  if (isResp(s)) return s;
  return out(await ledgerMonth(s.customerId, s.p.id!, q(request, 'month')));
}
export async function handleLedgerPost(request: Request, ctx: Ctx): Promise<Response> {
  const s = await start(request, ctx);
  if (isResp(s)) return s;
  const parsed = ledgerSchema.safeParse(await readJson(request));
  if (!parsed.success) return bad();
  return out(await addLedgerEntry(s.customerId, s.p.id!, parsed.data), 201);
}
export async function handleLedgerDelete(request: Request, ctx: Ctx): Promise<Response> {
  const s = await start(request, ctx);
  if (isResp(s)) return s;
  if (!s.p.entryId) return bad();
  return out(await hideLedgerEntry(s.customerId, s.p.id!, s.p.entryId));
}

export async function handleRations(request: Request, ctx: Ctx): Promise<Response> {
  const s = await start(request, ctx);
  if (isResp(s)) return s;
  return out(await rationCoverage(s.customerId, s.p.id!));
}

const salarySchema = z.object({ salaryTk: z.number().positive().max(10_000_000).nullable() }).strict();
const attendanceSchema = z.object({ day: dateKey.optional(), status: z.enum(['PRESENT', 'ABSENT', 'LEAVE', 'HALF']), note: z.string().trim().max(120).nullish() }).strict();
const paySchema = z.object({ month: z.string().regex(/^\d{4}-\d{2}$/), amountTk: z.number().positive().max(10_000_000).optional() }).strict();

export async function handlePayrollGet(request: Request, ctx: Ctx): Promise<Response> {
  const s = await start(request, ctx);
  if (isResp(s)) return s;
  return out(await payrollMonth(s.customerId, s.p.id!, q(request, 'month')));
}
export async function handleSalaryPut(request: Request, ctx: Ctx): Promise<Response> {
  const s = await start(request, ctx);
  if (isResp(s)) return s;
  const parsed = salarySchema.safeParse(await readJson(request));
  if (!parsed.success || !s.p.memberId) return bad();
  return out(await setSalary(s.customerId, s.p.id!, s.p.memberId, parsed.data.salaryTk));
}
export async function handleAttendancePost(request: Request, ctx: Ctx): Promise<Response> {
  const s = await start(request, ctx);
  if (isResp(s)) return s;
  const parsed = attendanceSchema.safeParse(await readJson(request));
  if (!parsed.success || !s.p.memberId) return bad();
  return out(await markAttendance(s.customerId, s.p.id!, s.p.memberId, parsed.data));
}
export async function handlePayPost(request: Request, ctx: Ctx): Promise<Response> {
  const s = await start(request, ctx);
  if (isResp(s)) return s;
  const parsed = paySchema.safeParse(await readJson(request));
  if (!parsed.success || !s.p.memberId) return bad();
  return out(await payMonth(s.customerId, s.p.id!, s.p.memberId, parsed.data.month, parsed.data.amountTk));
}

const closeSchema = z.object({ day: dateKey.optional(), note: z.string().trim().max(300).nullish() }).strict();

export async function handleAlerts(request: Request, ctx: Ctx): Promise<Response> {
  const s = await start(request, ctx);
  if (isResp(s)) return s;
  return out(await farmAlerts(s.customerId, s.p.id!));
}
export async function handleDayCloseGet(request: Request, ctx: Ctx): Promise<Response> {
  const s = await start(request, ctx);
  if (isResp(s)) return s;
  return out(await listDayCloses(s.customerId, s.p.id!));
}
export async function handleDayClosePost(request: Request, ctx: Ctx): Promise<Response> {
  const s = await start(request, ctx);
  if (isResp(s)) return s;
  const parsed = closeSchema.safeParse(await readJson(request));
  if (!parsed.success) return bad();
  return out(await closeDay(s.customerId, s.p.id!, parsed.data), 201);
}
