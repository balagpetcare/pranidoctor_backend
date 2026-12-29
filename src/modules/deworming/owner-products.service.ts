/**
 * "Which medicine can I buy for this dose date?" — owner side. Same engine as the vet picker (verified, active, registered
 * for the target + group, pregnancy/lactation-safe, brand-priority order), but returns an owner-safe view:
 * the label dose text is included (shown beside the animal's weight on the dose page), and nothing says why a brand is first.
 *
 * "Not in my shop" = the owner passes `excludeProductIds`; the next brand moves up. No stock is tracked anywhere.
 */
import { getPrisma } from '../../shared/database/prisma.js';
import { fail, ok, type FlowResult } from '../service-flow/result.js';
import { todayKey } from '../vaccination/flock-age.rules.js';
import { loadSubject } from '../vaccination/history.service.js';
import type { SubjectKind } from '../vaccination/subject.adapter.js';

import { computeDose, pickDoseSpec } from './deworm.dose.rules.js';
import { speciesFamilyOf } from './deworm.sponsor.rules.js';
import { pregnancyWindow } from './pregnancy.window.js';
import { suggestProducts, type AnimalRepro } from './product.service.js';
import { applyRotation } from './rotation.service.js';

export interface OwnerBrandView {
  id: string;
  brandNameEn: string;
  brandNameBn: string;
  companyNameBn: string | null;
  dosageForm: string | null;
  strengthText: string | null;
  routeBn: string | null;
  /** Exactly as printed on the label — never computed or reworded here. */
  labelDoseText: string | null;
  /** Vet-verified pregnancy / lactation note, if any. */
  reproNoteBn: string | null;
  /** Computed from the product's vet-verified dose spec and the weight; ok:false carries the reason text to show instead. null = no spec set. */
  dose: { ok: true; amountBn: string; basisBn: string } | { ok: false; reason: string; messageBn: string } | null;
  meatDays: number | 'PROHIBITED' | null;
  milkHours: number | 'PROHIBITED' | null;
  eggDays: number | 'PROHIBITED' | null;
  /** MRP of the first priced pack. */
  priceBdt: number | null;
  /** Effective date of the MRP row used for priceBdt. */
  priceAsOfKey: string | null;
  packLabel: string | null;
  /** Pack / label photo (relative `/api/mobile/uploads/<id>`); null = no photo on file. */
  imageUrl: string | null;
}
export interface OwnerBrandList {
  /** Weight the doses were computed for (kg); null = unknown. */
  weightKg: number | null;
  brands: OwnerBrandView[];
  /**
   * GROUP_UNKNOWN: the animal's group is not set, so nothing can be matched safely.
   * STATE_UNKNOWN: pregnancy / milking is still unanswered, so the strict label gate hides every medicine.
   * NO_SAFE_PRODUCT: nothing verified is allowed for this animal's state (e.g. milking / pregnant) right now.
   */
  reason: 'GROUP_UNKNOWN' | 'STATE_UNKNOWN' | 'NO_SAFE_PRODUCT' | 'PREGNANCY_WINDOW' | null;
}

const repro = (v: unknown, allowed: readonly string[]): string => (typeof v === 'string' && allowed.includes(v) ? v : 'UNKNOWN');

