/**
 * Deworming products. Label dose and withdrawal live here (from the registered label) — never in rules
 * or code. Only VERIFIED, active, in-date products registered for the target + group are ever offered
 * to a vet or attached to a plan; owners never see a product list.
 */
import { getPrisma } from '../../shared/database/prisma.js';
import { Prisma } from '../../generated/prisma/index.js';
import { coerceDoseEntries, validateDoseEntries, type DoseSpecEntry } from './deworm.dose.rules.js';
import { fail, ok, type FlowResult } from '../service-flow/result.js';
import { keyFromDbDate, todayKey, type DateKey } from '../vaccination/flock-age.rules.js';
import type { SubjectKind } from '../vaccination/subject.adapter.js';

import { normalizeReproPolicy, reproductiveBlock } from '../vaccination/product.rules.js';

import {
  PRODUCT_ELIGIBILITY_BN,
  classifyBulkRow,
  policyForStage,
  suggestReproFromNote,
  currentPrice,
  parseBulkPriceCsv,
  productEligibility,
  toProductWithdrawal,
  validatePack,
  validatePriceAmount,
  validateVocab,
  validateWithdrawalInput,
  isPriceKind,
  type BulkAction,
  type PregnancyStage,
  type ReproPolicy,
  type ReproSuggestion,
  type StagePolicies,
  type BulkPriceRow,
  type DewormProductRow,
  type PackInput,
} from './deworm.product.rules.js';
import { checkWithdrawal, type WithdrawalIntent, type WithdrawalResult } from './deworming.safety.js';
import { rankProducts, speciesFamilyOf } from './deworm.sponsor.rules.js';
import { loadSponsorListsForRanking } from './sponsor.service.js';

const toDbDate = (key: DateKey): Date => new Date(`${key}T00:00:00.000Z`);
const isDateKey = (s: unknown): s is DateKey => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);

export interface DewormProductInput {
  code: string;
  brandNameBn: string;
  brandNameEn: string;
  genericNameBn: string;
  genericNameEn: string;
  companyId?: string | null;
  targetCodes: string[];
  groupCodes: string[];
  drugClass?: string | null;
  routeBn?: string | null;
  labelDoseText?: string | null;
  ageRestrictionText?: string | null;
  meatDays?: number | null;
  meatProhibited?: boolean;
  milkHours?: number | null;
  milkProhibited?: boolean;
  eggDays?: number | null;
  eggProhibited?: boolean;
  registrationNumber?: string | null;
  registrationExpiryKey?: DateKey | null;
  labelVersion?: string | null;
  labelUrl?: string | null;
  /** Label policy; UNKNOWN (default) blocks pregnant / lactating / unknown-state animals. */
  pregnancyPolicy?: string;
  /** Per-stage policies; when any is set, pregnancyPolicy is derived from them (strictest combination). */
  pregnancyEarlyPolicy?: string;
  pregnancyMidPolicy?: string;
  pregnancyLatePolicy?: string;
  lactationPolicy?: string;
  reproNoteBn?: string | null;
  useCategories?: string[];
  parasiteClasses?: string[];
  dosageForm?: string | null;
  strengthText?: string | null;
  sourceNote?: string | null;
  /** UploadedFile ids (ADMIN_DEWORM_LABEL). Omitted = leave unchanged on update. */
  labelImageFileIds?: string[];
  /** Structured label doses per species/target; null or [] clears them, undefined leaves them unchanged. */
  doseSpec?: DoseSpecEntry[] | null;
}

/** Label photos must be real, active uploads made for this purpose (no arbitrary file ids). */
async function checkLabelImages(ids: string[] | undefined): Promise<FlowResult<true>> {
  if (!ids || ids.length === 0) return ok(true);
  const unique = [...new Set(ids)];
  if (unique.length > 8) return fail(400, 'LABEL_IMAGES_TOO_MANY', 'লেবেলের ছবি সর্বোচ্চ ৮টি।');
  const n = await getPrisma().uploadedFile.count({ where: { id: { in: unique }, fileCategory: 'ADMIN_DEWORM_LABEL', status: 'ACTIVE' } });
  return n === unique.length ? ok(true) : fail(400, 'LABEL_IMAGE_INVALID', 'লেবেলের কোনো ছবি বৈধ নয়; আবার আপলোড করুন।');
}

