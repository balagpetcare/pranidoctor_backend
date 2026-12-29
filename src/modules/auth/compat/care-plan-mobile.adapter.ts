/**
 * HTTP adapter for the app-side new-animal rule.
 *   GET /api/mobile/care-plan/new-animal?animalId=…  the five-step timeline
 *
 * The app renders the labels; this returns the codes, the dates and the wait
 * days that the admin policy sets.
 */
import { jsonError, jsonOk } from '../../../legacy/web/lib/api-response.js';
import { requireMobileCustomer } from '../../../legacy/web/lib/mobile-auth/guard.js';
import { getNewAnimalCare } from '../../care-plan/new-animal.care.service.js';

export async function handleNewAnimalCare(request: Request): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const animalId = new URL(request.url).searchParams.get('animalId') ?? '';
  if (!animalId) return jsonError('VALIDATION_ERROR', 'প্রাণীর আইডি দিন', 422);
  const view = await getNewAnimalCare(auth.ctx.customerProfileId, animalId);
  if (!view.ok) return jsonError(view.code, view.message, view.httpStatus);
  return jsonOk({
    animalId: view.animalId,
    animalLabel: view.animalLabel,
    policy: view.policy,
    timeline: view.timeline,
  });
}
