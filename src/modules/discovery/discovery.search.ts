import { Prisma } from '../../generated/prisma/index.js';
import { getPrisma } from '../../shared/database/prisma.js';
import { getPolicy } from '../service-flow/settings.service.js';

import type { AreaContext } from './discovery.areas.js';
import { mapProviderRow, type ProviderRow } from './discovery.mapper.js';
import {
  rankLateralSql,
  rankPartsSql,
  rankScoreForRkSql,
  rankSelectSql,
  type RankParts,
} from './discovery.ranking.js';
import { baseQuery, specFor } from './discovery.repository.js';
import { listingGate } from '../partner-packages/partner-package.visibility.js';
import type {
  ProviderCard,
  ProviderKindName,
  SearchSort,
  SpeciesGroup,
} from './discovery.types.js';

export interface SearchArgs {
  /** Kinds the screen can show. `counts` covers all of them. */
  kinds: ProviderKindName[];
  /** The kind chosen inside `kinds`; empty shows all of them. */
  kind?: ProviderKindName | undefined;
  q?: string | undefined;
  area: AreaContext | null;
  origin: { lat: number; lng: number } | null;
  /** Live positions are behind the nearby pilot flag; approved doctor service bases are not. */
  useLivePositions: boolean;
  radiusKm?: number | undefined;
  species?: SpeciesGroup | undefined;
  serviceCategoryId?: string | undefined;
  homeVisit?: boolean | undefined;
  emergency?: boolean | undefined;
  onlineConsultation?: boolean | undefined;
  availableNow?: boolean | undefined;
  minRating?: number | undefined;
  minExperience?: number | undefined;
  minFee?: number | undefined;
  maxFee?: number | undefined;
  sort: SearchSort;
  page: number;
  /** 0 returns the counts only (the "show N results" button of the filter page). */
  limit: number;
}

export interface SearchCard extends ProviderCard {
  specialization: string | null;
  /** Kilometres from the customer; only for a provider who shares a live position. */
  distanceKm: number | null;
  /** "Within N km". The only figure given for a private service base. */
  withinKm: number | null;
  areas: Array<{ name: string; nameBn: string | null }>;
  areaCount: number;
  /** Ranking score + components (design 3.4); present only for sort=recommended. */
  rank?: { score: number; parts: RankParts };
}

export interface SearchResult {
  items: SearchCard[];
  counts: Record<string, number>;
  page: number;
  limit: number;
  total: number;
  hasMore: boolean;
}

interface SearchRow extends ProviderRow {
  kind: ProviderKindName;
  live_km: number | null;
  distance_km: number | null;
  ranking_score?: number | string | null;
  ranking_parts?: RankParts | null;
}

const DISTANCE_BANDS_KM = [5, 10, 20, 30, 50, 100, 200, 500, 1000] as const;

/** A service base is private: customers get a band, never the distance itself. */
export function distanceBand(km: number | null): number | null {
  if (km === null || !Number.isFinite(km)) return null;
  return DISTANCE_BANDS_KM.find((band) => km <= band) ?? null;
}

