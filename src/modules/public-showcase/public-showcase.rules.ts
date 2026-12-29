/**
 * Publication rules for the public showcase — one definition, two consumers.
 *
 * The public projection (`public-showcase.repository.ts`) ANDs these predicates to
 * decide what the website renders; the admin showcase API arrays their negations to
 * explain why an item is not on the website. Because both read this module, a record
 * cannot be published through the admin panel and then fail to render publicly.
 *
 * Each rule is a statement that MUST hold for the item to appear on the website:
 * `CASE WHEN <sql> THEN NULL ELSE <code> END` therefore yields the code when it fails.
 * SQL that evaluates to NULL (a missing listing, a null schedule date) counts as a
 * failure, matching SQL `WHERE` semantics.
 */
import { Prisma } from '../../generated/prisma/index.js';

export const showcaseTypes = ['guide', 'station', 'bull', 'product'] as const;
export type ShowcaseType = (typeof showcaseTypes)[number];
export type ShowcaseLocale = 'bn' | 'en';

/** What the admin list can be narrowed to: live, one-click publishable, blocked, … */
export const showcaseStates = ['all', 'live', 'publishable', 'blocked', 'listed', 'unlisted'] as const;
export type ShowcaseState = (typeof showcaseStates)[number];

export type BlockerCode =
  | 'GUIDE_LISTING_MISSING'
  | 'GUIDE_LISTING_NOT_APPROVED'
  | 'GUIDE_LISTING_LOCALE_MISMATCH'
  | 'GUIDE_REVIEWED_IN_FUTURE'
  | 'GUIDE_REVIEWER_NAME_MISSING'
  | 'GUIDE_AUTHOR_NAME_MISSING'
  | 'POST_NOT_APPROVED'
  | 'POST_NOT_PUBLISHED'
  | 'POST_SCHEDULED_FUTURE'
  | 'POST_UPDATED_SINCE_REVIEW'
  | 'CATEGORY_INACTIVE'
  | 'STATION_LISTING_MISSING'
  | 'STATION_LISTING_NOT_APPROVED'
  | 'STATION_LISTING_NOT_PUBLISHED'
  | 'PROVIDER_INACTIVE'
  | 'PROVIDER_UNVERIFIED'
  | 'BULL_LISTING_MISSING'
  | 'BULL_LISTING_NOT_APPROVED'
  | 'BULL_LISTING_NOT_PUBLISHED'
  | 'BULL_NOT_APPROVED'
  | 'BULL_NEEDS_REVIEW'
  | 'PRODUCT_LISTING_MISSING'
  | 'PRODUCT_LISTING_NOT_APPROVED'
  | 'PRODUCT_LISTING_NOT_PUBLISHED'
  | 'PRODUCT_INACTIVE'
  | 'PRODUCT_ARCHIVED'
  | 'PRODUCT_NEEDS_REVIEW';

/**
 * `listing` codes describe the publication row itself and are resolved by the publish
 * action. `source` codes live in the operational record and publishing cannot clear
 * them — the underlying record has to change first.
 */
export type BlockerGroup = 'listing' | 'source';

export interface BlockerRule {
  code: BlockerCode;
  group: BlockerGroup;
  sql: Prisma.Sql;
}

