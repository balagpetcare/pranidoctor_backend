import { jsonError, jsonOk } from '../../../../../../../legacy/web/lib/api-response.js';
import { requireAdminApiActor } from '../../../../../../lib/admin-auth/api-guard.js';
import { reviewSemenPricing, submitSemenPricing } from '../../../../../../../../modules/portal/semen-pricing.service.js';

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireAdminApiActor(request);
  if (!auth.ok) return auth.response;
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  const id = (await ctx.params).id;
  const result = body?.action === 'REVIEW'
    ? await reviewSemenPricing({ id: auth.actor.id, role: String(auth.actor.role) }, id, body.decision === 'REJECT' ? 'REJECT' : 'APPROVE', typeof body.reason === 'string' ? body.reason : undefined, request)
    : await submitSemenPricing({ id: auth.actor.id, role: String(auth.actor.role) }, id, body, request);
  return result.ok ? jsonOk(result.value) : jsonError(result.code, result.message, result.status);
}
