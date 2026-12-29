/**
 * Admin side of the public showcase: what could be published, what is published, and
 * what blocks everything else. The blocker codes come from `public-showcase.rules.ts`,
 * the same rules the public projection ANDs, so the column cannot lie.
 */
import { randomUUID } from 'node:crypto';

import { Prisma } from '../../generated/prisma/index.js';

import {
  blockerMessages,
  blockerArraySql,
  rulesFor,
  showcaseStates,
  showcaseTypes,
  sourceBlockerArraySql,
  type BlockerCode,
  type ShowcaseLocale,
  type ShowcaseState,
  type ShowcaseType,
} from './public-showcase.rules.js';

/** `Prisma.TransactionClient` also accepts a `PrismaClient`, so callers pass either. */
export type ShowcaseDb = Prisma.TransactionClient;

export interface ShowcaseCandidateRow {
  id: string;
  title: string;
  subtitle: string | null;
  sourceStatus: string | null;
  listed: boolean;
  approved: boolean | null;
  publishedAt: Date | null;
  locale: string | null;
  blockers: string[];
  sourceBlockers: string[];
  live: boolean;
  publishable: boolean;
}

export { showcaseStates, type ShowcaseState };

export interface CandidateFilters {
  q?: string | undefined;
  category?: string | undefined;
  state?: ShowcaseState | undefined;
  ids?: string[] | undefined;
  page: number;
  limit: number;
}

export interface BlockerView {
  code: BlockerCode;
  message: string;
  group: 'listing' | 'source';
}

export function toBlockerViews(
  codes: readonly string[],
  type: ShowcaseType,
  locale: ShowcaseLocale,
): BlockerView[] {
  const groups = new Map(rulesFor(type, locale).map((r) => [r.code, r.group] as const));
  return codes
    .filter((code): code is BlockerCode => code in blockerMessages)
    .map((code) => ({
      code,
      message: blockerMessages[code],
      group: groups.get(code) ?? 'source',
    }));
}

/**
 * Per-type candidate source. Every query uses the table aliases the rules expect
 * (`p` post, `l` listing, `c` category, `s` provider, `b` bull listing, `t` bull), so the
 * blocker SQL can be dropped straight into the select list.
 */
