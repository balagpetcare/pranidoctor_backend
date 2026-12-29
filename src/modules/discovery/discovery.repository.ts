import { Prisma } from '../../generated/prisma/index.js';
import { getPrisma } from '../../shared/database/prisma.js';

import type { AreaContext } from './discovery.areas.js';
import { HOME_VISIT_CATEGORY_SLUGS } from './discovery.constants.js';
import type { ProviderRow } from './discovery.mapper.js';
import type { ProviderFilters, ProviderKindName, ProviderSort } from './discovery.types.js';
import { listingGate } from '../partner-packages/partner-package.visibility.js';
import { getPolicy } from '../service-flow/settings.service.js';

/**
 * Every identifier below is a compile-time constant. User input only ever reaches the database
 * as bound parameters (Prisma.sql tagged templates) — never concatenated into SQL text.
 */
interface KindSpec {
  table: Prisma.Sql;
  areaTable: Prisma.Sql;
  fk: Prisma.Sql;
  columns: Prisma.Sql;
  extraWhere: Prisma.Sql;
}

const homeSlugs = [...HOME_VISIT_CATEGORY_SLUGS];

export function specFor(kind: ProviderKindName): KindSpec {
  switch (kind) {
    case 'DOCTOR':
      return {
        table: Prisma.raw('"DoctorProfile"'),
        areaTable: Prisma.raw('"DoctorProfileArea"'),
        fk: Prisma.raw('"doctorId"'),
        extraWhere: Prisma.sql`TRUE`,
        columns: Prisma.sql`
          d."displayName" AS name,
          COALESCE(NULLIF(d.degree, ''), d.specialization) AS subtitle,
          d."profilePhotoUrl" AS photo,
          d."licenseNumber" AS reg_no,
          (d."verifiedAt" IS NOT NULL) AS verified,
          d."experienceYears" AS exp,
          d."ratingAvg"::float8 AS rating_avg,
          d."ratingCount"::int AS rating_count,
          -- Fees come only from active, approved, visible per-animal offerings (never the generic profile fee).
          (SELECT MIN(o."priceBdt")::float8 FROM "ProviderServiceOffering" o
            WHERE o.kind = 'DOCTOR' AND o."providerId" = d.id AND o.mode = 'HOME_VISIT'
              AND o."isActive" = TRUE AND o."adminHidden" = FALSE AND o.approval = 'APPROVED'
              AND o."priceBdt" > 0) AS fee_visit,
          (SELECT MIN(o."priceBdt")::float8 FROM "ProviderServiceOffering" o
            WHERE o.kind = 'DOCTOR' AND o."providerId" = d.id AND o.mode = 'EMERGENCY_CALL'
              AND o."isActive" = TRUE AND o."adminHidden" = FALSE AND o.approval = 'APPROVED'
              AND o."priceBdt" > 0) AS fee_emergency,
          (SELECT MIN(o."priceBdt")::float8 FROM "ProviderServiceOffering" o
            WHERE o.kind = 'DOCTOR' AND o."providerId" = d.id AND o.mode = 'ONLINE_CONSULTATION'
              AND o."isActive" = TRUE AND o."adminHidden" = FALSE AND o.approval = 'APPROVED'
              AND o."priceBdt" > 0) AS fee_online,
          NULL::float8 AS fee_service,
          d."acceptsEmergency" AS accepts_emergency,
          d."acceptsOnlineConsultation" AS accepts_online,
          EXISTS (
            SELECT 1 FROM "DoctorProfileServiceCategory" dc
            JOIN "ServiceCategory" sc ON sc.id = dc."serviceCategoryId"
            WHERE dc."doctorId" = d.id AND sc.slug = ANY(${homeSlugs}::text[])
          ) AS accepts_home_visit,
          d."speciesFocus" AS tags,
          d.bio AS bio`,
      };
    case 'AI_TECHNICIAN':
      return {
        table: Prisma.raw('"AiTechnicianProfile"'),
        areaTable: Prisma.raw('"AiTechnicianProfileArea"'),
        fk: Prisma.raw('"aiTechnicianId"'),
        extraWhere: Prisma.sql`d.status::text IN ('APPROVED', 'PUBLISHED')`,
        columns: Prisma.sql`
          d."displayName" AS name,
          d.certification AS subtitle,
          NULL::text AS photo,
          d."certificateNumber" AS reg_no,
          (d."verifiedAt" IS NOT NULL) AS verified,
          d."experienceYears" AS exp,
          d."ratingAvg"::float8 AS rating_avg,
          d."ratingCount"::int AS rating_count,
          NULL::float8 AS fee_visit,
          NULL::float8 AS fee_emergency,
          NULL::float8 AS fee_online,
          d."serviceFeeBdt"::float8 AS fee_service,
          d."acceptsEmergency" AS accepts_emergency,
          FALSE AS accepts_online,
          TRUE AS accepts_home_visit,
          CASE WHEN jsonb_typeof(d."metadataJson"->'livestockFocus') = 'array'
               THEN ARRAY(SELECT jsonb_array_elements_text(d."metadataJson"->'livestockFocus'))
               ELSE ARRAY[]::text[] END AS tags,
          d.bio AS bio`,
      };
    case 'HEALTH_WORKER':
      return {
        table: Prisma.raw('"HealthWorkerProfile"'),
        areaTable: Prisma.raw('"HealthWorkerProfileArea"'),
        fk: Prisma.raw('"healthWorkerId"'),
        extraWhere: Prisma.sql`TRUE`,
        columns: Prisma.sql`
          d."displayName" AS name,
          d.certification AS subtitle,
          d."profilePhotoUrl" AS photo,
          NULL::text AS reg_no,
          (d."verifiedAt" IS NOT NULL) AS verified,
          d."experienceYears" AS exp,
          d."ratingAvg"::float8 AS rating_avg,
          d."ratingCount"::int AS rating_count,
          NULL::float8 AS fee_visit,
          NULL::float8 AS fee_emergency,
          NULL::float8 AS fee_online,
          d."serviceFeeBdt"::float8 AS fee_service,
          FALSE AS accepts_emergency,
          FALSE AS accepts_online,
          d."acceptsHomeVisit" AS accepts_home_visit,
          CASE WHEN jsonb_typeof(d."servicesJson"->'services') = 'array'
               THEN ARRAY(
                 SELECT CASE WHEN jsonb_typeof(s.value) = 'string' THEN s.value #>> '{}'
                             WHEN jsonb_typeof(s.value) = 'object' AND s.value->>'active' IS DISTINCT FROM 'false' THEN s.value->>'name' END
                 FROM jsonb_array_elements(d."servicesJson"->'services') AS s(value)
                 WHERE jsonb_typeof(s.value) = 'string'
                    OR (jsonb_typeof(s.value) = 'object' AND s.value->>'active' IS DISTINCT FROM 'false' AND s.value->>'name' IS NOT NULL)
               )
               ELSE ARRAY[]::text[] END AS tags,
          d.bio AS bio`,
      };
  }
}

