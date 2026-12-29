import { z } from 'zod';
import { requireAdminApiActor } from '@/lib/admin-auth/api-guard';
import { jsonError, jsonOk } from '@/lib/api-response';
import { getAdminPresence, updateAdminPresence } from '../../../../../../../modules/service-flow/admin-presence.service.js';

const paramsSchema = z.object({
  kind: z.enum(['DOCTOR', 'AI_TECHNICIAN', 'HEALTH_WORKER']),
  id: z.string().min(1).max(128).regex(/^[a-zA-Z0-9_-]+$/),
});
const bodySchema = z.object({
  adminOnlineAllowed: z.boolean().optional(),
  online: z.boolean().optional(),
  instantPermission: z.boolean().optional(),
}).strict().refine((v) => v.adminOnlineAllowed !== undefined || v.online !== undefined || v.instantPermission !== undefined);
type Context = { params: Promise<{ kind: string; id: string }> };

export async function GET(request: Request, ctx: Context) {
  const auth = await requireAdminApiActor(request);
  if (!auth.ok) return auth.response;
  const params = paramsSchema.safeParse(await ctx.params);
  if (!params.success) return jsonError('INVALID_PARAMS', 'Invalid provider.', 422);
  const result = await getAdminPresence(params.data.kind, params.data.id);
  return result.ok ? jsonOk(result.data, { headers: { 'Cache-Control': 'no-store' } }) :
    jsonError(result.code, result.message, result.httpStatus);
}

export async function PUT(request: Request, ctx: Context) {
  const auth = await requireAdminApiActor(request);
  if (!auth.ok) return auth.response;
  const params = paramsSchema.safeParse(await ctx.params);
  if (!params.success) return jsonError('INVALID_PARAMS', 'Invalid provider.', 422);
  let body: unknown;
  try { body = await request.json(); } catch { return jsonError('INVALID_JSON', 'Invalid JSON.', 400); }
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) return jsonError('VALIDATION_ERROR', 'Invalid presence update.', 422);
  const result = await updateAdminPresence(params.data.kind, params.data.id, parsed.data, auth.actor);
  return result.ok ? jsonOk(result.data) : jsonError(result.code, result.message, result.httpStatus);
}
