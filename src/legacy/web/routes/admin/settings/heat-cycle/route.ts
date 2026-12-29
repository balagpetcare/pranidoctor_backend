import { getHeatCycleSettings, saveHeatCycleSetting } from '@/lib/admin-farm-ops/heat-cycle-settings-service.js';
import { requireAdminPanelApiAccess } from '@/lib/admin-auth/api-guard';
import { jsonError, jsonOk } from '@/lib/api-response';

export async function GET(request: Request) {
  const denied = await requireAdminPanelApiAccess(request);
  if (denied) return denied;
  return jsonOk(await getHeatCycleSettings());
}

export async function PUT(request: Request) {
  const denied = await requireAdminPanelApiAccess(request);
  if (denied) return denied;
  let body: unknown;
  try { body = await request.json(); } catch { return jsonError('VALIDATION_ERROR', 'JSON body required', 400); }
  try { return jsonOk(await saveHeatCycleSetting(body as Record<string, unknown>)); }
  catch (e) { return jsonError('VALIDATION_ERROR', e instanceof Error ? e.message : 'Invalid setting', 422); }
}
