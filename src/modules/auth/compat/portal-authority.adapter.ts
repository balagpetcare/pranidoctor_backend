import { jsonError, jsonOk } from '../../../legacy/web/lib/api-response.js';
import { requirePortalActor } from '../../portal/portal-guard.js';
import { diseaseSurveillance } from '../../portal/authority.service.js';
export async function handlePortalDiseaseSurveillance(request: Request) { const g = await requirePortalActor(request, 'usage.view'); if (!g.ok) return g.response; const u = new URL(request.url); const raw = { from: u.searchParams.get('from') ?? undefined, to: u.searchParams.get('to') ?? undefined, certainty: u.searchParams.get('certainty') ?? undefined }; const r = await diseaseSurveillance(g.actor, request, raw); return r.ok ? jsonOk(r.value) : jsonError(r.code, r.message, r.status); }