async function checkCodes(targetCodes: string[], groupCodes: string[]): Promise<FlowResult<true>> {
  const prisma = getPrisma();
  const [t, g] = await Promise.all([prisma.dewormTarget.count({ where: { code: { in: targetCodes } } }), prisma.vaccinationGroup.count({ where: { code: { in: groupCodes } } })]);
  if (t !== new Set(targetCodes).size) return fail(400, 'TARGET_CODE_UNKNOWN', 'এক বা একাধিক কৃমির ধরনের কোড অজানা।');
  if (g !== new Set(groupCodes).size) return fail(400, 'GROUP_CODE_UNKNOWN', 'এক বা একাধিক গ্রুপের কোড অজানা।');
  return ok(true);
}

function validate(i: DewormProductInput): string | null {
  for (const v of [i.brandNameBn, i.brandNameEn, i.genericNameBn, i.genericNameEn]) {
    if (!v || v.trim().length === 0 || v.length > 200) return 'ব্র্যান্ড ও জেনেরিক নাম (বাংলা ও ইংরেজি) আবশ্যক।';
  }
  if (!/^[A-Z0-9_]{3,64}$/.test(i.code)) return 'কোড বড় হাতের ইংরেজি/সংখ্যা/_ হতে হবে।';
  if (i.targetCodes.length === 0 || i.groupCodes.length === 0) return 'কমপক্ষে একটি কৃমির ধরন ও একটি গ্রুপ দিন।';
  if (i.registrationExpiryKey && !isDateKey(i.registrationExpiryKey)) return 'নিবন্ধনের মেয়াদ তারিখ সঠিক নয়।';
  if (i.doseSpec && i.doseSpec.length > 0) {
    const issues = validateDoseEntries(i.doseSpec);
    if (issues.length > 0) return `ডোজের তথ্য: ${issues[0]}`;
  }
  return validateVocab(i) ?? validateWithdrawalInput({ meatDays: i.meatDays ?? null, milkHours: i.milkHours ?? null, eggDays: i.eggDays ?? null });
}

/** Overall pregnancy policy as stored: derived from the stage policies when any is set, else the single value given. */
function derivedPregnancy(i: Pick<DewormProductInput, 'pregnancyPolicy' | 'pregnancyEarlyPolicy' | 'pregnancyMidPolicy' | 'pregnancyLatePolicy'>): ReproPolicy {
  const s: StagePolicies = { early: normalizeReproPolicy(i.pregnancyEarlyPolicy), mid: normalizeReproPolicy(i.pregnancyMidPolicy), late: normalizeReproPolicy(i.pregnancyLatePolicy) };
  return policyForStage('UNKNOWN', s, normalizeReproPolicy(i.pregnancyPolicy));
}

const data = (i: DewormProductInput) => ({
  code: i.code,
  brandNameBn: i.brandNameBn.trim(),
  brandNameEn: i.brandNameEn.trim(),
  genericNameBn: i.genericNameBn.trim(),
  genericNameEn: i.genericNameEn.trim(),
  companyId: i.companyId ?? null,
  targetCodes: [...new Set(i.targetCodes)],
  groupCodes: [...new Set(i.groupCodes)],
  drugClass: i.drugClass?.trim() || null,
  routeBn: i.routeBn ?? null,
  labelDoseText: i.labelDoseText ?? null,
  ageRestrictionText: i.ageRestrictionText ?? null,
  meatDays: i.meatDays ?? null,
  meatProhibited: i.meatProhibited ?? false,
  milkHours: i.milkHours ?? null,
  milkProhibited: i.milkProhibited ?? false,
  eggDays: i.eggDays ?? null,
  eggProhibited: i.eggProhibited ?? false,
  registrationNumber: i.registrationNumber ?? null,
  registrationExpiry: i.registrationExpiryKey ? toDbDate(i.registrationExpiryKey) : null,
  labelVersion: i.labelVersion ?? null,
  labelUrl: i.labelUrl ?? null,
  pregnancyEarlyPolicy: normalizeReproPolicy(i.pregnancyEarlyPolicy),
  pregnancyMidPolicy: normalizeReproPolicy(i.pregnancyMidPolicy),
  pregnancyLatePolicy: normalizeReproPolicy(i.pregnancyLatePolicy),
  pregnancyPolicy: derivedPregnancy(i),
  lactationPolicy: normalizeReproPolicy(i.lactationPolicy),
  reproNoteBn: i.reproNoteBn ?? null,
  useCategories: [...new Set(i.useCategories ?? [])],
  parasiteClasses: [...new Set(i.parasiteClasses ?? [])],
  dosageForm: i.dosageForm ?? null,
  strengthText: i.strengthText ?? null,
  sourceNote: i.sourceNote ?? null,
  ...(i.labelImageFileIds !== undefined ? { labelImageFileIds: [...new Set(i.labelImageFileIds)] } : {}),
  ...(i.doseSpec !== undefined ? { doseSpec: i.doseSpec && i.doseSpec.length > 0 ? (JSON.parse(JSON.stringify(i.doseSpec)) as never) : Prisma.DbNull } : {}),
});

