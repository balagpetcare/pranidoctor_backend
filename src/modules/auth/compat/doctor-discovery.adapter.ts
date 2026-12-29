import { z } from 'zod';
import { jsonError, jsonOk } from '../../../legacy/web/lib/api-response.js';
import { BOOKING_SPECIES } from '../../service-flow/policy.rules.js';
import { DISCOVERY_MODES, discoverDoctorProviders, discoverDoctorServices } from '../../service-flow/doctor-discovery.service.js';

const querySchema = z.object({ species: z.enum(BOOKING_SPECIES), mode: z.enum(DISCOVERY_MODES),
  lat: z.number().finite().min(-90).max(90).optional(), lng: z.number().finite().min(-180).max(180).optional(),
  areaId: z.string().min(1).max(64).optional(), catalogId: z.string().min(1).max(64).optional() });
const providerQuerySchema = z.object({
  view: z.literal('PROVIDERS'), species: z.enum(BOOKING_SPECIES),
  lat: z.number().finite().min(-90).max(90).optional(), lng: z.number().finite().min(-180).max(180).optional(),
  areaId: z.string().min(1).max(64).optional(),
}).strict().refine(v => (v.areaId == null && v.lat == null && v.lng == null) ||
  (v.areaId != null && v.lat != null && v.lng != null), 'সেবার অবস্থান সম্পূর্ণ দিন।');

export async function handleDoctorDiscovery(request: Request): Promise<Response> {
  const raw: unknown = request.method === 'POST' ? await request.json().catch(() => null) : Object.fromEntries(new URL(request.url).searchParams);
  if (request.method === 'POST' && raw && typeof raw === 'object' && 'view' in raw) {
    const providers = providerQuerySchema.safeParse(raw);
    if (!providers.success) return jsonError('VALIDATION_ERROR', 'সেবার অবস্থান বা প্রাণীর ধরন সঠিক নয়।', 422);
    const { species, areaId, lat, lng } = providers.data;
    return jsonOk(await discoverDoctorProviders(species, areaId, lat, lng));
  }
  const query = querySchema.safeParse(raw);
  if (!query.success) return jsonError('VALIDATION_ERROR', 'সেবা বা প্রাণীর ধরন সঠিক নয়।', 422);
  const result = await discoverDoctorServices(query.data.species, query.data.mode, query.data.areaId, query.data.catalogId, query.data.lat, query.data.lng);
  return jsonOk(result);
}