/** `%`, `_` and `\` typed by a customer are plain characters, not wildcards. */
export function likePattern(q: string): string {
  return `%${q.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
}

function kilometres(
  origin: { lat: number; lng: number },
  lat: Prisma.Sql,
  lng: Prisma.Sql,
): Prisma.Sql {
  return Prisma.sql`(6371 * 2 * asin(least(1, sqrt(
    power(sin(radians(${lat} - ${origin.lat}::float8) / 2), 2) +
    cos(radians(${origin.lat}::float8)) * cos(radians(${lat})) *
      power(sin(radians(${lng} - ${origin.lng}::float8) / 2), 2)
  ))))`;
}

const FEE = Prisma.sql`COALESCE(m.fee_visit, m.fee_service, m.fee_online)`;

const ORDER: Record<SearchSort, Prisma.Sql> = {
  // Recommended: online first, then the composite ranking score (design 3.4),
  // then area rank and rating as deterministic tie-breakers.
  recommended: Prisma.sql`m.is_online DESC, m.ranking_score DESC NULLS LAST, m.match_rank ASC NULLS LAST, m.rating_avg DESC, m.distance_km ASC NULLS LAST`,
  distance: Prisma.sql`m.distance_km ASC NULLS LAST, m.match_rank ASC NULLS LAST, m.is_online DESC, m.rating_avg DESC`,
  rating: Prisma.sql`m.rating_avg DESC, m.rating_count DESC, m.distance_km ASC NULLS LAST`,
  experience: Prisma.sql`m.exp DESC NULLS LAST, m.rating_avg DESC, m.distance_km ASC NULLS LAST`,
  fee_low: Prisma.sql`${FEE} ASC NULLS LAST, m.rating_avg DESC, m.distance_km ASC NULLS LAST`,
  fee_high: Prisma.sql`${FEE} DESC NULLS LAST, m.rating_avg DESC, m.distance_km ASC NULLS LAST`,
  name: Prisma.sql`lower(m.name) ASC NULLS LAST`,
};

function conditions(args: SearchArgs): Prisma.Sql {
  const list: Prisma.Sql[] = [Prisma.sql`TRUE`];
  if (args.q) {
    const like = likePattern(args.q);
    list.push(Prisma.sql`(
      m.name ILIKE ${like} OR m.subtitle ILIKE ${like} OR m.reg_no ILIKE ${like}
      OR (m.kind = 'DOCTOR' AND EXISTS (
        SELECT 1 FROM "DoctorProfile" x WHERE x.id = m.id AND x.specialization ILIKE ${like}
      ))
    )`);
  }
  // Species and specialty exist for doctors only, so they never match another kind.
  if (args.species) {
    list.push(Prisma.sql`m.kind = 'DOCTOR' AND ${args.species} = ANY(m.tags)`);
  }
  if (args.serviceCategoryId) {
    list.push(Prisma.sql`m.kind = 'DOCTOR' AND EXISTS (
      SELECT 1 FROM "DoctorProfileServiceCategory" sc
      WHERE sc."doctorId" = m.id AND sc."serviceCategoryId" = ${args.serviceCategoryId}
    )`);
  }
  if (args.homeVisit) list.push(Prisma.sql`m.accepts_home_visit`);
  if (args.emergency) list.push(Prisma.sql`m.accepts_emergency`);
  if (args.onlineConsultation) list.push(Prisma.sql`m.accepts_online`);
  if (args.availableNow) list.push(Prisma.sql`m.is_online`);
  if (args.minRating !== undefined) {
    list.push(Prisma.sql`m.rating_avg >= ${args.minRating}::float8`);
  }
  if (args.minExperience !== undefined) {
    list.push(Prisma.sql`m.exp >= ${args.minExperience}::int`);
  }
  if (args.minFee !== undefined) list.push(Prisma.sql`${FEE} >= ${args.minFee}::float8`);
  if (args.maxFee !== undefined) list.push(Prisma.sql`${FEE} <= ${args.maxFee}::float8`);
  if (args.radiusKm !== undefined && args.origin) {
    list.push(Prisma.sql`m.distance_km <= ${args.radiusKm}::float8`);
  }
  return Prisma.join(list, ' AND ');
}

/** One statement, whatever the size of the directory: filter, count, sort and page in the database. */
export function searchStatement(
  args: SearchArgs,
  staleSec: number,
  gates: ReadonlyMap<ProviderKindName, Prisma.Sql> = new Map(),
): Prisma.Sql {
  const providers = Prisma.join(
    args.kinds.map(
      (kind) => Prisma.sql`SELECT ${kind}::text AS kind, b.* FROM (
        ${baseQuery({ kind, area: args.area, restrictToArea: true }, staleSec, gates.get(kind))}
      ) b`,
    ),
    ' UNION ALL ',
  );

  // Joined, not looked up row by row: each distance is worked out once per provider.
  const live =
    args.origin && args.useLivePositions
      ? Prisma.sql`LEFT JOIN (
          SELECT pp.kind::text AS kind, pp."providerId" AS id,
            ${kilometres(args.origin, Prisma.sql`pp.lat`, Prisma.sql`pp.lng`)} AS km
          FROM "ProviderPresence" pp
          WHERE pp."locationSharingConsentAt" IS NOT NULL
            AND pp.lat IS NOT NULL AND pp.lng IS NOT NULL
        ) live ON live.kind = u.kind AND live.id = u.id`
      : Prisma.sql`LEFT JOIN (SELECT NULL::text AS id, NULL::float8 AS km) live ON FALSE`;
  const base =
    args.origin && args.kinds.includes('DOCTOR')
      ? Prisma.sql`LEFT JOIN (
          SELECT sb."doctorProfileId" AS id,
            MIN(${kilometres(args.origin, Prisma.sql`sb.latitude`, Prisma.sql`sb.longitude`)}) AS km
          FROM "DoctorServiceBase" sb
          WHERE sb.status = 'ACTIVE'
          GROUP BY sb."doctorProfileId"
        ) base ON u.kind = 'DOCTOR' AND base.id = u.id`
      : Prisma.sql`LEFT JOIN (SELECT NULL::text AS id, NULL::float8 AS km) base ON FALSE`;

  const chosen = args.kind ? Prisma.sql`WHERE m.kind = ${args.kind}` : Prisma.empty;

  return Prisma.sql`
    WITH placed AS (
      SELECT u.kind, u.id, u.name, u.subtitle, u.photo, u.reg_no, u.verified, u.exp,
        u.rating_avg, u.rating_count, u.fee_visit, u.fee_emergency, u.fee_online, u.fee_service,
        u.accepts_emergency, u.accepts_online,
        (u.accepts_home_visit OR (u.kind = 'DOCTOR' AND u.fee_visit IS NOT NULL)) AS accepts_home_visit,
        u.tags, u.is_online, u.match_rank,
        live.km AS live_km, COALESCE(live.km, base.km) AS distance_km,
        ${rankSelectSql()},
        ${rankScoreForRkSql()} AS ranking_score
      FROM (${providers}) u
      ${live}
      ${base}
      ${rankLateralSql('u', args.species)}
    ),
    matched AS MATERIALIZED (
      SELECT m.* FROM placed m WHERE ${conditions(args)}
    )
    SELECT
      (
        SELECT COALESCE(json_object_agg(c.kind, c.n), '{}'::json)
        FROM (SELECT kind, COUNT(*)::int AS n FROM matched GROUP BY kind) c
      ) AS counts,
      (
        SELECT COALESCE(json_agg(p ORDER BY p.position), '[]'::json)
        FROM (
          SELECT m.*, ${rankPartsSql('m')} AS ranking_parts,
            ROW_NUMBER() OVER (ORDER BY ${ORDER[args.sort]}, m.id ASC) AS position
          FROM matched m
          ${chosen}
          ORDER BY position
          LIMIT ${args.limit}::int OFFSET ${(args.page - 1) * args.limit}::int
        ) p
      ) AS rows`;
}

interface Extras {
  specialization: string | null;
  areas: Array<{ name: string; nameBn: string | null }>;
  areaCount: number;
}

/** Area names and the specialty, for the rows of one page only. */
async function extrasFor(rows: SearchRow[]): Promise<Map<string, Extras>> {
  const prisma = getPrisma();
  const kinds = [...new Set(rows.map((row) => row.kind))];
  const out = new Map<string, Extras>();
  await Promise.all(
    kinds.map(async (kind) => {
      const ids = rows.filter((row) => row.kind === kind).map((row) => row.id);
      const spec = specFor(kind);
      const specialization =
        kind === 'DOCTOR' ? Prisma.sql`d.specialization` : Prisma.sql`NULL::text`;
      const found = await prisma.$queryRaw<
        Array<{ id: string; specialization: string | null; areas: Extras['areas'] | null }>
      >(Prisma.sql`
        SELECT d.id, ${specialization} AS specialization, (
          SELECT json_agg(json_build_object('name', ar.name, 'nameBn', ar."nameBn")
                          ORDER BY a.priority ASC NULLS LAST, ar.name ASC)
          FROM ${spec.areaTable} a
          JOIN "Area" ar ON ar.id = a."areaId"
          WHERE a.${spec.fk} = d.id AND ar."isActive" = true
        ) AS areas
        FROM ${spec.table} d
        WHERE d.id = ANY(${ids}::text[])`);
      for (const row of found) {
        const areas = row.areas ?? [];
        out.set(`${kind}:${row.id}`, {
          specialization: row.specialization?.trim() || null,
          areas: areas.slice(0, 3),
          areaCount: areas.length,
        });
      }
    }),
  );
  return out;
}

export async function searchProviders(args: SearchArgs): Promise<SearchResult> {
  const policy = await getPolicy();
  const gates = new Map(
    await Promise.all(args.kinds.map(async (kind) => [kind, await listingGate(kind)] as const)),
  );
  const result = await getPrisma().$queryRaw<
    Array<{ counts: Record<string, number>; rows: SearchRow[] }>
  >(searchStatement(args, policy.heartbeatStaleSec, gates));
  const counts = result[0]?.counts ?? {};
  const rows = result[0]?.rows ?? [];
  const total = args.kind
    ? (counts[args.kind] ?? 0)
    : Object.values(counts).reduce((sum, n) => sum + n, 0);
  const extras = rows.length ? await extrasFor(rows) : new Map<string, Extras>();
  const ancestorTypes = args.area?.ancestorTypes ?? [];

  return {
    items: rows.map((row) => {
      const extra = extras.get(`${row.kind}:${row.id}`);
      const item: SearchCard = {
        ...mapProviderRow(row.kind, row, ancestorTypes),
        specialization: extra?.specialization ?? null,
        distanceKm: row.live_km === null ? null : Math.round(row.live_km * 10) / 10,
        withinKm: distanceBand(row.distance_km),
        areas: extra?.areas ?? [],
        areaCount: extra?.areaCount ?? 0,
      };
      if (args.sort === 'recommended' && row.ranking_parts && row.ranking_score !== null && row.ranking_score !== undefined) {
        const p = row.ranking_parts;
        item.rank = {
          score: Math.round(Number(row.ranking_score) * 10) / 10,
          parts: {
            rating: Number(p.rating ?? 0),
            online: Number(p.online ?? 0),
            response: Number(p.response ?? 0),
            species: Number(p.species ?? 0),
            verified: Number(p.verified ?? 0),
            boost: Number(p.boost ?? 0),
          },
        };
      }
      return item;
    }),
    counts,
    page: args.page,
    limit: args.limit,
    total,
    hasMore: args.limit > 0 && args.page * args.limit < total,
  };
}