// ── admin ────────────────────────────────────────────────────────────────────

export async function adminListProducts() {
  return getPrisma().dewormProduct.findMany({
    orderBy: [{ brandNameEn: 'asc' }],
    include: {
      company: { select: { id: true, nameBn: true, nameEn: true } },
      packs: { orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }], include: { prices: { orderBy: { effectiveFrom: 'desc' } } } },
    },
  });
}

export async function adminCreateProduct(input: DewormProductInput): Promise<FlowResult<{ id: string }>> {
  const bad = validate(input);
  if (bad) return fail(400, 'PRODUCT_INVALID', bad);
  const codes = await checkCodes(input.targetCodes, input.groupCodes);
  if (!codes.ok) return codes;
  const imgs = await checkLabelImages(input.labelImageFileIds);
  if (!imgs.ok) return imgs;
  const prisma = getPrisma();
  if (await prisma.dewormProduct.findUnique({ where: { code: input.code } })) return fail(409, 'PRODUCT_EXISTS', 'এই কোডে প্রোডাক্ট আছে।');
  const row = await prisma.dewormProduct.create({ data: data(input) });
  return ok({ id: row.id });
}

/** Editing a VERIFIED product drops it back to UNVERIFIED — dose/withdrawal must be re-checked against the label. */
export async function adminUpdateProduct(id: string, input: DewormProductInput): Promise<FlowResult<{ id: string; verification: string }>> {
  const bad = validate(input);
  if (bad) return fail(400, 'PRODUCT_INVALID', bad);
  const codes = await checkCodes(input.targetCodes, input.groupCodes);
  if (!codes.ok) return codes;
  const imgs = await checkLabelImages(input.labelImageFileIds);
  if (!imgs.ok) return imgs;
  const prisma = getPrisma();
  const cur = await prisma.dewormProduct.findUnique({ where: { id } });
  if (!cur) return fail(404, 'PRODUCT_NOT_FOUND', 'প্রোডাক্ট পাওয়া যায়নি।');
  const row = await prisma.dewormProduct.update({
    where: { id },
    data: { ...data(input), ...(cur.verification === 'VERIFIED' ? { verification: 'UNVERIFIED' as const, verifiedAt: null, verifiedByUserId: null } : {}), submittedAt: null, submittedByUserId: null, vetReviewedAt: null, vetReviewedByUserId: null, vetReviewHash: null },
  });
  return ok({ id: row.id, verification: row.verification });
}

type ReadinessRow = {
  registrationNumber: string | null; registrationExpiry: Date | null; labelVersion: string | null; labelDoseText: string | null;
  labelImageFileIds: string[]; groupCodes: string[]; pregnancyPolicy: string | null; lactationPolicy: string | null;
};

/** What every product must have before it can be reviewed or verified (shared by submit, vet review and final approval). */
export async function productReadiness(p: ReadinessRow, now: Date = new Date()): Promise<FlowResult<true>> {
  if (!p.registrationNumber || !p.registrationExpiry || !p.labelVersion) return fail(409, 'VERIFY_INCOMPLETE', 'যাচাইয়ের আগে নিবন্ধন নম্বর, মেয়াদ ও লেবেল ভার্সন আবশ্যক।');
  if (keyFromDbDate(p.registrationExpiry) < todayKey(now)) return fail(409, 'REGISTRATION_EXPIRED', 'নিবন্ধনের মেয়াদ শেষ।');
  if (!p.labelDoseText || p.labelDoseText.trim().length === 0) return fail(409, 'VERIFY_INCOMPLETE', 'যাচাইয়ের আগে লেবেলের ডোজ লিখুন।');
  if (p.labelImageFileIds.length === 0) return fail(409, 'VERIFY_LABEL_PHOTO_MISSING', 'যাচাইয়ের আগে প্রোডাক্টের লেবেলের অন্তত একটি ছবি আপলোড করুন।');
  // Per-animal groups (cattle, goat, dog …) can be pregnant/lactating: the label policy must be decided explicitly.
  const animalGroups = await getPrisma().vaccinationGroup.count({ where: { code: { in: p.groupCodes }, unit: 'ANIMAL' } });
  if (animalGroups > 0 && (normalizeReproPolicy(p.pregnancyPolicy) === 'UNKNOWN' || normalizeReproPolicy(p.lactationPolicy) === 'UNKNOWN')) {
    return fail(409, 'VERIFY_REPRO_POLICY_MISSING', 'গর্ভাবস্থা ও দুগ্ধবতী অবস্থায় ব্যবহারের নীতি (লেবেল অনুযায়ী) ঠিক না করে যাচাই করা যাবে না।');
  }
  return ok(true);
}

