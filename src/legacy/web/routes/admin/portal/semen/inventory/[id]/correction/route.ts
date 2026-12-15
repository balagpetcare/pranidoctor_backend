import { jsonError, jsonOk } from '../../../../../../legacy/web/lib/api-response.js';
import { requireAdminApiActor } from '../../../../../lib/admin-auth/api-guard.js';
import { correctSemenStock } from '../../../../../../../modules/portal/semen-stock-admin.service.js';

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireAdminApiActor(request);
  if (!auth.ok) return auth.response;
  const body = await request.json().catch(() => null);
  try {
    const result = await correctSemenStock({ id: auth.actor.id, role: String(auth.actor.role) }, (await ctx.params).id, body, request);
    return result.ok ? jsonOk(result.value) : jsonError(result.code, result.message, result.status);
  } catch (error) {
    if (error instanceof Error && (error as Error & { code?: string }).code === 'STOCK_CONFLICT') return jsonError('STOCK_CONFLICT', 'Stock cannot fall below reserved quantity.', 409);
    throw error;
  }
}
