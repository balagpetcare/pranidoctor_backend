import { jsonOk } from '@/lib/api-response';
import { registryErrorResponse } from '@/lib/animal-registry/http';
import { animalMovementHistory } from '@/lib/animal-registry/service';
import { requireMobileCustomer } from '@/lib/mobile-auth/guard';

export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  try {
    return jsonOk({ events: await animalMovementHistory(auth.ctx.customerProfileId, (await ctx.params).id) });
  } catch (error) { return registryErrorResponse(error, 'Could not load movement history'); }
}