/**
 * Direct status changes. VERIFIED is NOT available here: a product becomes VERIFIED only through the
 * verification center (submit → vet review → final approval), which keeps an audit trail.
 */
export async function adminSetVerification(id: string, to: 'VERIFIED' | 'UNVERIFIED' | 'WITHDRAWN', _actorUserId: string, _now: Date = new Date()): Promise<FlowResult<{ verification: string }>> {
  if (to === 'VERIFIED') return fail(409, 'USE_VERIFICATION_CENTER', 'প্রোডাক্ট যাচাই এখন “ভেরিফিকেশন সেন্টার” থেকে হয় (জমা → ডাক্তারের রিভিউ → চূড়ান্ত অনুমোদন)।');
  const prisma = getPrisma();
  const p = await prisma.dewormProduct.findUnique({ where: { id }, select: { id: true } });
  if (!p) return fail(404, 'PRODUCT_NOT_FOUND', 'প্রোডাক্ট পাওয়া যায়নি।');
  await prisma.dewormProduct.update({
    where: { id },
    data: { verification: to, verifiedAt: null, verifiedByUserId: null, submittedAt: null, submittedByUserId: null, vetReviewedAt: null, vetReviewedByUserId: null, vetReviewHash: null },
  });
  return ok({ verification: to });
}

export async function adminSetActive(id: string, isActive: boolean): Promise<FlowResult<{ isActive: boolean }>> {
  const r = await getPrisma().dewormProduct.updateMany({ where: { id }, data: { isActive } });
  return r.count ? ok({ isActive }) : fail(404, 'PRODUCT_NOT_FOUND', 'প্রোডাক্ট পাওয়া যায়নি।');
}

export async function adminDeleteProduct(id: string): Promise<FlowResult<{ deleted: true }>> {
  const prisma = getPrisma();
  const [ev, pi] = await Promise.all([prisma.dewormEvent.count({ where: { productId: id } }), prisma.dewormPlanItem.count({ where: { productId: id } })]);
  if (ev + pi > 0) return fail(409, 'PRODUCT_IN_USE', 'ইতিহাস/প্ল্যানে ব্যবহৃত প্রোডাক্ট মোছা যায় না; নিষ্ক্রিয় বা বাতিল করুন।');
  const r = await prisma.dewormProduct.deleteMany({ where: { id } });
  return r.count ? ok({ deleted: true }) : fail(404, 'PRODUCT_NOT_FOUND', 'প্রোডাক্ট পাওয়া যায়নি।');
}

// ── vet-facing ───────────────────────────────────────────────────────────────

export interface DewormProductView {
  id: string;
  brandNameBn: string;
  brandNameEn: string;
  genericNameBn: string;
  genericNameEn: string;
  companyNameBn: string | null;
  drugClass: string | null;
  routeBn: string | null;
  /** Exactly as printed on the label. */
  labelDoseText: string | null;
  ageRestrictionText: string | null;
  /** null = not on file (unknown, not zero). 'PROHIBITED' = label does not allow this use. */
  meatDays: number | 'PROHIBITED' | null;
  milkHours: number | 'PROHIBITED' | null;
  eggDays: number | 'PROHIBITED' | null;
  registrationNumber: string | null;
  dosageForm: string | null;
  strengthText: string | null;
  pregnancyPolicy: string;
  pregnancyEarlyPolicy: string;
  pregnancyMidPolicy: string;
  pregnancyLatePolicy: string;
  /** Hint only (from the formulary sentence); never applied automatically. */
  reproSuggestion: ReproSuggestion;
  lactationPolicy: string;
  reproNoteBn: string | null;
  /** Structured label doses per species/target (vet-verified with the product); [] = not set. */
  doseSpec: DoseSpecEntry[];
  /** UploadedFile ids of the pack / label photos (first = cover). [] = none. */
  labelImageFileIds: string[];
  /** Sellable packs with the price in force today (approximate; markets vary). */
  packs: Array<{ id: string; packType: string; quantity: number; unit: string; packLabel: string | null; currentPriceBdt: number | null; priceAsOfKey: DateKey | null }>;
}

