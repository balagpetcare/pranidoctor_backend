import { z } from 'zod';

import { requireAdminPanelApiAccess } from '../../../legacy/web/lib/admin-auth/api-guard.js';
import { jsonError, jsonOk } from '../../../legacy/web/lib/api-response.js';
import { getAiFeeSettings, saveAiFeeSettings } from '../../partner-auth/partner-fee-settings.service.js';

const schema = z
  .object({
    monthlyFeeBdt: z.number().finite().min(0).max(100000),
    perServiceFeeBdt: z.number().finite().min(0).max(100000),
    perServiceFeePercent: z.number().finite().min(0).max(100).nullable(),
    monthlyFeeWaiverServices: z.number().int().min(0).max(100000),
  })
  .strict();

/** GET /api/admin/partner-fee-settings */
export async function handleGetFeeSettings(request: Request): Promise<Response> {
  const authError = await requireAdminPanelApiAccess(request);
  if (authError) return authError;
  return jsonOk(await getAiFeeSettings());
}

/** PUT /api/admin/partner-fee-settings */
export async function handlePutFeeSettings(request: Request): Promise<Response> {
  const authError = await requireAdminPanelApiAccess(request);
  if (authError) return authError;
  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return jsonError('VALIDATION_ERROR', 'তথ্য সঠিক নয়', 422);
  }
  const p = schema.safeParse(json);
  if (!p.success) return jsonError('VALIDATION_ERROR', 'তথ্য সঠিক নয়', 422);
  return jsonOk(await saveAiFeeSettings(p.data));
}
