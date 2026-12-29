/**
 * Online-consultation ranking engine (design 3.4).
 *
 * Score 0..100, weights live in RANKING_CONFIG (config file, not hard-coded in the
 * query). Rules: online doctors always sort before offline; no paid rank (there is
 * no buyable component); same-score rows break ties by id for a stable, rotating
 * page order. Score components are returned with every card (`rank`), so admins
 * can inspect them (debug).
 */
import { Prisma } from '../../generated/prisma/index.js';

import { groupMembersSpecies } from '../partner-auth/partner-services.rules.js';
import type { SpeciesGroup } from './discovery.types.js';

export const RANKING_CONFIG = {
  /** 35% rating (Bayesian mean over the global prior). */
  weightRating: 0.35,
  /** 25% online time over the last 7 days (presence log). */
  weightOnline: 0.25,
  /** 15% instant-call response rate & time. */
  weightResponse: 0.15,
  /** 15% completed consultations in the requested species. */
  weightSpecies: 0.15,
  /** 5% verified profile + completeness. */
  weightVerified: 0.05,
  /** 5% new-doctor boost (first 30 days). */
  weightNew: 0.05,
  /** Bayesian prior strength (pseudo-count). */
  bayesPriorWeight: 10,
  ratingMax: 5,
  onlineWindowDays: 7,
  /** Species component saturates at this many completed consultations. */
  speciesTargetCount: 20,
  /** Average accept time that scores 0 on timeliness (seconds). */
  responseTargetSec: 300,
  newDoctorDays: 30,
} as const;

export type RankParts = {
  rating: number;
  online: number;
  response: number;
  species: number;
  verified: number;
  boost: number;
};

export const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));

/** Bayesian mean: pulls low-count ratings toward the global average. */
export function bayesMean(avg: number, count: number, prior: number, priorWeight: number): number {
  const w = Math.max(0, priorWeight);
  return (w * prior + count * avg) / (w + count);
}

/** Response score from accepted/total instant consultations and average accept time. */
export function responseScore(r: { accepted: number; total: number; avgSeconds: number | null }): number {
  if (!r.total) return 0.5; // no data: neutral, new doctors are not punished
  const rate = r.accepted / r.total;
  const timely =
    r.avgSeconds === null ? 0.5 : clamp01(1 - r.avgSeconds / RANKING_CONFIG.responseTargetSec);
  return 0.7 * rate + 0.3 * timely;
}

export function verifiedScore(
  verified: boolean,
  completeness: { photo: boolean; subtitle: boolean; exp: boolean; regNo: boolean },
): number {
  const filled =
    [completeness.photo, completeness.subtitle, completeness.exp, completeness.regNo].filter(Boolean).length / 4;
  return 0.5 * (verified ? 1 : 0) + 0.5 * filled;
}

/** Combine the 0..1 components into the final 0..100 score. */
export function combineRank(parts: RankParts, config = RANKING_CONFIG): number {
  return (
    clamp01(
      config.weightRating * parts.rating +
        config.weightOnline * parts.online +
        config.weightResponse * parts.response +
        config.weightSpecies * parts.species +
        config.weightVerified * parts.verified +
        config.weightNew * parts.boost,
    ) * 100
  );
}

function speciesCodesFor(species: SpeciesGroup | undefined): string[] {
  if (!species) return [];
  return [species, ...groupMembersSpecies(species)].map((s) => s.toLowerCase());
}

/**
 * SQL for the rating prior: the global average rating across rated doctors.
 */
const RATING_PRIOR_SQL = Prisma.sql`
  (SELECT COALESCE(AVG("ratingAvg"::float8), 0) FROM "DoctorProfile" WHERE "ratingCount" > 0)
`;

/**
 * LATERAL subquery computing the six 0..1 rank components for one doctor row.
 * `alias` is the FROM alias of the placed CTE row (never user input).
 * Returns NULL components for non-doctor rows (the subselect yields no row).
 */