type Row = Awaited<ReturnType<typeof loadRow>>;
const VIEW_INCLUDE = {
  company: { select: { nameBn: true } },
  packs: { where: { isActive: true }, orderBy: [{ sortOrder: 'asc' as const }, { createdAt: 'asc' as const }], include: { prices: true } },
};
async function loadRow(id: string) {
  return getPrisma().dewormProduct.findUnique({ where: { id }, include: VIEW_INCLUDE });
}

const eligibilityRow = (p: NonNullable<Row>): DewormProductRow => ({
  verification: p.verification,
  isActive: p.isActive,
  registrationExpiryKey: p.registrationExpiry ? keyFromDbDate(p.registrationExpiry) : null,
  targetCodes: p.targetCodes,
  groupCodes: p.groupCodes,
  meatDays: p.meatDays,
  meatProhibited: p.meatProhibited,
  milkHours: p.milkHours,
  milkProhibited: p.milkProhibited,
  eggDays: p.eggDays,
  eggProhibited: p.eggProhibited,
});

const toView = (p: NonNullable<Row>, now: Date): DewormProductView => {
  const w = toProductWithdrawal(eligibilityRow(p));
  const today = todayKey(now);
  return {
    id: p.id,
    brandNameBn: p.brandNameBn,
    labelImageFileIds: p.labelImageFileIds ?? [],
    brandNameEn: p.brandNameEn,
    genericNameBn: p.genericNameBn,
    genericNameEn: p.genericNameEn,
    companyNameBn: p.company?.nameBn ?? null,
    drugClass: p.drugClass,
    routeBn: p.routeBn,
    labelDoseText: p.labelDoseText,
    ageRestrictionText: p.ageRestrictionText,
    meatDays: w.meatDays,
    milkHours: w.milkHours,
    eggDays: w.eggDays,
    registrationNumber: p.registrationNumber,
    dosageForm: p.dosageForm,
    strengthText: p.strengthText,
    pregnancyPolicy: normalizeReproPolicy(p.pregnancyPolicy),
    pregnancyEarlyPolicy: normalizeReproPolicy(p.pregnancyEarlyPolicy),
    pregnancyMidPolicy: normalizeReproPolicy(p.pregnancyMidPolicy),
    pregnancyLatePolicy: normalizeReproPolicy(p.pregnancyLatePolicy),
    reproSuggestion: suggestReproFromNote(p.sourceNote),
    lactationPolicy: normalizeReproPolicy(p.lactationPolicy),
    reproNoteBn: p.reproNoteBn,
    doseSpec: coerceDoseEntries(p.doseSpec),
    packs: p.packs.map((k) => {
      const cur = currentPrice(k.prices.map((x) => ({ priceKind: x.priceKind, amountBdt: Number(x.amountBdt.toString()), effectiveFromKey: keyFromDbDate(x.effectiveFrom) })), today);
      return { id: k.id, packType: k.packType, quantity: Number(k.quantity.toString()), unit: k.unit, packLabel: k.packLabel, currentPriceBdt: cur?.amountBdt ?? null, priceAsOfKey: cur?.effectiveFromKey ?? null };
    }),
  };
};

export interface AnimalRepro {
  reproductiveState: 'PREGNANT' | 'NOT_PREGNANT' | 'NOT_APPLICABLE' | 'UNKNOWN';
  lactationState: 'LACTATING' | 'NOT_LACTATING' | 'NOT_APPLICABLE' | 'UNKNOWN';
  /** Only meaningful when PREGNANT. Absent/UNKNOWN => strict combination of the product's stage policies. */
  pregnancyStage?: PregnancyStage;
}

/** The pregnancy policy that applies to this animal for this product row. */
const effectivePregnancy = (p: { pregnancyPolicy: string | null; pregnancyEarlyPolicy: string; pregnancyMidPolicy: string; pregnancyLatePolicy: string }, animal: AnimalRepro): ReproPolicy =>
  policyForStage(animal.reproductiveState === 'PREGNANT' ? (animal.pregnancyStage ?? 'UNKNOWN') : 'UNKNOWN', { early: normalizeReproPolicy(p.pregnancyEarlyPolicy), mid: normalizeReproPolicy(p.pregnancyMidPolicy), late: normalizeReproPolicy(p.pregnancyLatePolicy) }, normalizeReproPolicy(p.pregnancyPolicy));