export async function ownerBrandsForItem(customerId: string, kind: SubjectKind, subjectId: string, itemId: string, excludeProductIds: readonly string[], weightOverrideKg: number | null = null, now: Date = new Date()): Promise<FlowResult<OwnerBrandList>> {
  const item = await getPrisma().dewormPlanItem.findFirst({
    where: { id: itemId, status: 'PLANNED', plan: { customerId, subjectKind: kind, subjectId, status: { in: ['AUTHORIZED', 'DRAFT'] } } },
    select: { target: { select: { code: true } }, plan: { select: { snapshotJson: true } } },
  });
  if (!item) return fail(404, 'ITEM_NOT_FOUND', 'এই কৃমিনাশকের তারিখটি পাওয়া যায়নি।');
  const snap = (item.plan.snapshotJson ?? {}) as { subject?: { groupCode?: string | null; reproductiveState?: string; lactationState?: string }; weight?: { kg?: number } | null };
  // The animal's CURRENT answers (group, pregnancy, milking) win over the plan snapshot, which is frozen when the plan was drawn up.
  const loaded = await loadSubject(customerId, kind, subjectId, now);
  const live = loaded.ok ? loaded.data.subject : null;
  const groupCode = live?.groupCode ?? snap.subject?.groupCode ?? null;
  const weightKg = weightOverrideKg && weightOverrideKg > 0 ? weightOverrideKg : typeof snap.weight?.kg === 'number' && snap.weight.kg > 0 ? snap.weight.kg : null;
  if (!groupCode) return ok({ weightKg, brands: [], reason: 'GROUP_UNKNOWN' });
  const animal = {
    reproductiveState: repro(live?.reproductiveState ?? snap.subject?.reproductiveState, ['PREGNANT', 'NOT_PREGNANT', 'NOT_APPLICABLE']),
    lactationState: repro(live?.lactationState ?? snap.subject?.lactationState, ['LACTATING', 'NOT_LACTATING', 'NOT_APPLICABLE']),
  } as AnimalRepro;
  // Pregnant: the 45-day windows are closed to every dewormer; inside the open middle part the product's MID policy decides.
  if (animal.reproductiveState === 'PREGNANT') {
    const w = pregnancyWindow(live?.conceptionKey ?? null, live?.speciesCode ?? null, todayKey(now));
    if (!w.open) return ok({ weightKg, brands: [], reason: w.reason === 'DATE_UNKNOWN' ? 'STATE_UNKNOWN' : 'PREGNANCY_WINDOW' });
    animal.pregnancyStage = 'MID';
  }
  const [list, grp] = await Promise.all([
    suggestProducts(item.target.code, groupCode, animal, now, { excludeProductIds }),
    getPrisma().vaccinationGroup.findUnique({ where: { code: groupCode }, select: { speciesCode: true } }),
  ]);
  const family = speciesFamilyOf(grp?.speciesCode);
  const rotatedList = await applyRotation(item.target.code, family, kind, subjectId, list);
  const brands: OwnerBrandView[] = rotatedList.map((p) => {
    const spec = pickDoseSpec(p.doseSpec, family, item.target.code);
    const d = spec ? computeDose(spec, weightKg) : null;
    const pack = p.packs.find((x) => x.currentPriceBdt !== null) ?? null;
    return {
      id: p.id, brandNameEn: p.brandNameEn, brandNameBn: p.brandNameBn, companyNameBn: p.companyNameBn, dosageForm: p.dosageForm, strengthText: p.strengthText, routeBn: p.routeBn, labelDoseText: p.labelDoseText, reproNoteBn: p.reproNoteBn,
      dose: d ? (d.ok ? { ok: true as const, amountBn: d.amountBn, basisBn: d.basisBn } : { ok: false as const, reason: d.reason, messageBn: d.messageBn }) : null,
      meatDays: p.meatDays, milkHours: p.milkHours, eggDays: p.eggDays,
      imageUrl: p.labelImageFileIds[0] ? `/api/mobile/uploads/${p.labelImageFileIds[0]}` : null,
      priceBdt: pack?.currentPriceBdt ?? null, priceAsOfKey: pack?.priceAsOfKey ?? null, packLabel: pack ? (pack.packLabel ?? `${pack.quantity} ${pack.unit}`) : null,
    };
  });
  const stateUnknown = animal.reproductiveState === 'UNKNOWN' || animal.lactationState === 'UNKNOWN';
  const reason = brands.length > 0 ? null : stateUnknown ? 'STATE_UNKNOWN' : 'NO_SAFE_PRODUCT';
  return ok({ weightKg, brands, reason });
}