const SORTS: Record<ProviderSort, Prisma.Sql> = {
  recommended: Prisma.sql`t.is_online DESC, t.match_rank ASC NULLS LAST, t.rating_avg DESC, t.rating_count DESC, t.id ASC`,
  rating: Prisma.sql`t.rating_avg DESC, t.rating_count DESC, t.match_rank ASC NULLS LAST, t.id ASC`,
  fee_low: Prisma.sql`COALESCE(t.fee_visit, t.fee_service, t.fee_online) ASC NULLS LAST, t.match_rank ASC NULLS LAST, t.id ASC`,
  experience: Prisma.sql`t.exp DESC NULLS LAST, t.match_rank ASC NULLS LAST, t.id ASC`,
};

interface BaseOptions {
  kind: ProviderKindName;
  area: AreaContext | null;
  /** true → only providers covering the area; false → rank only (detail view). */
  restrictToArea: boolean;
  idFilter?: string;
}

/** `gate` is the package rule from `listingGate`; every list passes it, a direct profile link does not. */
export function baseQuery(opts: BaseOptions, staleSec: number, gate: Prisma.Sql = Prisma.empty): Prisma.Sql {
  const spec = specFor(opts.kind);
  const kindLiteral = opts.kind; // one of three constants (validated by zod enum upstream)

  const rank = opts.area
    ? Prisma.sql`(
        SELECT MIN(CASE WHEN a."areaId" = ANY(${opts.area.exactIds}::text[]) THEN 0
                        ELSE array_position(${opts.area.ancestorIds}::text[], a."areaId") END)
        FROM ${spec.areaTable} a
        WHERE a.${spec.fk} = d.id AND a."areaId" = ANY(${opts.area.scopeIds}::text[])
      )`
    : Prisma.sql`0`;

  const areaFilter =
    opts.area && opts.restrictToArea
      ? Prisma.sql`AND d.id IN (
          SELECT a.${spec.fk} FROM ${spec.areaTable} a WHERE a."areaId" = ANY(${opts.area.scopeIds}::text[])
        )`
      : Prisma.empty;

  const idFilter = opts.idFilter ? Prisma.sql`AND d.id = ${opts.idFilter}` : Prisma.empty;

  return Prisma.sql`
    SELECT
      d.id AS id,
      ${spec.columns},
      COALESCE((
        SELECT p."adminOnlineAllowed" AND p."isOnline" AND p."lastSeenAt" > now() - make_interval(secs => ${staleSec})
        FROM "ProviderPresence" p
        WHERE p.kind = ${kindLiteral}::"ProviderKind" AND p."providerId" = d.id
      ), false) AS is_online,
      ${rank}::int AS match_rank,
      NULL::float8 AS map_lat,
      NULL::float8 AS map_lng
    FROM ${spec.table} d
    WHERE d."providerStatus" = 'ACTIVE'
      AND ${spec.extraWhere}
      ${areaFilter}
      ${gate}
      ${idFilter}`;
}

