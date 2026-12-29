import { z } from 'zod';
import { jsonError, jsonOk } from '../../../legacy/web/lib/api-response.js';
import { requireMobileCustomer } from '../../../legacy/web/lib/mobile-auth/guard.js';
import { getPrisma } from '../../../shared/database/prisma.js';
import { discoverDoctorServices } from '../../service-flow/doctor-discovery.service.js';

const locationQuery = z.object({
  level: z.enum(['DISTRICT', 'UPAZILA', 'UNION']),
  parentId: z.string().min(1).max(64).optional(),
}).strict().refine(v => v.level === 'DISTRICT' ? !v.parentId : !!v.parentId);
const previewQuery = z.object({
  species: z.enum(['cow', 'goat', 'hen', 'duck']),
  areaId: z.string().min(1).max(64),
}).strict();

export async function handleFarmDiscoveryLocations(request: Request): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const query = locationQuery.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!query.success) return jsonError('VALIDATION_ERROR', 'এলাকার ধরন সঠিক নয়।', 422);
  const { level, parentId } = query.data;
  const db = getPrisma();
  if (parentId) {
    const parent = await db.area.findFirst({ where: {
      id: parentId, isActive: true, type: level === 'UPAZILA' ? 'DISTRICT' : 'UPAZILA',
    }, select: { id: true } });
    if (!parent) return jsonError('INVALID_AREA', 'নির্বাচিত এলাকা পাওয়া যায়নি।', 422);
  }
  const items = await db.area.findMany({
    where: { type: level, isActive: true, ...(parentId ? { parentId } : {}) },
    select: { id: true, name: true, nameBn: true },
    orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }, { id: 'asc' }],
  });
  return jsonOk({ items });
}

export async function handleFarmAreaPreview(request: Request): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const query = previewQuery.safeParse(await request.json().catch(() => null));
  if (!query.success) return jsonError('VALIDATION_ERROR', 'প্রাণী বা এলাকা সঠিক নয়।', 422);
  const { species, areaId } = query.data;
  const union = await getPrisma().area.findFirst({
    where: { id: areaId, type: 'UNION', isActive: true }, select: { id: true },
  });
  if (!union) return jsonError('INVALID_AREA', 'নির্বাচিত ইউনিয়ন পাওয়া যায়নি।', 422);
  const result = await discoverDoctorServices(species, 'HOME_VISIT', areaId, undefined, undefined, undefined, true);
  return jsonOk({ ...result, locationPrecision: 'AREA' });
}
