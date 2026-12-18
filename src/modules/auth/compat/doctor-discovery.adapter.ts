import { z } from 'zod';
import { jsonError, jsonOk } from '../../../legacy/web/lib/api-response.js';
import { requireMobileCustomer } from '../../../legacy/web/lib/mobile-auth/guard.js';
import { BOOKING_SPECIES } from '../../service-flow/policy.rules.js';
import { DISCOVERY_MODES, discoverDoctorServices } from '../../service-flow/doctor-discovery.service.js';

const querySchema = z.object({ species: z.enum(BOOKING_SPECIES), mode: z.enum(DISCOVERY_MODES),
  lat: z.number().finite().min(-90).max(90).optional(), lng: z.number().finite().min(-180).max(180).optional(),
  areaId: z.string().min(1).max(64).optional(), catalogId: z.string().min(1).max(64).optional() });

export async function handleDoctorDiscovery(request: Request): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const raw: unknown = request.method === 'POST' ? await request.json().catch(() => null) : Object.fromEntries(new URL(request.url).searchParams);
  const query = querySchema.safeParse(raw);
  if (!query.success) return jsonError('VALIDATION_ERROR', 'সেবা বা প্রাণীর ধরন সঠিক নয়।', 422);
  const result = await discoverDoctorServices(query.data.species, query.data.mode, query.data.areaId, query.data.catalogId, query.data.lat, query.data.lng);
  return jsonOk(result);
}
