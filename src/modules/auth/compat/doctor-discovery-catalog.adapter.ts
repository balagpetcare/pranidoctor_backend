import { z } from 'zod';
import { jsonError, jsonOk } from '../../../legacy/web/lib/api-response.js';
import { requireMobileCustomer } from '../../../legacy/web/lib/mobile-auth/guard.js';
import { BOOKING_SPECIES } from '../../service-flow/policy.rules.js';
import { DISCOVERY_MODES, discoverDoctorCatalog } from '../../service-flow/doctor-discovery.service.js';

export async function handleDiscoveryCatalog(request: Request): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const query = z.object({ species: z.enum(BOOKING_SPECIES), mode: z.enum(DISCOVERY_MODES) })
    .safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!query.success) return jsonError('VALIDATION_ERROR', 'সেবা বা প্রাণীর ধরন সঠিক নয়।', 422);
  return jsonOk({ items: await discoverDoctorCatalog(query.data.species, query.data.mode) });
}