/** Strict default: an unknown state is treated like pregnant / lactating (only explicit label ALLOWED passes). */
export const STRICT_REPRO: AnimalRepro = { reproductiveState: 'UNKNOWN', lactationState: 'UNKNOWN' };

/**
 * Eligible products for a target + group: brand-priority lists first (admin-managed, backend-only), the rest alphabetical.
 * Pregnancy / lactation gate: pregnant, lactating or unknown-state animals only see products whose
 * VERIFIED label policy is explicitly ALLOWED.
 */
export async function suggestProducts(targetCode: string, groupCode: string, animal: AnimalRepro = STRICT_REPRO, now: Date = new Date(), opts: { excludeProductIds?: readonly string[] } = {}): Promise<DewormProductView[]> {
  const today = todayKey(now);
  const rows = await getPrisma().dewormProduct.findMany({
    where: { verification: 'VERIFIED', isActive: true, targetCodes: { has: targetCode }, groupCodes: { has: groupCode } },
    orderBy: { brandNameEn: 'asc' },
    include: VIEW_INCLUDE,
  });
  const eligible = rows
    .filter((p) => productEligibility(eligibilityRow(p), { targetCode, groupCode, todayKey: today }) === 'OK')
    .filter((p) => reproductiveBlock({ pregnancyPolicy: effectivePregnancy(p, animal), lactationPolicy: normalizeReproPolicy(p.lactationPolicy) }, animal) === null)
    .map((p) => toView(p, now));
  // Brand priority only reorders what is already eligible (and drops brands the shop does not have). No sponsor field leaves here.
  const group = await getPrisma().vaccinationGroup.findUnique({ where: { code: groupCode }, select: { speciesCode: true } });
  const speciesFamily = speciesFamilyOf(group?.speciesCode);
  const lists = await loadSponsorListsForRanking(speciesFamily);
  return rankProducts(eligible, lists, { speciesFamily, todayKey: today, excludeProductIds: opts.excludeProductIds ?? [] });
}

/** Product is allowed for this target + group + animal state right now (used when a vet picks one for a plan item). */
export async function assertProductUsable(productId: string, targetCode: string, groupCode: string | null, animal: AnimalRepro = STRICT_REPRO, now: Date = new Date()): Promise<FlowResult<{ id: string }>> {
  const p = await loadRow(productId);
  if (!p) return fail(404, 'PRODUCT_NOT_FOUND', 'প্রোডাক্ট পাওয়া যায়নি।');
  const e = productEligibility(eligibilityRow(p), { targetCode, groupCode, todayKey: todayKey(now) });
  if (e !== 'OK') return fail(409, `PRODUCT_${e}`, PRODUCT_ELIGIBILITY_BN[e]);
  const block = reproductiveBlock({ pregnancyPolicy: effectivePregnancy(p, animal), lactationPolicy: normalizeReproPolicy(p.lactationPolicy) }, animal);
  if (block === 'PREGNANCY_RESTRICTED') return fail(409, 'PRODUCT_PREGNANCY_RESTRICTED', 'গর্ভাবস্থা (বা অজানা অবস্থা)য় এই প্রোডাক্ট লেবেল অনুযায়ী অনুমোদিত নয়।');
  if (block === 'LACTATION_RESTRICTED') return fail(409, 'PRODUCT_LACTATION_RESTRICTED', 'দুগ্ধবতী (বা অজানা অবস্থা)য় এই প্রোডাক্ট লেবেল অনুযায়ী অনুমোদিত নয়।');
  return ok({ id: p.id });
}

/**
 * For HISTORY entries (a treatment that already happened): the product only has to exist. Gating by
 * verification/eligibility is for choosing a product now, not for recording what was given.
 */
export async function assertProductKnown(productId: string): Promise<FlowResult<{ id: string }>> {
  const p = await getPrisma().dewormProduct.findUnique({ where: { id: productId }, select: { id: true } });
  return p ? ok({ id: p.id }) : fail(404, 'PRODUCT_NOT_FOUND', 'প্রোডাক্ট পাওয়া যায়নি।');
}

// ── packs & prices (admin) ───────────────────────────────────────────────────