export function rankLateralSql(alias: string, species: SpeciesGroup | undefined): Prisma.Sql {
  const c = RANKING_CONFIG;
  const a = Prisma.raw(alias);
  const codes = speciesCodesFor(species);
  const speciesExpr = codes.length
    ? Prisma.sql`
        LEAST(1.0, COALESCE((
          SELECT COUNT(*) FROM "TelemedConsultation" tc
          WHERE tc."doctorUserId" = ${a}.id AND tc.status = 'COMPLETED'
            AND tc."intakeSpeciesCode" IS NOT NULL
            AND lower(tc."intakeSpeciesCode") = ANY(${codes}::text[])
        ), 0)::float8 / ${c.speciesTargetCount}::float8)`
    : Prisma.sql`
        LEAST(1.0, COALESCE((
          SELECT COUNT(*) FROM "TelemedConsultation" tc
          WHERE tc."doctorUserId" = ${a}.id AND tc.status = 'COMPLETED'
            AND tc."intakeSpeciesCode" IS NOT NULL
        ), 0)::float8 / ${c.speciesTargetCount}::float8)`;

  return Prisma.sql`
    LEFT JOIN LATERAL (
      SELECT
        LEAST(1.0, GREATEST(0.0,
          (${c.bayesPriorWeight}::float8 * ${RATING_PRIOR_SQL}
           + ${a}.rating_count::float8 * ${a}.rating_avg)
          / (${a}.rating_count::float8 + ${c.bayesPriorWeight}::float8)
          / ${c.ratingMax}::float8)) AS rating,
        LEAST(1.0, (COALESCE((
          SELECT SUM(GREATEST(0.0,
                    EXTRACT(EPOCH FROM (COALESCE(pl."offlineAt", now()) - pl."onlineAt"))))::float8
          FROM "ProviderPresenceLog" pl
          WHERE pl.kind = 'DOCTOR' AND pl."providerId" = ${a}.id
            AND pl."onlineAt" >= now() - make_interval(days => ${c.onlineWindowDays})
        ), 0) + COALESCE((
          SELECT EXTRACT(EPOCH FROM (now() - pp."presenceSegmentOpenedAt"))::float8
          FROM "ProviderPresence" pp
          WHERE pp.kind = 'DOCTOR' AND pp."providerId" = ${a}.id
            AND pp."presenceSegmentOpenedAt" IS NOT NULL AND pp."presenceSegmentClosedAt" IS NULL
        ), 0)) / (${c.onlineWindowDays}::float8 * 86400.0)) AS online,
        COALESCE((
          SELECT 0.7 * (COUNT(*) FILTER (WHERE tc.status IN ('IN_PROGRESS','COMPLETED'))::float8
                 / NULLIF(COUNT(*) FILTER (WHERE tc.status IN ('IN_PROGRESS','COMPLETED','DOCTOR_DECLINED','EXPIRED')), 0))
            + 0.3 * LEAST(1.0, GREATEST(0.0,
                1.0 - (EXTRACT(EPOCH FROM AVG(tc."acceptedAt" - tc."createdAt"))) / ${c.responseTargetSec}::float8))
          FROM "TelemedConsultation" tc
          WHERE tc."doctorUserId" = ${a}.id AND tc.mode = 'INSTANT'
            AND tc.status IN ('IN_PROGRESS','COMPLETED','DOCTOR_DECLINED','EXPIRED')
        ), 0.5) AS response,
        ${speciesExpr} AS species,
        (0.5 * CASE WHEN ${a}.verified THEN 1.0 ELSE 0.0 END
          + 0.5 * ((CASE WHEN ${a}.photo IS NOT NULL THEN 1 ELSE 0 END
                    + CASE WHEN ${a}.subtitle IS NOT NULL THEN 1 ELSE 0 END
                    + CASE WHEN ${a}.exp IS NOT NULL THEN 1 ELSE 0 END
                    + CASE WHEN ${a}.reg_no IS NOT NULL THEN 1 ELSE 0 END)::float8 / 4.0)) AS verified,
        COALESCE(CASE WHEN (
            SELECT EXTRACT(EPOCH FROM now() - dp."createdAt") FROM "DoctorProfile" dp WHERE dp.id = ${a}.id
          ) < ${c.newDoctorDays} * 86400 THEN 1.0 ELSE 0.0 END, 0.0) AS boost
      WHERE ${a}.kind = 'DOCTOR'
    ) rk ON TRUE`;
}

/** Expression over the `rk` LATERAL alias: final 0..100 score (used in `placed`). */
export function rankScoreForRkSql(): Prisma.Sql {
  const c = RANKING_CONFIG;
  return Prisma.sql`
    100.0 * (
      ${c.weightRating}::float8 * rk.rating
      + ${c.weightOnline}::float8 * rk.online
      + ${c.weightResponse}::float8 * rk.response
      + ${c.weightSpecies}::float8 * rk.species
      + ${c.weightVerified}::float8 * rk.verified
      + ${c.weightNew}::float8 * rk.boost
    )`;
}

/** JSON object with every component for admin/debug visibility (used on the page rows). */
export function rankPartsSql(alias = 'm'): Prisma.Sql {
  const a = Prisma.raw(alias);
  return Prisma.sql`
    json_build_object(
      'rating', ${a}.ranking_rating,
      'online', ${a}.ranking_online,
      'response', ${a}.ranking_response,
      'species', ${a}.ranking_species,
      'verified', ${a}.ranking_verified,
      'boost', ${a}.ranking_boost,
      'score', ${a}.ranking_score
    )`;
}

/** JSON over the LATERAL aliases directly (admin debug list). */
export function rankPartsForLateralSql(): Prisma.Sql {
  return Prisma.sql`
    json_build_object(
      'rating', rk.rating,
      'online', rk.online,
      'response', rk.response,
      'species', rk.species,
      'verified', rk.verified,
      'boost', rk.boost,
      'score', ${rankScoreForRkSql()}
    )`;
}

/** Columns the LATERAL rank join exposes on the placed row. */
export function rankSelectSql(): Prisma.Sql {
  return Prisma.sql`
    rk.rating AS ranking_rating,
    rk.online AS ranking_online,
    rk.response AS ranking_response,
    rk.species AS ranking_species,
    rk.verified AS ranking_verified,
    rk.boost AS ranking_boost`;
}
