/**
 * Which bull a semen service listing sells.
 *
 * A `SemenServiceTemplate` carried a provider and a product kind but no bull, so "the listings for this bull"
 * could only be answered by matching a free-text product name — a guess, and a wrong one as soon as a provider
 * had two templates whose names overlapped. `bullId` makes the relationship a fact, and this module is the only
 * place it is written: the company says which of its own bulls a listing belongs to, both ids are re-checked
 * against the session's provider, and the change is audited.
 *
 * The link is deliberately writable without the admin review queue. A price change moves money, so it goes to
 * review; "these straws are from Gyr-42" is a fact about the company's own catalogue, and making a super admin
 * confirm it would only teach companies to leave it unset.
 */
import { z } from 'zod';

import type { Prisma } from '../../generated/prisma/index.js';
import { getPrisma } from '../../shared/database/prisma.js';

import type { SvcOk } from './organization.service.js';
import { recordAdminAudit } from './portal-audit.js';
import { noteMissedLookup, ownBull, semenFail, semenNotFound, type SemenFail, type SemenScope } from './semen-scope.js';

const MAX_TEMPLATES = 500;
const MAX_LINKS = 5_000;

export const setTemplateBullBodySchema = z
  .object({
    bullId: z.string().trim().min(1).max(64).nullable(),
  })
  .strict();

export type TemplateListing = {
  templateId: string;
  internalName: string;
  productKind: string;
  approvalStatus: string;
  isActive: boolean;
  /** A technician can pick this listing right now: active **and** approved, the same pair the catalog queries. */
  bookable: boolean;
  /** A price change is waiting for a second admin; the numbers below are still the approved ones. */
  pendingReview: boolean;
  basePrice: number;
  offerPrice: number | null;
  discountPercent: number | null;
  /** What the farmer pays: the offer price, else the base price less the discount, else the base price. */
  effectivePrice: number;
  technicianCount: number;
};

const money = (value: Prisma.Decimal | null): number | null => (value === null ? null : Number(value));

const round2 = (value: number): number => Math.round(value * 100) / 100;

export function effectivePrice(template: {
  basePrice: Prisma.Decimal | null;
  offerPrice: Prisma.Decimal | null;
  discountPercent: Prisma.Decimal | null;
}): number {
  const base = money(template.basePrice) ?? 0;
  const offer = money(template.offerPrice);
  if (offer !== null) return round2(offer);
  const discount = money(template.discountPercent);
  return discount === null ? round2(base) : round2(base * (1 - discount / 100));
}

const listingSelect = {
  id: true,
  internalName: true,
  semenProductKind: true,
  approvalStatus: true,
  isActive: true,
  pendingChangeJson: true,
  defaultBasePrice: true,
  defaultOfferPrice: true,
  defaultDiscountPercent: true,
} as const;

type ListingRow = Prisma.SemenServiceTemplateGetPayload<{ select: typeof listingSelect }>;

export function serializeListing(row: ListingRow, technicianCount: number): TemplateListing {
  return {
    templateId: row.id,
    internalName: row.internalName,
    productKind: row.semenProductKind,
    approvalStatus: row.approvalStatus,
    isActive: row.isActive,
    bookable: row.isActive && row.approvalStatus === 'APPROVED',
    pendingReview: row.pendingChangeJson !== null,
    basePrice: money(row.defaultBasePrice) ?? 0,
    offerPrice: money(row.defaultOfferPrice),
    discountPercent: money(row.defaultDiscountPercent),
    effectivePrice: effectivePrice({
      basePrice: row.defaultBasePrice,
      offerPrice: row.defaultOfferPrice,
      discountPercent: row.defaultDiscountPercent,
    }),
    technicianCount,
  };
}

/**
 * The listings of one or more bulls, with the adoption count the per-bull view shows next to the price.
 *
 * `bullIds` are already scoped by the caller (`ownBull` / a `bullWhere(scope)` query), so this does not repeat
 * the tenant filter — but it does filter on the provider, which is what stops a stale `bullId` pointing at
 * another provider's bull from surfacing here.
 */
