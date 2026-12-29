import { requireMobileCustomer } from '../../../legacy/web/lib/mobile-auth/guard.js';
import { jsonError, jsonOk } from '../../../legacy/web/lib/api-response.js';
import { farmCareSchedule } from '../../farm-ops/care-schedule.service.js';

export async function handleFarmCareSchedule(request: Request, ctx: { params: Promise<Record<string, string>> }) {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;
  const cursor = new URL(request.url).searchParams.get('cursor') ?? undefined;
  if (!id || (cursor !== undefined && (!cursor || cursor.length > 100))) {
    return jsonError('VALIDATION_ERROR', 'তথ্য সঠিক নয়।', 422);
  }
  const r = await farmCareSchedule(auth.ctx.customerProfileId, id, cursor);
  return r.ok ? jsonOk(r.data) : jsonError(r.code, r.message, r.httpStatus);
}
