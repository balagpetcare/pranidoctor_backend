import { getPrisma } from '../../shared/database/prisma.js';
import { haversineKm, validLatLng } from './geo.rules.js';

export const MAX_DOCTOR_RADIUS_KM = 50;

export function withinDoctorRadius(
  base: { latitude: number; longitude: number; radiusKm: number },
  lat: unknown, lng: unknown,
): boolean {
  if (!validLatLng(lat, lng) || !validLatLng(base.latitude, base.longitude) ||
      !Number.isFinite(base.radiusKm) || base.radiusKm <= 0 || base.radiusKm > 100) return false;
  return haversineKm({ lat: base.latitude, lng: base.longitude }, { lat, lng: lng as number }) <= Math.min(base.radiusKm, MAX_DOCTOR_RADIUS_KM);
}

/** Internal distances are used for ordering and never returned to customers. */
export async function doctorDistancesWithinRadius(ids: string[], lat: unknown, lng: unknown, areaIds?: string[]): Promise<Map<string, number>> {
  if (!ids.length || !validLatLng(lat, lng)) return new Map();
  const bases = await getPrisma().doctorServiceBase.findMany({
    where: { doctorProfileId: { in: ids }, status: 'ACTIVE' },
    select: { doctorProfileId: true, areaId: true, latitude: true, longitude: true, radiusKm: true },
  });
  const districtScoped = new Set(bases.filter((b) => b.areaId != null).map((b) => b.doctorProfileId));
  const eligible = bases.filter((b) => b.areaId
    ? Boolean(areaIds?.includes(b.areaId))
    : !districtScoped.has(b.doctorProfileId));
  const distances = new Map<string, number>();
  for (const base of eligible) {
    if (!withinDoctorRadius(base, lat, lng)) continue;
    const distance = haversineKm({ lat: base.latitude, lng: base.longitude }, { lat, lng: lng as number });
    distances.set(base.doctorProfileId, Math.min(distances.get(base.doctorProfileId) ?? Infinity, distance));
  }
  return distances;
}

export async function doctorWithinRadius(id: string, lat: unknown, lng: unknown, areaIds?: string[]): Promise<boolean> {
  return (await doctorDistancesWithinRadius([id], lat, lng, areaIds)).has(id);
}