function candidateSource(type: ShowcaseType, locale: ShowcaseLocale, category?: string): Prisma.Sql {
  const rules = rulesFor(type, locale);
  const blockers = blockerArraySql(rules);
  const sourceBlockers = sourceBlockerArraySql(rules);
  switch (type) {
    case 'guide': {
      const where = category ? Prisma.sql`WHERE c.slug = ${category}` : Prisma.empty;
      return Prisma.sql`SELECT p.id, p.title, COALESCE(c."nameEn", c."nameBn") AS subtitle,
          p."approvalStatus"::text AS "sourceStatus", (l.id IS NOT NULL) AS listed,
          l."isApproved" AS approved, p."publishedAt", l.locale,
          ${blockers} AS blockers, ${sourceBlockers} AS "sourceBlockers"
        FROM "ContentPost" p
        JOIN "ContentCategory" c ON c.id = p."categoryId"
        LEFT JOIN "PublicGuideListing" l ON l."postId" = p.id
        ${where}`;
    }
    case 'station':
      return Prisma.sql`SELECT s.id, COALESCE(NULLIF(s."nameBn", ''), s.name) AS title,
          COALESCE(l."areaLabelEn", l."areaLabelBn") AS subtitle,
          s."verificationStatus"::text AS "sourceStatus", (l.id IS NOT NULL) AS listed,
          l."isApproved" AS approved, l."publishedAt", NULL::text AS locale,
          ${blockers} AS blockers, ${sourceBlockers} AS "sourceBlockers"
        FROM "SemenProvider" s
        LEFT JOIN "PublicStationListing" l ON l."semenProviderId" = s.id`;
    case 'bull':
      return Prisma.sql`SELECT t.id, COALESCE(NULLIF(t.name, ''), t.code) AS title,
          s.name AS subtitle, t.status::text AS "sourceStatus", (b.id IS NOT NULL) AS listed,
          b."isApproved" AS approved, b."publishedAt", NULL::text AS locale,
          ${blockers} AS blockers, ${sourceBlockers} AS "sourceBlockers"
        FROM "SemenBull" t
        JOIN "SemenProvider" s ON s.id = t."semenProviderId"
        LEFT JOIN "PublicBullListing" b ON b."semenBullId" = t.id
        LEFT JOIN "PublicStationListing" l ON l."semenProviderId" = s.id
        LEFT JOIN "LivestockBreed" r ON r.id = t."breedId" AND r."isActive"`;
    case 'product': {
      const where = category
        ? Prisma.sql`WHERE p."categoryId" = (SELECT id FROM "CatalogProductCategory" WHERE code = ${category})`
        : Prisma.empty;
      return Prisma.sql`SELECT p.id, p."nameEn" AS title, COALESCE(c."nameEn", c."nameBn") AS subtitle,
          (CASE WHEN NOT p."isActive" THEN 'INACTIVE'
                WHEN p."archivedAt" IS NOT NULL THEN 'ARCHIVED'
                WHEN p."needsReview" THEN 'NEEDS_REVIEW'
                ELSE 'ACTIVE' END) AS "sourceStatus",
          (l.id IS NOT NULL) AS listed, l."isApproved" AS approved, l."publishedAt", NULL::text AS locale,
          ${blockers} AS blockers, ${sourceBlockers} AS "sourceBlockers"
        FROM "CatalogProduct" p
        LEFT JOIN "CatalogProductCategory" c ON c.id = p."categoryId" AND c."isActive"
        LEFT JOIN "PublicProductListing" l ON l."productId" = p.id
        ${where}`;
    }
  }
}

function stateFilter(state: ShowcaseState): Prisma.Sql {
  switch (state) {
    case 'all':
      return Prisma.empty;
    case 'live':
      return Prisma.sql`AND cardinality(blockers) = 0`;
    case 'publishable':
      return Prisma.sql`AND cardinality(blockers) > 0 AND cardinality("sourceBlockers") = 0`;
    case 'blocked':
      return Prisma.sql`AND cardinality("sourceBlockers") > 0`;
    case 'listed':
      return Prisma.sql`AND listed`;
    case 'unlisted':
      return Prisma.sql`AND NOT listed`;
  }
}

function candidateSql(type: ShowcaseType, locale: ShowcaseLocale, filters: CandidateFilters): Prisma.Sql {
  const search = filters.q
    ? Prisma.sql`AND strpos(lower(concat_ws(' ', title, coalesce(subtitle, ''), coalesce("sourceStatus", ''))), lower(${filters.q})) > 0`
    : Prisma.empty;
  const ids = filters.ids && filters.ids.length > 0
    ? Prisma.sql`AND id IN (${Prisma.join(filters.ids)})`
    : Prisma.empty;
  return Prisma.sql`WITH candidates AS (${candidateSource(type, locale, filters.category)})
    SELECT c.*, cardinality(c.blockers) = 0 AS live,
      (cardinality(c.blockers) > 0 AND cardinality(c."sourceBlockers") = 0) AS publishable
    FROM candidates c
    WHERE true ${search} ${ids} ${stateFilter(filters.state ?? 'all')}`;
}

export async function listCandidates(
  db: ShowcaseDb,
  type: ShowcaseType,
  locale: ShowcaseLocale,
  filters: CandidateFilters,
): Promise<{ items: ShowcaseCandidateRow[]; total: number }> {
  const sql = candidateSql(type, locale, filters);
  const [items, counts] = await Promise.all([
    db.$queryRaw<ShowcaseCandidateRow[]>(Prisma.sql`${sql}
      ORDER BY title ASC, id ASC
      LIMIT ${filters.limit} OFFSET ${(filters.page - 1) * filters.limit}`),
    db.$queryRaw<Array<{ total: bigint }>>(Prisma.sql`SELECT count(*) AS total FROM (${sql}) counted`),
  ]);
  return { items, total: Number(counts[0]?.total ?? 0) };
}

