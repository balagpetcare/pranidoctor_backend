import { Prisma } from '../../generated/prisma/index.js';
import { getPrisma } from '../../shared/database/prisma.js';

import { guideRules, bullRules, passAllRulesSql, productRules, stationRules, type ShowcaseLocale } from './public-showcase.rules.js';

export const publicTypes = ['guide', 'station', 'bull', 'product', 'provider'] as const;
export type PublicType = (typeof publicTypes)[number];
export type PublicLocale = ShowcaseLocale;

export interface PublicItem {
  type: PublicType;
  id: string;
  title: string;
  summary: string | null;
  category: string | null;
  imageUrl: string | null;
  body: string | null;
  author: string | null;
  reviewer: string | null;
  reviewedAt: Date | null;
  publishedAt: Date | null;
  stationId: string | null;
  stationName: string | null;
  areaId: string | null;
  area: string | null;
  packageLabel: string | null;
  providerKind: string | null;
}

// Each branch projects only fields approved for anonymous publication.
// Operational records, contact details, stock and documents never enter this projection.
// The WHERE clauses come from `public-showcase.rules.ts`, which the admin showcase API
// reads too, so the website and the admin blocker column can never disagree.
function publicItems(locale: PublicLocale): Prisma.Sql {
  const bn = locale === 'bn';
  const stationName = bn ? Prisma.sql`COALESCE(NULLIF(s."nameBn", ''), s.name)` : Prisma.sql`s.name`;
  const stationSummary = bn ? Prisma.sql`COALESCE(l."summaryBn", l."summaryEn")` : Prisma.sql`COALESCE(l."summaryEn", l."summaryBn")`;
  const area = bn ? Prisma.sql`COALESCE(l."areaLabelBn", l."areaLabelEn")` : Prisma.sql`COALESCE(l."areaLabelEn", l."areaLabelBn")`;
  const productName = bn ? Prisma.sql`COALESCE(NULLIF(p."nameBn", ''), p."nameEn")` : Prisma.sql`p."nameEn"`;
  const productSummary = bn ? Prisma.sql`COALESCE(l."summaryBn", l."summaryEn")` : Prisma.sql`COALESCE(l."summaryEn", l."summaryBn")`;
  const productBody = bn ? Prisma.sql`COALESCE(l."descriptionBn", l."descriptionEn")` : Prisma.sql`COALESCE(l."descriptionEn", l."descriptionBn")`;
  const packageLabel = bn ? Prisma.sql`COALESCE(l."packageBn", l."packageEn")` : Prisma.sql`COALESCE(l."packageEn", l."packageBn")`;
  const bullSummary = bn ? Prisma.sql`COALESCE(b."summaryBn", b."summaryEn")` : Prisma.sql`COALESCE(b."summaryEn", b."summaryBn")`;
  const breed = bn ? Prisma.sql`r."nameBn"` : Prisma.sql`r."nameEn"`;
  const guideWhere = passAllRulesSql(guideRules(locale));
  const stationWhere = passAllRulesSql(stationRules());
  const bullWhere = passAllRulesSql(bullRules());
  const productWhere = passAllRulesSql(productRules());
  return Prisma.sql`
    SELECT 'guide'::text AS type, p.slug AS id, p.title, p.summary,
      ${bn ? Prisma.sql`COALESCE(NULLIF(c."nameBn", ''), c."nameEn")` : Prisma.sql`COALESCE(c."nameEn", c."nameBn")`} AS category, p."coverImageUrl" AS "imageUrl",
      p.body, l."authorDisplayName" AS author, l."reviewerDisplayName" AS reviewer,
      l."reviewedAt", p."publishedAt", NULL::text AS "stationId", NULL::text AS "stationName",
      NULL::text AS "areaId", NULL::text AS area, NULL::text AS "packageLabel", NULL::text AS "providerKind"
    FROM "PublicGuideListing" l JOIN "ContentPost" p ON p.id = l."postId"
      JOIN "ContentCategory" c ON c.id = p."categoryId"
    WHERE ${guideWhere}
    UNION ALL
    SELECT 'station', l.id, ${stationName}, ${stationSummary}, NULL, l."imageUrl",
      NULL, NULL, NULL, NULL::timestamp, l."publishedAt", NULL, NULL, l."areaId", ${area}, NULL, NULL
    FROM "PublicStationListing" l JOIN "SemenProvider" s ON s.id = l."semenProviderId"
    WHERE ${stationWhere}
    UNION ALL
    SELECT 'bull', b.id, COALESCE(NULLIF(t.name, ''), t.code), ${bullSummary}, ${breed}, NULL,
      NULL, NULL, NULL, NULL::timestamp, b."publishedAt", l.id, ${stationName},
      l."areaId", ${area}, NULL, NULL
    FROM "PublicBullListing" b JOIN "SemenBull" t ON t.id = b."semenBullId"
      JOIN "SemenProvider" s ON s.id = t."semenProviderId"
      JOIN "PublicStationListing" l ON l."semenProviderId" = s.id
      LEFT JOIN "LivestockBreed" r ON r.id = t."breedId" AND r."isActive"
    WHERE ${bullWhere}
    UNION ALL
    SELECT 'product', l.id, ${productName}, ${productSummary},
      ${bn ? Prisma.sql`COALESCE(NULLIF(c."nameBn", ''), c."nameEn")` : Prisma.sql`COALESCE(c."nameEn", c."nameBn")`}, l."imageUrl", ${productBody},
      NULL, NULL, NULL::timestamp, l."publishedAt", NULL, NULL, NULL, NULL, ${packageLabel}, NULL
    FROM "PublicProductListing" l JOIN "CatalogProduct" p ON p.id = l."productId"
      LEFT JOIN "CatalogProductCategory" c ON c.id = p."categoryId" AND c."isActive"
    WHERE ${productWhere}
    UNION ALL
    SELECT 'provider', d.id, d."displayName", NULL, NULL, NULL, NULL, NULL, NULL,
      NULL::timestamp, NULL::timestamp, NULL, NULL, NULL, NULL, NULL, 'DOCTOR'
    FROM "DoctorProfile" d WHERE d."providerStatus"::text = 'ACTIVE' AND d."displayName" IS NOT NULL
    UNION ALL
    SELECT 'provider', d.id, d."displayName", NULL, NULL, NULL, NULL, NULL, NULL,
      NULL::timestamp, NULL::timestamp, NULL, NULL, NULL, NULL, NULL, 'AI_TECHNICIAN'
    FROM "AiTechnicianProfile" d WHERE d."providerStatus"::text = 'ACTIVE'
      AND d.status::text IN ('APPROVED', 'PUBLISHED') AND d."displayName" IS NOT NULL
    UNION ALL
    SELECT 'provider', d.id, d."displayName", NULL, NULL, NULL, NULL, NULL, NULL,
      NULL::timestamp, NULL::timestamp, NULL, NULL, NULL, NULL, NULL, 'HEALTH_WORKER'
    FROM "HealthWorkerProfile" d WHERE d."providerStatus"::text = 'ACTIVE' AND d."displayName" IS NOT NULL
  `;
}

