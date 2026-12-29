import { z } from 'zod';

import { getPrisma } from '../../shared/database/prisma.js';
import { NotFoundError } from '../../shared/errors/index.js';

import { listPublicItems } from './public-showcase.repository.js';

export const reviewKinds = ['DOCTOR', 'AI_TECHNICIAN', 'HEALTH_WORKER'] as const;
export type ReviewKind = (typeof reviewKinds)[number];

export const providerKindSchema = z.enum(reviewKinds);

export const reviewsQuerySchema = z
  .object({
    locale: z.enum(['bn', 'en']).default('bn'),
    page: z.coerce.number().int().min(1).max(1000).default(1),
    limit: z.coerce.number().int().min(1).max(30).default(10),
    sort: z.enum(['newest', 'highest', 'lowest']).default('newest'),
  })
  .strict();

export type ReviewsQuery = z.infer<typeof reviewsQuerySchema>;

/** The public projection. Customer identity never enters this shape. */
export interface PublicProviderReview {
  id: string;
  rating: number;
  comment: string | null;
  tags: string[];
  reply: string | null;
  createdAt: Date;
  offeringId: string;
  offeringTitle: string;
}

export interface ReviewRow {
  id: string;
  rating: number;
  comment: string | null;
  tags: string[];
  reply: string | null;
  createdAt: Date;
  offeringId: string;
  offering: { title: string };
}

export function toPublicProviderReview(row: ReviewRow): PublicProviderReview {
  return {
    id: row.id,
    rating: row.rating,
    comment: row.comment,
    tags: row.tags,
    reply: row.reply,
    createdAt: row.createdAt,
    offeringId: row.offeringId,
    offeringTitle: row.offering.title,
  };
}

function orderFor(sort: ReviewsQuery['sort']) {
  if (sort === 'highest') return [{ rating: 'desc' as const }, { createdAt: 'desc' as const }];
  if (sort === 'lowest') return [{ rating: 'asc' as const }, { createdAt: 'desc' as const }];
  return [{ createdAt: 'desc' as const }];
}

/**
 * Approved reviews across a provider's published offerings.
 *
 * Visibility: the provider must be publicly listed (same projection the
 * directory uses), the offering must be active, unhidden and approved, and the
 * review must be APPROVED. An unpublished provider is a 404, not an empty list,
 * so a private record cannot be probed by watching the shape of the response.
 */
export async function listProviderReviews(
  kind: ReviewKind,
  providerId: string,
  query: ReviewsQuery,
): Promise<{ items: PublicProviderReview[]; total: number }> {
  const provider = await listPublicItems({
    locale: query.locale,
    types: ['provider'],
    id: providerId,
    providerKind: kind,
    page: 1,
    limit: 1,
  });
  if (!provider.items[0]) throw new NotFoundError('PUBLIC_ITEM_NOT_FOUND', 'Resource not found');

  const prisma = getPrisma();
  const offerings = await prisma.providerServiceOffering.findMany({
    where: { kind, providerId, isActive: true, adminHidden: false, approval: 'APPROVED' },
    select: { id: true },
    take: 40,
  });
  if (offerings.length === 0) return { items: [], total: 0 };

  const where = { offeringId: { in: offerings.map((offering) => offering.id) }, status: 'APPROVED' as const };
  const [rows, total] = await Promise.all([
    prisma.providerServiceReview.findMany({
      where,
      orderBy: orderFor(query.sort),
      take: query.limit,
      skip: (query.page - 1) * query.limit,
      select: {
        id: true,
        rating: true,
        comment: true,
        tags: true,
        reply: true,
        createdAt: true,
        offeringId: true,
        offering: { select: { title: true } },
      },
    }),
    prisma.providerServiceReview.count({ where }),
  ]);

  return { items: rows.map(toPublicProviderReview), total };
}