export interface TypeSummary {
  type: ShowcaseType;
  total: number;
  live: number;
  publishable: number;
  blocked: number;
  listed: number;
  blockers: Array<{ code: BlockerCode; message: string; group: 'listing' | 'source'; count: number }>;
}

export async function summarizeType(
  db: ShowcaseDb,
  type: ShowcaseType,
  locale: ShowcaseLocale,
): Promise<TypeSummary> {
  const sql = candidateSql(type, locale, { page: 1, limit: 1 });
  const [counts, codes] = await Promise.all([
    db.$queryRaw<Array<{ total: bigint; live: bigint; publishable: bigint; blocked: bigint; listed: bigint }>>(
      Prisma.sql`SELECT count(*) AS total,
          count(*) FILTER (WHERE cardinality(blockers) = 0) AS live,
          count(*) FILTER (WHERE cardinality(blockers) > 0 AND cardinality("sourceBlockers") = 0) AS publishable,
          count(*) FILTER (WHERE cardinality("sourceBlockers") > 0) AS blocked,
          count(*) FILTER (WHERE listed) AS listed
        FROM (${sql}) counted`,
    ),
    db.$queryRaw<Array<{ code: string; count: bigint }>>(
      Prisma.sql`SELECT code, count(*) AS count FROM (${sql}) counted,
          unnest(counted.blockers) AS code GROUP BY code ORDER BY count DESC, code`,
    ),
  ]);
  const row = counts[0];
  const groups = new Map(rulesFor(type, locale).map((r) => [r.code, r.group] as const));
  return {
    type,
    total: Number(row?.total ?? 0),
    live: Number(row?.live ?? 0),
    publishable: Number(row?.publishable ?? 0),
    blocked: Number(row?.blocked ?? 0),
    listed: Number(row?.listed ?? 0),
    blockers: codes
      .filter((c): c is { code: BlockerCode; count: bigint } => c.code in blockerMessages)
      .map((c) => ({
        code: c.code,
        message: blockerMessages[c.code],
        group: groups.get(c.code) ?? 'source',
        count: Number(c.count),
      })),
  };
}

export async function summarizeAll(db: ShowcaseDb, locale: ShowcaseLocale): Promise<TypeSummary[]> {
  return Promise.all(showcaseTypes.map((type) => summarizeType(db, type, locale)));
}

/** Category filter options; empty for types that have no category dimension. */
export async function categoryOptions(
  db: ShowcaseDb,
  type: ShowcaseType,
): Promise<Array<{ value: string; label: string }>> {
  if (type === 'guide') {
    return db.$queryRaw<Array<{ value: string; label: string }>>(Prisma.sql`
      SELECT slug AS value, COALESCE("nameEn", "nameBn") AS label FROM "ContentCategory"
      WHERE "isActive" ORDER BY label, slug`);
  }
  if (type === 'product') {
    return db.$queryRaw<Array<{ value: string; label: string }>>(Prisma.sql`
      SELECT code AS value, COALESCE("nameEn", "nameBn") AS label FROM "CatalogProductCategory"
      WHERE "isActive" ORDER BY label, code`);
  }
  return [];
}

/**
 * Publication writes. `publishedAt` comes from the database clock, so the public
 * projection's `publishedAt <= now()` test cannot be defeated by a skewed app clock.
 */
export async function writePublication(
  db: ShowcaseDb,
  type: ShowcaseType,
  id: string,
  action: 'publish' | 'unpublish',
  guide: { locale: ShowcaseLocale; authorDisplayName: string; reviewerDisplayName: string },
): Promise<void> {
  await db.$executeRaw(action === 'unpublish' ? unpublishSql(type, id) : publishSql(type, id, guide));
}

