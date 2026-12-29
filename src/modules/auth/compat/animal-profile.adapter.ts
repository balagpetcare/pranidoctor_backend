import { requireMobileCustomer } from '../../../legacy/web/lib/mobile-auth/guard.js';
import { jsonError, jsonOk } from '../../../legacy/web/lib/api-response.js';
import { animalProfile } from '../../farm-ops/animal-profile.service.js';

type Context = { params: Promise<Record<string, string>> };

export async function handleAnimalProfile(request: Request, ctx: Context) {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const p = await ctx.params;
  const animalId = p.animalId ?? p.id;
  if (!animalId) return jsonError('VALIDATION_ERROR', 'তথ্য সঠিক নয়।', 422);
  const r = await animalProfile(auth.ctx.customerProfileId, animalId, p.animalId ? p.id : undefined);
  return r.ok ? jsonOk(r.data) : jsonError(r.code, r.message, r.httpStatus);
}
