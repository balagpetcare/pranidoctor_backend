import { z } from 'zod';
import { requireMobileCustomer } from '../../../legacy/web/lib/mobile-auth/guard.js';
import { jsonError, jsonOk } from '../../../legacy/web/lib/api-response.js';
import { getReproduction, recordReproduction } from '../../farm-ops/reproduction.service.js';
import { REPRO_EVENTS } from '../../farm-ops/reproduction.rules.js';

type Context = { params: Promise<{ id: string; animalId: string }> };
const body = z.object({ event: z.enum(REPRO_EVENTS), date: z.string(), conceptionDate: z.string().optional(),
  requestId: z.string().uuid(), note: z.string().trim().max(200).optional(), calfId: z.string().min(1).max(64).optional() }).strict();

export async function handleReproductionGet(request: Request, ctx: Context) {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const p = await ctx.params;
  const r = await getReproduction(auth.ctx.customerProfileId, p.id, p.animalId);
  return r.ok ? jsonOk(r.data) : jsonError(r.code, r.message, r.httpStatus);
}

export async function handleReproductionPost(request: Request, ctx: Context) {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  let raw: unknown;
  try { raw = await request.json(); } catch { return jsonError('INVALID_JSON', 'JSON সঠিক নয়।', 400); }
  const parsed = body.safeParse(raw);
  if (!parsed.success) return jsonError('VALIDATION_ERROR', 'তথ্য সঠিক নয়।', 422);
  const p = await ctx.params;
  const r = await recordReproduction(auth.ctx.customerProfileId, p.id, p.animalId, parsed.data);
  return r.ok ? jsonOk(r.data) : jsonError(r.code, r.message, r.httpStatus);
}
