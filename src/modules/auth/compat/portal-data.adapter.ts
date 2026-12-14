/**
 *   GET /api/portal/medicine/usage?from=YYYY-MM&to=YYYY-MM&groupBy=month,brand   (MEDICINE_COMPANY)
 *   GET /api/portal/semen/usage?from=&to=&groupBy=month,bull                      (SEMEN_COMPANY)
 */
import { jsonError, jsonOk } from '../../../legacy/web/lib/api-response.js';
import { medicineUsage, semenUsage } from '../../portal/portal-data.service.js';
import { requirePortalActor } from '../../portal/portal-guard.js';

function params(request: Request): Record<string, string | undefined> {
  const u = new URL(request.url);
  const out: Record<string, string | undefined> = {};
  for (const k of ['from', 'to', 'groupBy']) out[k] = u.searchParams.get(k) ?? undefined;
  return out;
}

export async function handlePortalMedicineUsage(request: Request): Promise<Response> {
  const g = await requirePortalActor(request, 'usage.view');
  if (!g.ok) return g.response;
  const r = await medicineUsage(g.actor, request, params(request));
  return r.ok ? jsonOk(r.value) : jsonError(r.code, r.message, r.status);
}

export async function handlePortalSemenUsage(request: Request): Promise<Response> {
  const g = await requirePortalActor(request, 'usage.view');
  if (!g.ok) return g.response;
  const r = await semenUsage(g.actor, request, params(request));
  return r.ok ? jsonOk(r.value) : jsonError(r.code, r.message, r.status);
}