export const blockerMessages: Record<BlockerCode, string> = {
  GUIDE_LISTING_MISSING: 'No publication record exists for this guide yet.',
  GUIDE_LISTING_NOT_APPROVED: 'The guide publication record is not approved.',
  GUIDE_LISTING_LOCALE_MISMATCH: 'The publication record is for the other language edition.',
  GUIDE_REVIEWED_IN_FUTURE: 'The guide review date is missing or still in the future.',
  GUIDE_REVIEWER_NAME_MISSING: 'The publication record has no reviewer name, so the byline cannot be shown.',
  GUIDE_AUTHOR_NAME_MISSING: 'The publication record has no author name, so the byline cannot be shown.',
  POST_NOT_APPROVED: 'The post is not approved (approvalStatus is not APPROVED).',
  POST_NOT_PUBLISHED: 'The post is not marked published (isPublished is false).',
  POST_SCHEDULED_FUTURE: 'The post publish date is missing or still in the future.',
  POST_UPDATED_SINCE_REVIEW: 'The post was edited after its review, so the review no longer covers it.',
  CATEGORY_INACTIVE: 'The post category is inactive.',
  STATION_LISTING_MISSING: 'No publication record exists for this station yet.',
  STATION_LISTING_NOT_APPROVED: 'The station publication record is not approved.',
  STATION_LISTING_NOT_PUBLISHED: 'The station publication record has no publish date yet.',
  PROVIDER_INACTIVE: 'The semen provider is inactive.',
  PROVIDER_UNVERIFIED: 'The semen provider is not verified (only PARTNER or OFFICIAL providers are shown).',
  BULL_LISTING_MISSING: 'No publication record exists for this bull yet.',
  BULL_LISTING_NOT_APPROVED: 'The bull publication record is not approved.',
  BULL_LISTING_NOT_PUBLISHED: 'The bull publication record has no publish date yet.',
  BULL_NOT_APPROVED: 'The bull record is not approved (status is not APPROVED).',
  BULL_NEEDS_REVIEW: 'The bull record is flagged needsHumanReview.',
  PRODUCT_LISTING_MISSING: 'No publication record exists for this product yet.',
  PRODUCT_LISTING_NOT_APPROVED: 'The product publication record is not approved.',
  PRODUCT_LISTING_NOT_PUBLISHED: 'The product publication record has no publish date yet.',
  PRODUCT_INACTIVE: 'The catalog product is inactive.',
  PRODUCT_ARCHIVED: 'The catalog product is archived.',
  PRODUCT_NEEDS_REVIEW: 'The catalog product is flagged needsReview (merged without high confidence).',
};

const rule = (code: BlockerCode, group: BlockerGroup, sql: Prisma.Sql): BlockerRule => ({ code, group, sql });

/**
 * `publicationGrace` covers the gap between the database clock and the millisecond
 * precision these columns store: `now()` carries microseconds, so a timestamp written
 * this instant can read a fraction of a millisecond ahead of it. A schedule that matters
 * is minutes away, so one second cannot let an unpublished item through.
 */
const publicationGrace = Prisma.sql`interval '1 second'`;

/** Aliases: guides use `p` post, `l` listing, `c` category. */
export function guideRules(locale: ShowcaseLocale): BlockerRule[] {
  return [
    rule('GUIDE_LISTING_MISSING', 'listing', Prisma.sql`l.id IS NOT NULL`),
    rule('GUIDE_LISTING_NOT_APPROVED', 'listing', Prisma.sql`l."isApproved"`),
    rule('GUIDE_LISTING_LOCALE_MISMATCH', 'listing', Prisma.sql`l.locale = ${locale}`),
    rule('GUIDE_REVIEWED_IN_FUTURE', 'listing', Prisma.sql`l."reviewedAt" <= now() + ${publicationGrace}`),
    rule('GUIDE_REVIEWER_NAME_MISSING', 'listing', Prisma.sql`length(trim(l."reviewerDisplayName")) > 0`),
    rule('GUIDE_AUTHOR_NAME_MISSING', 'listing', Prisma.sql`length(trim(l."authorDisplayName")) > 0`),
    rule('POST_NOT_APPROVED', 'source', Prisma.sql`p."approvalStatus"::text = 'APPROVED'`),
    rule('POST_NOT_PUBLISHED', 'source', Prisma.sql`p."isPublished"`),
    rule('POST_SCHEDULED_FUTURE', 'source', Prisma.sql`p."publishedAt" <= now() + ${publicationGrace}`),
    // Only meaningful once a publication row exists: with no row the review date is
    // NULL and the comparison would report every new guide as edited-after-review.
    rule('POST_UPDATED_SINCE_REVIEW', 'source', Prisma.sql`(l.id IS NULL OR p."updatedAt" <= l."reviewedAt" + ${publicationGrace})`),
    rule('CATEGORY_INACTIVE', 'source', Prisma.sql`c."isActive"`),
  ];
}