export async function templateListingsForBulls(scope: SemenScope, bullIds: string[]): Promise<Map<string, TemplateListing[]>> {
  return listingsByBullForProvider(scope.semenProviderId, bullIds);
}

/**
 * The same read keyed by provider instead of by scope. Needed by the cross-provider admin register, which holds
 * a set of bull ids from many providers at once and would otherwise have to rebuild this query per company.
 */
export async function listingsByBullForProvider(
  semenProviderId: string,
  bullIds: string[],
): Promise<Map<string, TemplateListing[]>> {
  const byBull = new Map<string, TemplateListing[]>();
  if (bullIds.length === 0) return byBull;
  const prisma = getPrisma();

  const rows = await prisma.semenServiceTemplate.findMany({
    where: { semenProviderId, bullId: { in: bullIds } },
    orderBy: [{ internalName: 'asc' }],
    take: MAX_TEMPLATES,
    select: { ...listingSelect, bullId: true },
  });
  if (rows.length === 0) return byBull;

  const adoption = await prisma.aiTechnicianService.findMany({
    where: { semenServiceTemplateId: { in: rows.map((row) => row.id) } },
    take: MAX_LINKS,
    select: { semenServiceTemplateId: true },
  });
  const counts = new Map<string, number>();
  for (const service of adoption) {
    if (!service.semenServiceTemplateId) continue;
    counts.set(service.semenServiceTemplateId, (counts.get(service.semenServiceTemplateId) ?? 0) + 1);
  }

  for (const row of rows) {
    if (!row.bullId) continue;
    const list = byBull.get(row.bullId) ?? [];
    list.push(serializeListing(row, counts.get(row.id) ?? 0));
    byBull.set(row.bullId, list);
  }
  return byBull;
}

/** A template of this provider, or null. Another provider's template id is indistinguishable from a typo. */
async function ownTemplate(scope: SemenScope, templateId: string): Promise<ListingRow | null> {
  const row = await getPrisma().semenServiceTemplate.findFirst({
    where: { id: templateId, semenProviderId: scope.semenProviderId },
    select: listingSelect,
  });
  if (row) return row;
  await noteMissedLookup(scope, 'semenServiceTemplate', templateId);
  return null;
}

/**
 * Point a listing at one of the company's bulls, or at none.
 *
 * `null` is a real answer: a mixed-straw or a provider-wide product belongs to no single bull, and forcing a
 * choice would put straws under a bull they did not come from.
 */
export async function setTemplateBull(
  scope: SemenScope,
  templateId: string,
  input: unknown,
  request?: Request,
): Promise<SvcOk<{ templateId: string; bullId: string | null; bullCode: string | null }> | SemenFail> {
  const parsed = setTemplateBullBodySchema.safeParse(input);
  if (!parsed.success) {
    return semenFail(422, 'INVALID_INPUT', parsed.error.issues[0]?.message ?? 'ষাঁড়ের আইডি সঠিক নয়।');
  }
  const template = await ownTemplate(scope, templateId);
  if (!template) return semenNotFound('টেমপ্লেট');

  const bullId = parsed.data.bullId;
  let bullCode: string | null = null;
  if (bullId) {
    const bull = await ownBull(scope, bullId);
    if (!bull) return semenNotFound('ষাঁড়');
    bullCode = bull.code;
  }

  await getPrisma().semenServiceTemplate.update({ where: { id: template.id }, data: { bullId } });

  await recordAdminAudit({
    actorUserId: scope.actorUserId,
    actorRole: scope.actorRole,
    action: bullId ? 'SEMEN_TEMPLATE_BULL_LINKED' : 'SEMEN_TEMPLATE_BULL_UNLINKED',
    targetType: 'SemenServiceTemplate',
    targetId: template.id,
    organizationId: scope.organizationId,
    after: { bullId, bullCode, internalName: template.internalName },
    ...(request ? { request } : {}),
  });

  return { ok: true, value: { templateId: template.id, bullId, bullCode } };
}