export async function adminSavePack(productId: string, input: PackInput & { sortOrder?: number; isActive?: boolean }, packId?: string): Promise<FlowResult<{ id: string }>> {
  const bad = validatePack(input);
  if (bad) return fail(400, 'PACK_INVALID', bad);
  const prisma = getPrisma();
  if (!(await prisma.dewormProduct.findUnique({ where: { id: productId }, select: { id: true } }))) return fail(404, 'PRODUCT_NOT_FOUND', 'প্রোডাক্ট পাওয়া যায়নি।');
  const data = { packType: input.packType, quantity: input.quantity, unit: input.unit, packLabel: input.packLabel ?? null, sortOrder: input.sortOrder ?? 0, isActive: input.isActive ?? true };
  const dup = await prisma.dewormProductPack.findFirst({ where: { productId, packType: data.packType, quantity: data.quantity, unit: data.unit, ...(packId ? { id: { not: packId } } : {}) }, select: { id: true } });
  if (dup) return fail(409, 'PACK_EXISTS', 'এই ধরন ও পরিমাণের প্যাক আগে থেকেই আছে।');
  if (packId) {
    const cur = await prisma.dewormProductPack.findFirst({ where: { id: packId, productId }, select: { id: true } });
    if (!cur) return fail(404, 'PACK_NOT_FOUND', 'প্যাক পাওয়া যায়নি।');
    await prisma.dewormProductPack.update({ where: { id: packId }, data });
    return ok({ id: packId });
  }
  const row = await prisma.dewormProductPack.create({ data: { productId, ...data } });
  return ok({ id: row.id });
}

export async function adminDeletePack(packId: string): Promise<FlowResult<{ deleted: true }>> {
  const r = await getPrisma().dewormProductPack.deleteMany({ where: { id: packId } });
  return r.count ? ok({ deleted: true }) : fail(404, 'PACK_NOT_FOUND', 'প্যাক পাওয়া যায়নি।');
}

export interface AddPriceInput {
  amountBdt: number;
  effectiveFromKey: DateKey;
  priceKind?: string;
  source?: string | null;
  note?: string | null;
}

/** Prices are history: a new row per change, never edited in place. Same pack+kind+date with another amount is refused. */
export async function adminAddPrice(packId: string, input: AddPriceInput, actorUserId: string): Promise<FlowResult<{ id: string }>> {
  const bad = validatePriceAmount(input.amountBdt);
  if (bad) return fail(400, 'PRICE_INVALID', bad);
  const kind = input.priceKind ?? 'MRP';
  if (!isPriceKind(kind)) return fail(400, 'PRICE_KIND_INVALID', 'দামের ধরন MRP বা TRADE হতে হবে।');
  if (!isDateKey(input.effectiveFromKey)) return fail(400, 'PRICE_DATE_INVALID', 'কার্যকরের তারিখ সঠিক নয়।');
  const prisma = getPrisma();
  if (!(await prisma.dewormProductPack.findUnique({ where: { id: packId }, select: { id: true } }))) return fail(404, 'PACK_NOT_FOUND', 'প্যাক পাওয়া যায়নি।');
  const same = await prisma.dewormProductPrice.findUnique({ where: { packId_priceKind_effectiveFrom: { packId, priceKind: kind, effectiveFrom: toDbDate(input.effectiveFromKey) } } });
  if (same) return fail(409, 'PRICE_EXISTS', 'এই তারিখে এই ধরনের দাম আগে থেকেই আছে; নতুন তারিখ দিয়ে যোগ করুন।');
  const row = await prisma.dewormProductPrice.create({ data: { packId, priceKind: kind, amountBdt: input.amountBdt, effectiveFrom: toDbDate(input.effectiveFromKey), source: input.source?.slice(0, 160) ?? null, note: input.note ?? null, createdByUserId: actorUserId } });
  return ok({ id: row.id });
}

export interface BulkPriceResultRow { line: number; productCode: string; action: BulkAction | 'ERROR'; message: string | null }
export interface BulkPriceReport {
  dryRun: boolean;
  parsed: number;
  parseErrors: Array<{ line: number; message: string }>;
  counts: Record<string, number>;
  applied: number;
  rows: BulkPriceResultRow[];
}

/**
 * Bulk price update from CSV. Dry-run (default) changes nothing and reports what each row would do.
 * Apply: ADD_PRICE inserts a new history row; NEW_PACK_AND_PRICE also creates the pack; everything else is skipped.
 */