function filterConditions(filters: ProviderFilters, includeOnline: boolean): Prisma.Sql {
  const conds: Prisma.Sql[] = [];
  if (filters.species) conds.push(Prisma.sql`${filters.species} = ANY(t.tags)`);
  if (filters.emergencyOnly) conds.push(Prisma.sql`t.accepts_emergency = true`);
  if (filters.homeVisitOnly) conds.push(Prisma.sql`t.accepts_home_visit = true`);
  if (includeOnline && filters.onlineOnly) conds.push(Prisma.sql`t.is_online = true`);
  return conds.length > 0 ? Prisma.join(conds, ' AND ') : Prisma.sql`TRUE`;
}

export interface ListArgs {
  filters: ProviderFilters;
  area: AreaContext | null;
  sort: ProviderSort;
  page: number;
  limit: number;
}

export class DiscoveryRepository {
  async listProviders(args: ListArgs): Promise<{ rows: ProviderRow[]; total: number }> {
    const prisma = getPrisma();
    const offset = (args.page - 1) * args.limit;
    const policy = await getPolicy();
    const staleSec = policy.heartbeatStaleSec;
    const base = baseQuery({ kind: args.filters.kind, area: args.area, restrictToArea: true }, staleSec, await listingGate(args.filters.kind));

    const rows = await prisma.$queryRaw<ProviderRow[]>(Prisma.sql`
      SELECT t.*, (COUNT(*) OVER())::int AS total
      FROM (${base}) t
      WHERE ${filterConditions(args.filters, true)}
      ORDER BY ${SORTS[args.sort]}
      LIMIT ${args.limit} OFFSET ${offset}`);

    const first = rows[0];
    return { rows, total: first?.total !== undefined && first.total !== null ? Number(first.total) : 0 };
  }

  async listNearbyProviders(args: ListArgs & { lat: number; lng: number; radiusKm: number; north?: number | undefined; south?: number | undefined; east?: number | undefined; west?: number | undefined }): Promise<{ rows: ProviderRow[]; total: number }> {
    const prisma = getPrisma();
    const offset = (args.page - 1) * args.limit;
    const policy = await getPolicy();
    const staleSec = policy.heartbeatStaleSec;
    const base = baseQuery({ kind: args.filters.kind, area: args.area, restrictToArea: true }, staleSec, await listingGate(args.filters.kind));
    const latDelta = args.radiusKm / 111;
    const lngDelta = args.radiusKm / Math.max(111 * Math.cos((args.lat * Math.PI) / 180), 1);
    const viewport = args.north !== undefined && args.south !== undefined && args.east !== undefined && args.west !== undefined;
    const bounds = viewport
      ? Prisma.sql`AND pp.lat BETWEEN ${args.south} AND ${args.north} AND pp.lng BETWEEN ${args.west} AND ${args.east}`
      : Prisma.sql`AND pp.lat BETWEEN ${args.lat - latDelta} AND ${args.lat + latDelta}
        AND pp.lng BETWEEN ${args.lng - lngDelta} AND ${args.lng + lngDelta}`;
    const rows = await prisma.$queryRaw<ProviderRow[]>(Prisma.sql`
      SELECT t.*, pp.lat AS map_lat, pp.lng AS map_lng, (COUNT(*) OVER())::int AS total
      FROM (${base}) t
      JOIN "ProviderPresence" pp ON pp.kind = ${args.filters.kind}::"ProviderKind" AND pp."providerId" = t.id
      WHERE ${filterConditions(args.filters, true)}
        AND pp.lat IS NOT NULL AND pp.lng IS NOT NULL
        AND pp."locationSharingConsentAt" IS NOT NULL
        ${bounds}
        AND (6371 * 2 * asin(least(1, sqrt(
          power(sin(radians(pp.lat - ${args.lat}) / 2), 2) +
          cos(radians(${args.lat})) * cos(radians(pp.lat)) * power(sin(radians(pp.lng - ${args.lng}) / 2), 2)
        )))) <= ${args.radiusKm}
      ORDER BY (6371 * 2 * asin(least(1, sqrt(
        power(sin(radians(pp.lat - ${args.lat}) / 2), 2) +
        cos(radians(${args.lat})) * cos(radians(pp.lat)) * power(sin(radians(pp.lng - ${args.lng}) / 2), 2)
      )))), t.id ASC
      LIMIT ${args.limit} OFFSET ${offset}`);
    const first = rows[0];
    return { rows, total: first?.total != null ? Number(first.total) : 0 };
  }


