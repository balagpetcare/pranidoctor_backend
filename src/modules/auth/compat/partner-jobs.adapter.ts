import { z } from 'zod';

import { jsonError, jsonOk } from '../../../legacy/web/lib/api-response.js';
import { requirePartnerUser } from '../../partner-auth/partner-guard.js';
import {
  actOnJob,
  completeJob,
  createJobCall,
  createPrescription,
  getDashboard,
  getEarnings,
  getJob,
  listJobs,
  listPrescriptions,
  type JobResult,
} from '../../partner-auth/partner-jobs.service.js';

type Ctx = { params: Promise<{ id: string }> };

function respond<T>(r: JobResult<T>): Response {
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

/** GET /api/mobile/partner/dashboard */
export async function handleDashboard(request: Request): Promise<Response> {
  const auth = await requirePartnerUser(request);
  if (!auth.ok) return auth.response;
  return respond(await getDashboard(auth.userId));
}

/** GET /api/mobile/partner/earnings */
export async function handleEarnings(request: Request): Promise<Response> {
  const auth = await requirePartnerUser(request);
  if (!auth.ok) return auth.response;
  return respond(await getEarnings(auth.userId));
}

const listQuery = z.object({
  tab: z.enum(['new', 'active', 'done']).catch('new'),
  limit: z.coerce.number().int().min(1).max(50).catch(20),
  offset: z.coerce.number().int().min(0).catch(0),
});

/** GET /api/mobile/partner/jobs?tab=new|active|done */
export async function handleListJobs(request: Request): Promise<Response> {
  const auth = await requirePartnerUser(request);
  if (!auth.ok) return auth.response;
  const sp = new URL(request.url).searchParams;
  const q = listQuery.parse({
    tab: sp.get('tab') ?? undefined,
    limit: sp.get('limit') ?? undefined,
    offset: sp.get('offset') ?? undefined,
  });
  return respond(await listJobs(auth.userId, q.tab, q.limit, q.offset));
}

/** GET /api/mobile/partner/jobs/:id */
export async function handleGetJob(request: Request, ctx: Ctx): Promise<Response> {
  const auth = await requirePartnerUser(request);
  if (!auth.ok) return auth.response;
  return respond(await getJob(auth.userId, (await ctx.params).id));
}

const actionSchema = z
  .object({ action: z.enum(['accept', 'reject', 'start']), reason: z.string().trim().max(300).optional() })
  .strict();

/** POST /api/mobile/partner/jobs/:id/action  { action, reason? } */
export async function handleJobAction(request: Request, ctx: Ctx): Promise<Response> {
  const auth = await requirePartnerUser(request);
  if (!auth.ok) return auth.response;
  const p = actionSchema.safeParse(await readJson(request));
  if (!p.success) return bad();
  return respond(await actOnJob(auth.userId, (await ctx.params).id, p.data.action, p.data.reason));
}

const money = z.number().finite().min(0).max(1_000_000);
const completeSchema = z
  .object({
    serviceFee: money,
    travelCost: money.default(0),
    medicineCost: money.default(0),
    discount: money.default(0),
    paymentMethod: z.enum(['CASH', 'BKASH', 'NAGAD', 'ROCKET', 'BANK', 'OTHER']).default('CASH'),
    paymentStatus: z.enum(['UNPAID', 'PARTIAL', 'PAID']).default('PAID'),
  })
  .strict();

/** POST /api/mobile/partner/jobs/:id/complete */
export async function handleCompleteJob(request: Request, ctx: Ctx): Promise<Response> {
  const auth = await requirePartnerUser(request);
  if (!auth.ok) return auth.response;
  const p = completeSchema.safeParse(await readJson(request));
  if (!p.success) return bad();
  return respond(await completeJob(auth.userId, (await ctx.params).id, p.data));
}

const rxSchema = z
  .object({
    instructions: z.string().trim().max(1000).optional(),
    items: z
      .array(
        z
          .object({
            medicineName: z.string().trim().min(1).max(120),
            dosage: z.string().trim().max(120).optional(),
            duration: z.string().trim().max(120).optional(),
            instruction: z.string().trim().max(300).optional(),
          })
          .strict(),
      )
      .max(20),
  })
  .strict();

/** GET|POST /api/mobile/partner/jobs/:id/prescriptions */
export async function handleListPrescriptions(request: Request, ctx: Ctx): Promise<Response> {
  const auth = await requirePartnerUser(request);
  if (!auth.ok) return auth.response;
  return respond(await listPrescriptions(auth.userId, (await ctx.params).id));
}

export async function handleCreatePrescription(request: Request, ctx: Ctx): Promise<Response> {
  const auth = await requirePartnerUser(request);
  if (!auth.ok) return auth.response;
  const p = rxSchema.safeParse(await readJson(request));
  if (!p.success) return bad();
  return respond(await createPrescription(auth.userId, (await ctx.params).id, p.data));
}

/** POST /api/mobile/partner/jobs/:id/call */
export async function handleJobCall(request: Request, ctx: Ctx): Promise<Response> {
  const auth = await requirePartnerUser(request);
  if (!auth.ok) return auth.response;
  return respond(await createJobCall(auth.userId, (await ctx.params).id));
}
