import { jsonError, jsonOk } from '../../../../legacy/web/lib/api-response.js';
import { requirePortalActor } from '../../../../modules/portal/portal-guard.js';
import { openIdentifiedCouncilCase } from '../../../../modules/portal/council-identified.service.js';

export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const guard = await requirePortalActor(request, 'cases.view');
  if (!guard.ok) return guard.response;
  const result = await openIdentifiedCouncilCase(guard.actor, (await ctx.params).id, request);
  return result.ok ? jsonOk(result.value) : jsonError(result.code, result.message, result.status);
}