export async function adminBulkPrices(csv: string, actorUserId: string, opts: { dryRun: boolean }): Promise<FlowResult<BulkPriceReport>> {
  const parsed = parseBulkPriceCsv(csv);
  const prisma = getPrisma();
  const codes = [...new Set(parsed.rows.map((r) => r.productCode))];
  const products = await prisma.dewormProduct.findMany({
    where: { code: { in: codes } },
    select: { id: true, code: true, packs: { select: { id: true, packType: true, quantity: true, unit: true, prices: { select: { priceKind: true, amountBdt: true, effectiveFrom: true } } } } },
  });
  const byCode = new Map(products.map((p) => [p.code, p]));
  const report: BulkPriceReport = { dryRun: opts.dryRun, parsed: parsed.rows.length, parseErrors: parsed.errors, counts: {}, applied: 0, rows: [] };
  const bump = (k: string) => { report.counts[k] = (report.counts[k] ?? 0) + 1; };

  for (const r of parsed.rows as BulkPriceRow[]) {
    const prod = byCode.get(r.productCode);
    const pack = prod?.packs.find((k) => k.packType === r.packType && Number(k.quantity.toString()) === r.quantity && k.unit === r.unit);
    const existing = (pack?.prices ?? []).map((x) => ({ priceKind: x.priceKind, amountBdt: Number(x.amountBdt.toString()), effectiveFromKey: keyFromDbDate(x.effectiveFrom) }));
    const action = classifyBulkRow(!!prod, !!pack, existing, r);
    bump(action);
    let message: string | null = null;
    if (!opts.dryRun && (action === 'ADD_PRICE' || action === 'NEW_PACK_AND_PRICE') && prod) {
      try {
        const packId = pack?.id ?? (await prisma.dewormProductPack.create({ data: { productId: prod.id, packType: r.packType, quantity: r.quantity, unit: r.unit }, select: { id: true } })).id;
        await prisma.dewormProductPrice.create({ data: { packId, priceKind: r.priceKind, amountBdt: r.amountBdt, effectiveFrom: toDbDate(r.effectiveFromKey), source: r.source?.slice(0, 160) ?? 'bulk CSV', createdByUserId: actorUserId } });
        report.applied++;
      } catch (e) {
        message = e instanceof Error ? e.message.slice(0, 160) : 'সংরক্ষণ ব্যর্থ';
        bump('ERROR');
      }
    } else if (action === 'UNKNOWN_PRODUCT') message = 'এই কোডে প্রোডাক্ট নেই';
    else if (action === 'PRICE_EXISTS_DIFFERENT') message = 'একই তারিখে অন্য দাম আছে — নতুন তারিখ দিন';
    if (report.rows.length < 500) report.rows.push({ line: r.line, productCode: r.productCode, action: message && action !== 'UNKNOWN_PRODUCT' && action !== 'PRICE_EXISTS_DIFFERENT' ? 'ERROR' : action, message });
  }
  return ok(report);
}

// ── withdrawal ───────────────────────────────────────────────────────────────

export interface WithdrawalStatusView {
  intent: WithdrawalIntent;
  onKey: DateKey;
  /** UNKNOWN whenever any treatment has no product on file or the label value is not recorded. */
  result: WithdrawalResult;
  treatmentsConsidered: number;
}

/**
 * Can the animal be slaughtered / milk or eggs used on `onKey`? Looks at every non-rejected treatment
 * (unverified owner records count — the safe direction). A treatment without a product is UNKNOWN.
 */
export async function withdrawalStatus(kind: SubjectKind, subjectId: string, intent: WithdrawalIntent, onKey: DateKey): Promise<WithdrawalStatusView> {
  const events = await getPrisma().dewormEvent.findMany({
    where: { subjectKind: kind, subjectId, deletedAt: null, verification: { not: 'REJECTED' } },
    orderBy: { administeredOn: 'asc' },
    include: { product: true },
  });
  const treatments = events.map((e) => ({
    administeredOnKey: keyFromDbDate(e.administeredOn),
    withdrawal: e.product ? toProductWithdrawal({ meatDays: e.product.meatDays, meatProhibited: e.product.meatProhibited, milkHours: e.product.milkHours, milkProhibited: e.product.milkProhibited, eggDays: e.product.eggDays, eggProhibited: e.product.eggProhibited }) : null,
  }));
  return { intent, onKey, result: checkWithdrawal(treatments, intent, onKey), treatmentsConsidered: treatments.length };
}