  async countProviders(
    filters: ProviderFilters,
    area: AreaContext | null,
  ): Promise<{ total: number; online: number }> {
    const prisma = getPrisma();
    const policy = await getPolicy();
    const staleSec = policy.heartbeatStaleSec;
    const base = baseQuery({ kind: filters.kind, area, restrictToArea: true }, staleSec, await listingGate(filters.kind));
    const result = await prisma.$queryRaw<Array<{ total: number; online: number }>>(Prisma.sql`
      SELECT COUNT(*)::int AS total, (COUNT(*) FILTER (WHERE t.is_online))::int AS online
      FROM (${base}) t
      WHERE ${filterConditions(filters, false)}`);
    return result[0] ?? { total: 0, online: 0 };
  }

  async findProvider(
    kind: ProviderKindName,
    id: string,
    area: AreaContext | null,
  ): Promise<ProviderRow | null> {
    const prisma = getPrisma();
    const policy = await getPolicy();
    const base = baseQuery({ kind, area, restrictToArea: false, idFilter: id }, policy.heartbeatStaleSec);
    const rows = await prisma.$queryRaw<ProviderRow[]>(Prisma.sql`SELECT t.* FROM (${base}) t LIMIT 1`);
    return rows[0] ?? null;
  }

  async coverageAreas(
    kind: ProviderKindName,
    id: string,
  ): Promise<Array<{ id: string; name: string; nameBn: string | null; type: string }>> {
    const prisma = getPrisma();
    const spec = specFor(kind);
    return prisma.$queryRaw(Prisma.sql`
      SELECT ar.id, ar.name, ar."nameBn", ar.type::text AS type
      FROM ${spec.areaTable} a
      JOIN "Area" ar ON ar.id = a."areaId"
      WHERE a.${spec.fk} = ${id} AND ar."isActive" = true
      ORDER BY a.priority ASC NULLS LAST, ar.name ASC
      LIMIT 20`);
  }

  /** Resolve the provider profiles owned by a user (a user may hold more than one). */
  async profilesForUser(userId: string): Promise<Array<{ kind: ProviderKindName; id: string; active: boolean }>> {
    const prisma = getPrisma();
    const [doctor, tech, worker] = await Promise.all([
      prisma.doctorProfile.findUnique({ where: { userId }, select: { id: true, providerStatus: true } }),
      prisma.aiTechnicianProfile.findUnique({ where: { userId }, select: { id: true, providerStatus: true } }),
      prisma.healthWorkerProfile.findUnique({ where: { userId }, select: { id: true, providerStatus: true } }),
    ]);
    const out: Array<{ kind: ProviderKindName; id: string; active: boolean }> = [];
    if (doctor) out.push({ kind: 'DOCTOR', id: doctor.id, active: doctor.providerStatus === 'ACTIVE' });
    if (tech) out.push({ kind: 'AI_TECHNICIAN', id: tech.id, active: tech.providerStatus === 'ACTIVE' });
    if (worker) out.push({ kind: 'HEALTH_WORKER', id: worker.id, active: worker.providerStatus === 'ACTIVE' });
    return out;
  }

  async upsertPresence(kind: ProviderKindName, providerId: string, isOnline: boolean): Promise<void> {
    const prisma = getPrisma();
    await prisma.providerPresence.upsert({
      where: { kind_providerId: { kind, providerId } },
      create: { kind, providerId, isOnline, lastSeenAt: new Date() },
      update: { isOnline, lastSeenAt: new Date() },
    });
  }
}
