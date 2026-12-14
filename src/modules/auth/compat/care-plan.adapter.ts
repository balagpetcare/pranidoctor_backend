/**
 * HTTP adapter for the care plan ("করণীয়") — user-app side.
 *   GET  /api/mobile/care/animals/:id                 the plan (read-only)
 *   GET  /api/mobile/care/animals/:id/checkin         today's check-in (null when not reported yet)
 *   PUT  /api/mobile/care/animals/:id/checkin         save today's check-in (replaces the same day's)
 *   GET  /api/mobile/care/animals/:id/history         live history feed (weight, vaccine, deworm, ration, check-ins), newest first
 *   POST /api/mobile/care/animals/:id/tasks/complete  "হয়েছে" on a task ({ taskId }) — deworming only
 */
import { z } from 'zod';

import { jsonError, jsonOk } from '../../../legacy/web/lib/api-response.js';
import { requireMobileCustomer } from '../../../legacy/web/lib/mobile-auth/guard.js';
import { CHECKIN_SIGNS, CHECKIN_STATUSES } from '../../care-plan/checkin.rules.js';
import { getTodayCheckin, saveCheckin } from '../../care-plan/checkin.service.js';
import { completeCareTask } from '../../care-plan/complete.service.js';
import { getHerdAttention } from '../../care-plan/attention.service.js';
import { getAnimalCarePlan } from '../../care-plan/care-plan.service.js';
import { getAnimalHistory } from '../../care-plan/history.service.js';

type Ctx = { params: Promise<Record<string, string>> };

const checkinSchema = z
  .object({
    status: z.enum(CHECKIN_STATUSES),
    signs: z.array(z.enum(CHECKIN_SIGNS)).max(CHECKIN_SIGNS.length).optional(),
    note: z.string().max(300).nullable().optional(),
  })
  .strict();

const completeSchema = z
  .object({
    taskId: z.string().min(1).max(200),
    proofUploadId: z.string().min(1).max(64).optional(),
    productId: z.string().min(1).max(64).nullish(),
    typedName: z.string().trim().max(80).nullish(),
    weightKg: z.number().positive().max(2000).nullish(),
  })
  .strict();

async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return undefined;
  }
}

export async function handleAnimalCare(request: Request, ctx: Ctx): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;
  if (!id) return jsonError('VALIDATION_ERROR', 'তথ্য সঠিক নয়', 422);
  const r = await getAnimalCarePlan(auth.ctx.customerProfileId, id);
  return r.ok ? jsonOk(r.data) : jsonError(r.code, r.message, r.httpStatus);
}

/** GET /api/mobile/care/attention — health / ration signal of every active animal (the "আমার পশু" list). */
export async function handleHerdAttention(request: Request): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  return jsonOk({ items: await getHerdAttention(auth.ctx.customerProfileId) });
}

export async function handleCheckinGet(request: Request, ctx: Ctx): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;
  if (!id) return jsonError('VALIDATION_ERROR', 'তথ্য সঠিক নয়', 422);
  const r = await getTodayCheckin(auth.ctx.customerProfileId, id);
  return r.ok ? jsonOk({ checkin: r.data }) : jsonError(r.code, r.message, r.httpStatus);
}

export async function handleCheckinPut(request: Request, ctx: Ctx): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;
  if (!id) return jsonError('VALIDATION_ERROR', 'তথ্য সঠিক নয়', 422);
  const parsed = checkinSchema.safeParse(await readJson(request));
  if (!parsed.success) return jsonError('VALIDATION_ERROR', 'তথ্য সঠিক নয়', 422);
  const r = await saveCheckin(auth.ctx.customerProfileId, id, parsed.data);
  return r.ok ? jsonOk({ checkin: r.data }) : jsonError(r.code, r.message, r.httpStatus);
}

export async function handleTaskComplete(request: Request, ctx: Ctx): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;
  if (!id) return jsonError('VALIDATION_ERROR', 'তথ্য সঠিক নয়', 422);
  const parsed = completeSchema.safeParse(await readJson(request));
  if (!parsed.success) return jsonError('VALIDATION_ERROR', 'তথ্য সঠিক নয়', 422);
  const d = parsed.data;
  const proof = d.proofUploadId ? { proofUploadId: d.proofUploadId, productId: d.productId ?? null, typedName: d.typedName ?? null, weightKg: d.weightKg ?? null } : null;
  const r = await completeCareTask(auth.ctx.customerProfileId, auth.ctx.userId, id, d.taskId, proof);
  return r.ok ? jsonOk(r.data) : jsonError(r.code, r.message, r.httpStatus);
}

/** GET /api/mobile/care/animals/:id/history — everything set / used / changed for the animal, newest first. */
export async function handleAnimalHistory(request: Request, ctx: Ctx): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;
  if (!id) return jsonError('VALIDATION_ERROR', 'তথ্য সঠিক নয়', 422);
  const r = await getAnimalHistory(auth.ctx.customerProfileId, id);
  return r.ok ? jsonOk(r.data) : jsonError(r.code, r.message, r.httpStatus);
}
