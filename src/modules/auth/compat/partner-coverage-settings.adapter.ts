import { z } from 'zod';

import { requireAdminApiActor, requireAdminPanelApiAccess } from '../../../legacy/web/lib/admin-auth/api-guard.js';
import { jsonError, jsonOk } from '../../../legacy/web/lib/api-response.js';
import { MAX_UNION_LIMIT } from '../../partner-auth/partner-area.rules.js';
import { getUnionLimits, saveUnionLimits } from '../../partner-auth/partner-coverage-settings.service.js';

const limit = z.number().int().min(1).max(MAX_UNION_LIMIT);
const schema = z.object({ AI_TECHNICIAN: limit, HEALTH_WORKER: limit }).strict();

/** GET /api/admin/partner-coverage-settings */
export async function handleGetCoverageSettings(request: Request): Promise<Response> {
  const authError = await requireAdminPanelApiAccess(request);
  if (authError) return authError;
  return jsonOk({ unionLimits: await getUnionLimits(), maxUnionLimit: MAX_UNION_LIMIT });
}

/** PUT /api/admin/partner-coverage-settings */
export async function handlePutCoverageSettings(request: Request): Promise<Response> {
  const auth = await requireAdminApiActor(request);
  if (!auth.ok) return auth.response;
  if (auth.actor.role !== 'ADMIN' && auth.actor.role !== 'SUPER_ADMIN') return jsonError('FORBIDDEN', 'অনুমতি নেই।', 403);
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError('VALIDATION_ERROR', 'তথ্য সঠিক নয়', 422);
  return jsonOk({ unionLimits: await saveUnionLimits(parsed.data, auth.actor), maxUnionLimit: MAX_UNION_LIMIT });
}
