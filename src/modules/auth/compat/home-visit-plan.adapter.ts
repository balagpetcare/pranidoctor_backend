import { z } from 'zod';

import { jsonError, jsonOk } from '../../../legacy/web/lib/api-response.js';
import { requirePartnerUser } from '../../partner-auth/partner-guard.js';
import { getHomePlan, saveHomePlan } from '../../service-flow/home-visit-plan.service.js';

const planSchema = z.object({
  entries: z.array(z.object({
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    startMinute: z.number().int().min(0).max(1439),
    endMinute: z.number().int().min(1).max(1440),
    areaId: z.string().trim().min(1).max(64),
  }).strict()).max(124),
}).strict();

/** GET /api/mobile/partner/home-plan */
export async function handleGetHomePlan(request: Request): Promise<Response> {
  const auth = await requirePartnerUser(request);
  if (!auth.ok) return auth.response;
  const r = await getHomePlan(auth.userId);
  return r.ok ? jsonOk(r.data) : jsonError(r.code, r.message, r.httpStatus);
}

/** PUT /api/mobile/partner/home-plan  { entries:[{date,startMinute,endMinute,areaId}] } */
export async function handlePutHomePlan(request: Request): Promise<Response> {
  const auth = await requirePartnerUser(request);
  if (!auth.ok) return auth.response;
  const parsed = planSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError('VALIDATION_ERROR', 'শিডিউলের তথ্য সঠিক নয়', 422);
  const r = await saveHomePlan(auth.userId, parsed.data.entries);
  return r.ok ? jsonOk(r.data) : jsonError(r.code, r.message, r.httpStatus);
}