/** Aliases: `s` provider, `l` station listing. */
export function stationRules(): BlockerRule[] {
  return [
    rule('STATION_LISTING_MISSING', 'listing', Prisma.sql`l.id IS NOT NULL`),
    rule('STATION_LISTING_NOT_APPROVED', 'listing', Prisma.sql`l."isApproved"`),
    rule('STATION_LISTING_NOT_PUBLISHED', 'listing', Prisma.sql`l."publishedAt" <= now() + ${publicationGrace}`),
    rule('PROVIDER_INACTIVE', 'source', Prisma.sql`s."isActive"`),
    rule('PROVIDER_UNVERIFIED', 'source', Prisma.sql`s."verificationStatus"::text IN ('PARTNER', 'OFFICIAL')`),
  ];
}

/** Aliases: `t` bull, `s` provider, `b` bull listing, `l` station listing. */
export function bullRules(): BlockerRule[] {
  return [
    rule('BULL_LISTING_MISSING', 'listing', Prisma.sql`b.id IS NOT NULL`),
    rule('BULL_LISTING_NOT_APPROVED', 'listing', Prisma.sql`b."isApproved"`),
    rule('BULL_LISTING_NOT_PUBLISHED', 'listing', Prisma.sql`b."publishedAt" <= now() + ${publicationGrace}`),
    rule('BULL_NOT_APPROVED', 'source', Prisma.sql`t.status::text = 'APPROVED'`),
    rule('BULL_NEEDS_REVIEW', 'source', Prisma.sql`NOT t."needsHumanReview"`),
    rule('STATION_LISTING_MISSING', 'source', Prisma.sql`l.id IS NOT NULL`),
    rule('STATION_LISTING_NOT_APPROVED', 'source', Prisma.sql`l."isApproved"`),
    rule('STATION_LISTING_NOT_PUBLISHED', 'source', Prisma.sql`l."publishedAt" <= now() + ${publicationGrace}`),
    rule('PROVIDER_INACTIVE', 'source', Prisma.sql`s."isActive"`),
    rule('PROVIDER_UNVERIFIED', 'source', Prisma.sql`s."verificationStatus"::text IN ('PARTNER', 'OFFICIAL')`),
  ];
}

/** Aliases: `p` product, `l` product listing. */
export function productRules(): BlockerRule[] {
  return [
    rule('PRODUCT_LISTING_MISSING', 'listing', Prisma.sql`l.id IS NOT NULL`),
    rule('PRODUCT_LISTING_NOT_APPROVED', 'listing', Prisma.sql`l."isApproved"`),
    rule('PRODUCT_LISTING_NOT_PUBLISHED', 'listing', Prisma.sql`l."publishedAt" <= now() + ${publicationGrace}`),
    rule('PRODUCT_INACTIVE', 'source', Prisma.sql`p."isActive"`),
    rule('PRODUCT_ARCHIVED', 'source', Prisma.sql`p."archivedAt" IS NULL`),
    rule('PRODUCT_NEEDS_REVIEW', 'source', Prisma.sql`NOT p."needsReview"`),
  ];
}

export function rulesFor(type: ShowcaseType, locale: ShowcaseLocale): BlockerRule[] {
  switch (type) {
    case 'guide':
      return guideRules(locale);
    case 'station':
      return stationRules();
    case 'bull':
      return bullRules();
    case 'product':
      return productRules();
  }
}

/** `AND` of every rule — exactly the predicate the public projection applies. */
export function passAllRulesSql(rules: readonly BlockerRule[]): Prisma.Sql {
  return Prisma.join(rules.map((r) => Prisma.sql`(${r.sql})`), ' AND ');
}

/** `text[]` of the codes of every failing rule; empty when the item renders publicly. */
export function blockerArraySql(rules: readonly BlockerRule[]): Prisma.Sql {
  const parts = rules.map((r) => Prisma.sql`CASE WHEN ${r.sql} THEN NULL ELSE ${r.code} END`);
  return Prisma.sql`ARRAY_REMOVE(ARRAY[${Prisma.join(parts, ', ')}], NULL)::text[]`;
}

/** `text[]` of the codes publishing cannot clear — the record itself must change first. */
export function sourceBlockerArraySql(rules: readonly BlockerRule[]): Prisma.Sql {
  return blockerArraySql(rules.filter((r) => r.group === 'source'));
}