function publishSql(
  type: ShowcaseType,
  id: string,
  guide: { locale: ShowcaseLocale; authorDisplayName: string; reviewerDisplayName: string },
): Prisma.Sql {
  switch (type) {
    case 'guide':
      // `reviewedAt` only advances when this publish *is* the re-review, so an
      // unreviewed edit cannot ride along on an approval pressed for something else.
      return Prisma.sql`INSERT INTO "PublicGuideListing"
          (id, "postId", locale, "authorDisplayName", "reviewerDisplayName", "reviewedAt", "isApproved")
        VALUES (${randomUUID()}, ${id}, ${guide.locale}, ${guide.authorDisplayName},
          ${guide.reviewerDisplayName}, now(), true)
        ON CONFLICT ("postId") DO UPDATE SET
          "isApproved" = true,
          locale = excluded.locale,
          "authorDisplayName" = COALESCE(NULLIF("PublicGuideListing"."authorDisplayName", ''),
            excluded."authorDisplayName"),
          "reviewerDisplayName" = excluded."reviewerDisplayName",
          "reviewedAt" = CASE
            WHEN "PublicGuideListing"."reviewedAt" IS NULL
              OR "PublicGuideListing"."reviewedAt" < (
                SELECT p."updatedAt" FROM "ContentPost" p WHERE p.id = excluded."postId")
            THEN now()
            ELSE "PublicGuideListing"."reviewedAt"
          END`;
    case 'station':
      return Prisma.sql`INSERT INTO "PublicStationListing" (id, "semenProviderId", "isApproved", "publishedAt")
        VALUES (${randomUUID()}, ${id}, true, now())
        ON CONFLICT ("semenProviderId") DO UPDATE SET "isApproved" = true, "publishedAt" = now()`;
    case 'bull':
      return Prisma.sql`INSERT INTO "PublicBullListing" (id, "semenBullId", "isApproved", "publishedAt")
        VALUES (${randomUUID()}, ${id}, true, now())
        ON CONFLICT ("semenBullId") DO UPDATE SET "isApproved" = true, "publishedAt" = now()`;
    case 'product':
      return Prisma.sql`INSERT INTO "PublicProductListing" (id, "productId", "isApproved", "publishedAt")
        VALUES (${randomUUID()}, ${id}, true, now())
        ON CONFLICT ("productId") DO UPDATE SET "isApproved" = true, "publishedAt" = now()`;
  }
}

function unpublishSql(type: ShowcaseType, id: string): Prisma.Sql {
  switch (type) {
    case 'guide':
      return Prisma.sql`UPDATE "PublicGuideListing" SET "isApproved" = false WHERE "postId" = ${id}`;
    case 'station':
      return Prisma.sql`UPDATE "PublicStationListing" SET "isApproved" = false, "publishedAt" = NULL
        WHERE "semenProviderId" = ${id}`;
    case 'bull':
      return Prisma.sql`UPDATE "PublicBullListing" SET "isApproved" = false, "publishedAt" = NULL
        WHERE "semenBullId" = ${id}`;
    case 'product':
      return Prisma.sql`UPDATE "PublicProductListing" SET "isApproved" = false, "publishedAt" = NULL
        WHERE "productId" = ${id}`;
  }
}

/** Author and reviewer credit for a guide listing, resolved from records — never an email. */
export async function resolveGuideCredits(
  db: ShowcaseDb,
  postId: string,
  actorDisplayName: string | null,
): Promise<{ authorDisplayName: string | null; reviewerDisplayName: string | null }> {
  const rows = await db.$queryRaw<Array<{ author: string | null }>>(Prisma.sql`
    SELECT NULLIF(trim(a."displayName"), '') AS author
    FROM "ContentPost" p JOIN "User" u ON u.id = p."authorId"
    LEFT JOIN "AdminProfile" a ON a."userId" = u.id
    WHERE p.id = ${postId}`);
  const reviewer = actorDisplayName?.trim() ?? '';
  return {
    authorDisplayName: rows[0]?.author ?? null,
    reviewerDisplayName: reviewer.length > 0 ? reviewer : null,
  };
}