export interface PublicQuery {
  locale: PublicLocale;
  types: PublicType[];
  page: number;
  limit: number;
  q?: string | undefined;
  id?: string | undefined;
  category?: string | undefined;
  areaId?: string | undefined;
  stationId?: string | undefined;
  providerKind?: 'DOCTOR' | 'AI_TECHNICIAN' | 'HEALTH_WORKER' | undefined;
}

/** `db` is injectable so tests can read the projection inside a rollback transaction. */
export async function listPublicItems(
  query: PublicQuery,
  db: Prisma.TransactionClient = getPrisma(),
): Promise<{ items: PublicItem[]; total: number }> {
  const filters: Prisma.Sql[] = [Prisma.sql`type IN (${Prisma.join(query.types)})`];
  if (query.q) filters.push(Prisma.sql`strpos(lower(concat_ws(' ', title, summary, category)), lower(${query.q})) > 0`);
  if (query.id) filters.push(Prisma.sql`id = ${query.id}`);
  if (query.providerKind) filters.push(Prisma.sql`(type <> 'provider' OR "providerKind" = ${query.providerKind})`);
  if (query.category) filters.push(Prisma.sql`(
    (type = 'guide' AND id IN (SELECT p.slug FROM "ContentPost" p JOIN "ContentCategory" c ON c.id = p."categoryId" WHERE c.slug = ${query.category}))
    OR (type = 'product' AND id IN (SELECT l.id FROM "PublicProductListing" l JOIN "CatalogProduct" p ON p.id = l."productId"
      JOIN "CatalogProductCategory" c ON c.id = p."categoryId" WHERE c.code = ${query.category}))
  )`);
  if (query.stationId) filters.push(Prisma.sql`"stationId" = ${query.stationId}`);
  if (query.areaId) {
    filters.push(Prisma.sql`(type NOT IN ('station', 'bull', 'provider') OR "areaId" = ${query.areaId}
      OR (type = 'provider' AND (
        ("providerKind" = 'DOCTOR' AND EXISTS (SELECT 1 FROM "DoctorProfileArea" a WHERE a."doctorId" = public_items.id AND a."areaId" = ${query.areaId}))
        OR ("providerKind" = 'AI_TECHNICIAN' AND EXISTS (SELECT 1 FROM "AiTechnicianProfileArea" a WHERE a."aiTechnicianId" = public_items.id AND a."areaId" = ${query.areaId}))
        OR ("providerKind" = 'HEALTH_WORKER' AND EXISTS (SELECT 1 FROM "HealthWorkerProfileArea" a WHERE a."healthWorkerId" = public_items.id AND a."areaId" = ${query.areaId}))
      )))`);
  }
  const cte = Prisma.sql`WITH public_items AS (${publicItems(query.locale)})`;
  const where = Prisma.join(filters, ' AND ');
  const [items, counts] = await Promise.all([
    db.$queryRaw<PublicItem[]>(Prisma.sql`${cte} SELECT * FROM public_items WHERE ${where}
      ORDER BY "publishedAt" DESC NULLS LAST, title, type, id LIMIT ${query.limit} OFFSET ${(query.page - 1) * query.limit}`),
    db.$queryRaw<Array<{ total: bigint }>>(Prisma.sql`${cte} SELECT count(*) AS total FROM public_items WHERE ${where}`),
  ]);
  return { items, total: Number(counts[0]?.total ?? 0) };
}

export async function guideCategories(locale: PublicLocale): Promise<Array<{ slug: string; name: string }>> {
  const name = locale === 'bn' ? Prisma.sql`COALESCE(NULLIF(c."nameBn", ''), c."nameEn")` : Prisma.sql`COALESCE(c."nameEn", c."nameBn")`;
  const guideWhere = passAllRulesSql(guideRules(locale));
  return getPrisma().$queryRaw(Prisma.sql`
    SELECT DISTINCT c.slug, ${name} AS name FROM "ContentCategory" c
    JOIN "ContentPost" p ON p."categoryId" = c.id JOIN "PublicGuideListing" l ON l."postId" = p.id
    WHERE ${guideWhere}
    ORDER BY name, c.slug
  `);
}
