import { getPrisma } from '../../shared/database/prisma.js';

/**
 * The app picks an UPAZILA from the location master, while a listing points at `Area`.
 * Areas made by "sync from locations" carry the slug `loc-<level>-<locationId>`, so that slug is the bridge.
 * A listing never keeps the seller's own GPS point: only the middle of the upazila, so buyers cannot trace a farm.
 */
export type HaatPlace = { areaId: string; lat: number | null; lng: number | null };

export type HaatAreaOption = {
  id: string;
  nameBn: string;
  nameEn: string;
  districtBn: string;
  districtEn: string;
};

const num = (v: unknown): number | null => (v == null ? null : Number(v));

export async function searchUpazilas(term: string): Promise<HaatAreaOption[]> {
  const contains = { contains: term, mode: 'insensitive' as const };
  const names = [{ name: contains }, { nameBn: contains }, { nameEn: contains }];
  const rows = await getPrisma().upazila.findMany({
    where: { isActive: true, OR: [...names, { district: { OR: names } }] },
    include: { district: true },
    orderBy: [{ districtId: 'asc' }, { name: 'asc' }],
    take: 40,
  });
  return rows.map((u) => ({
    id: u.id,
    nameBn: u.nameBn ?? u.name,
    nameEn: u.nameEn ?? u.name,
    districtBn: u.district.nameBn ?? u.district.name,
    districtEn: u.district.nameEn ?? u.district.name,
  }));
}

async function centreOf(upazilaId: string): Promise<{ lat: number | null; lng: number | null }> {
  const db = getPrisma();
  const upazila = await db.upazila.findUnique({ where: { id: upazilaId }, include: { district: true } });
  if (!upazila) return { lat: null, lng: null };
  if (upazila.latitude != null && upazila.longitude != null) {
    return { lat: num(upazila.latitude), lng: num(upazila.longitude) };
  }
  const unions = await db.union.aggregate({
    where: { upazilaId, latitude: { not: null }, longitude: { not: null } },
    _avg: { latitude: true, longitude: true },
  });
  if (unions._avg.latitude != null && unions._avg.longitude != null) {
    return { lat: num(unions._avg.latitude), lng: num(unions._avg.longitude) };
  }
  return { lat: num(upazila.district.latitude), lng: num(upazila.district.longitude) };
}

/** Accepts an upazila id, a union id (older app builds) or an existing area id. Null = not a known place. */
export async function resolveHaatPlace(id: string): Promise<HaatPlace | null> {
  const db = getPrisma();
  let upazila = await db.upazila.findUnique({ where: { id }, include: { district: true } });
  if (!upazila) {
    const union = await db.union.findUnique({ where: { id }, select: { upazilaId: true } });
    if (union) upazila = await db.upazila.findUnique({ where: { id: union.upazilaId }, include: { district: true } });
  }
  if (upazila) {
    const slug = `loc-upz-${upazila.id.toLowerCase()}`;
    const { district } = upazila;
    // `isActive: false`: a new row must not switch on doctor service for that place; the area sync keeps it as is.
    const parent = await db.area.upsert({
      where: { slug: `loc-dis-${district.id.toLowerCase()}` },
      update: {},
      create: {
        slug: `loc-dis-${district.id.toLowerCase()}`,
        type: 'DISTRICT',
        name: district.nameEn ?? district.name,
        nameBn: district.nameBn ?? district.name,
        code: district.code,
        isActive: false,
      },
      select: { id: true },
    });
    const area = await db.area.upsert({
      where: { slug },
      update: { parentId: parent.id },
      create: {
        slug,
        type: 'UPAZILA',
        name: upazila.nameEn ?? upazila.name,
        nameBn: upazila.nameBn ?? upazila.name,
        code: upazila.code,
        parentId: parent.id,
        isActive: false,
      },
      select: { id: true },
    });
    return { areaId: area.id, ...(await centreOf(upazila.id)) };
  }

  const area = await db.area.findUnique({ where: { id }, select: { id: true, slug: true } });
  if (!area) return null;
  const locationId = /^loc-upz-(.+)$/.exec(area.slug)?.[1];
  return { areaId: area.id, ...(locationId ? await centreOf(locationId) : { lat: null, lng: null }) };
}

type AreaRow = { name: string; nameBn: string | null; parent: { name: string; nameBn: string | null } | null } | null;
export const areaSelect = { select: { name: true, nameBn: true, parent: { select: { name: true, nameBn: true } } } } as const;

/** "কোটালীপাড়া, গোপালগঞ্জ" */
export function areaLabel(area: AreaRow): { name: string; nameBn: string } | null {
  if (!area) return null;
  const join = (...parts: Array<string | null | undefined>) => parts.filter(Boolean).join(', ');
  return {
    name: join(area.name, area.parent?.name),
    nameBn: join(area.nameBn ?? area.name, area.parent ? (area.parent.nameBn ?? area.parent.name) : null),
  };
}
