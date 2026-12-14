/**
 * Admin preview of what a vet would see for one brand-priority row. Runs the REAL suggestProducts (same eligibility,
 * pregnancy/lactation gate and ranking), so the preview can never disagree with the vet's screen.
 * Kept apart from sponsor.service.ts because product.service already imports that file.
 */
import { getPrisma } from '../../shared/database/prisma.js';

import { genericKeyOf, speciesFamilyOf } from './deworm.sponsor.rules.js';
import { suggestProducts, type AnimalRepro } from './product.service.js';

export interface PreviewOptions {
  groups: Array<{ code: string; nameBn: string }>;
  targets: Array<{ code: string; nameBn: string }>;
}

/** Groups (of this species family) and targets that at least one brand of the row is registered for. */
export async function previewOptions(genericKey: string, dosageForm: string, speciesFamily: string): Promise<PreviewOptions> {
  const prisma = getPrisma();
  const [products, groups, targets] = await Promise.all([
    prisma.dewormProduct.findMany({ where: { dosageForm }, select: { genericNameEn: true, groupCodes: true, targetCodes: true } }),
    prisma.vaccinationGroup.findMany({ select: { code: true, speciesCode: true, nameBn: true } }),
    prisma.dewormTarget.findMany({ select: { code: true, nameBn: true }, orderBy: { sortOrder: 'asc' } }),
  ]);
  const rows = products.filter((p) => genericKeyOf(p.genericNameEn) === genericKey);
  const gc = new Set(rows.flatMap((p) => p.groupCodes));
  const tc = new Set(rows.flatMap((p) => p.targetCodes));
  return {
    groups: groups.filter((g) => gc.has(g.code) && speciesFamilyOf(g.speciesCode) === speciesFamily).map((g) => ({ code: g.code, nameBn: g.nameBn })),
    targets: targets.filter((t) => tc.has(t.code)).map((t) => ({ code: t.code, nameBn: t.nameBn })),
  };
}

export interface PreviewInput {
  genericKey: string; dosageForm: string; speciesFamily: string; targetCode: string; groupCode: string;
  animal: AnimalRepro; excludeProductIds: string[];
}
export interface PreviewResult {
  shown: Array<{ productId: string; brandNameEn: string; companyNameBn: string | null }>;
  /** Ranked brands that do not appear, with the reason. */
  hidden: Array<{ productId: string; brandNameEn: string; rank: number; reason: 'EXCLUDED' | 'NOT_ELIGIBLE' }>;
}

export async function previewSuggest(i: PreviewInput): Promise<PreviewResult> {
  const prisma = getPrisma();
  const all = await suggestProducts(i.targetCode, i.groupCode, i.animal, new Date(), { excludeProductIds: i.excludeProductIds });
  const shown = all.filter((p) => p.dosageForm === i.dosageForm && genericKeyOf(p.genericNameEn) === i.genericKey)
    .map((p) => ({ productId: p.id, brandNameEn: p.brandNameEn, companyNameBn: p.companyNameBn }));
  const shownIds = new Set(shown.map((s) => s.productId));
  const list = await prisma.dewormSponsorList.findUnique({
    where: { genericKey_dosageForm_speciesFamily: { genericKey: i.genericKey, dosageForm: i.dosageForm, speciesFamily: i.speciesFamily } },
    include: { entries: { orderBy: { rank: 'asc' }, include: { product: { select: { brandNameEn: true } } } } },
  });
  const excluded = new Set(i.excludeProductIds);
  const hidden = (list?.entries ?? []).filter((e) => !shownIds.has(e.productId)).map((e) => ({
    productId: e.productId, brandNameEn: e.product.brandNameEn, rank: e.rank, reason: (excluded.has(e.productId) ? 'EXCLUDED' : 'NOT_ELIGIBLE') as 'EXCLUDED' | 'NOT_ELIGIBLE',
  }));
  return { shown, hidden };
}
