/**
 * Vaccine products (brands) and backend-only sponsorship.
 * `suggestProducts` is the ONLY path that returns products to owners/vets, and it returns
 * sponsor-free views. Sponsorship CRUD is admin-only and its rows never leave this module's admin API.
 */
import { getPrisma } from '../../shared/database/prisma.js';
import { fail, ok, type FlowResult } from '../service-flow/result.js';

import { keyFromDbDate, todayKey, type DateKey } from './flock-age.rules.js';
import { cleanChannels, buildRankingAudit, normalizeReproPolicy, rankProducts, rankedToViews, reproductiveBlock, type ProductCandidate, type ProductView, type ReproPolicy, type SponsorshipRow } from './product.rules.js';

const toDbDate = (key: DateKey): Date => new Date(`${key}T00:00:00.000Z`);
const isDateKey = (s: unknown): s is DateKey => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);

export interface ProductInput {
  code: string;
  brandNameBn: string;
  brandNameEn: string;
  genericNameBn: string;
  genericNameEn: string;
  companyId?: string | null;
  diseaseCodes: string[];
  groupCodes: string[];
  routeBn?: string | null;
  doseText?: string | null;
  ageRestrictionText?: string | null;
  storageText?: string | null;
  registrationNumber?: string | null;
  registrationExpiryKey?: DateKey | null;
  labelVersion?: string | null;
  labelUrl?: string | null;
  pregnancyPolicy?: ReproPolicy;
  lactationPolicy?: ReproPolicy;
  reproNoteBn?: string | null;
  milkWithdrawalDays?: number | null;
  meatWithdrawalDays?: number | null;
  availabilityChannels?: string[];
  availabilityNoteBn?: string | null;
  /** UploadedFile ids (ADMIN_VACCINE_LABEL). Omitted = leave unchanged on update. */
  labelImageFileIds?: string[];
}

/** Label photos must be real, active uploads made for this purpose (no arbitrary file ids). */
async function checkLabelImages(ids: string[] | undefined): Promise<FlowResult<true>> {
  if (!ids || ids.length === 0) return ok(true);
  const unique = [...new Set(ids)];
  if (unique.length > 8) return fail(400, 'LABEL_IMAGES_TOO_MANY', 'লেবেলের ছবি সর্বোচ্চ ৮টি।');
  const n = await getPrisma().uploadedFile.count({ where: { id: { in: unique }, fileCategory: 'ADMIN_VACCINE_LABEL', status: 'ACTIVE' } });
  return n === unique.length ? ok(true) : fail(400, 'LABEL_IMAGE_INVALID', 'লেবেলের কোনো ছবি বৈধ নয়; আবার আপলোড করুন।');
}

async function checkCodes(diseaseCodes: string[], groupCodes: string[]): Promise<FlowResult<true>> {
  const prisma = getPrisma();
  const [d, g] = await Promise.all([
    prisma.vaccineDisease.count({ where: { code: { in: diseaseCodes } } }),
    prisma.vaccinationGroup.count({ where: { code: { in: groupCodes } } }),
  ]);
  if (d !== new Set(diseaseCodes).size) return fail(400, 'DISEASE_CODE_UNKNOWN', 'এক বা একাধিক রোগের কোড অজানা।');
  if (g !== new Set(groupCodes).size) return fail(400, 'GROUP_CODE_UNKNOWN', 'এক বা একাধিক গ্রুপের কোড অজানা।');
  return ok(true);
}

function validateNames(i: ProductInput): string | null {
  for (const v of [i.brandNameBn, i.brandNameEn, i.genericNameBn, i.genericNameEn]) {
    if (!v || v.trim().length === 0 || v.length > 200) return 'ব্র্যান্ড ও জেনেরিক নাম (বাংলা ও ইংরেজি) আবশ্যক।';
  }
  if (!/^[A-Z0-9_]{3,64}$/.test(i.code)) return 'কোড বড় হাতের ইংরেজি/সংখ্যা/_ হতে হবে।';
  if (i.diseaseCodes.length === 0 || i.groupCodes.length === 0) return 'কমপক্ষে একটি রোগ ও একটি গ্রুপ দিন।';
  if (i.registrationExpiryKey !== undefined && i.registrationExpiryKey !== null && !isDateKey(i.registrationExpiryKey)) return 'নিবন্ধনের মেয়াদ তারিখ সঠিক নয়।';
  for (const d of [i.milkWithdrawalDays, i.meatWithdrawalDays]) {
    if (d !== undefined && d !== null && (!Number.isInteger(d) || d < 0 || d > 365)) return 'দুধ/মাংসের উইথড্রয়াল ০–৩৬৫ দিনের পূর্ণসংখ্যা হতে হবে।';
  }
  return null;
}

const data = (i: ProductInput) => ({
  code: i.code,
  brandNameBn: i.brandNameBn.trim(),
  brandNameEn: i.brandNameEn.trim(),
  genericNameBn: i.genericNameBn.trim(),
  genericNameEn: i.genericNameEn.trim(),
  companyId: i.companyId ?? null,
  diseaseCodes: [...new Set(i.diseaseCodes)],
  groupCodes: [...new Set(i.groupCodes)],
  routeBn: i.routeBn ?? null,
  doseText: i.doseText ?? null,
  ageRestrictionText: i.ageRestrictionText ?? null,
  storageText: i.storageText ?? null,
  registrationNumber: i.registrationNumber ?? null,
  registrationExpiry: i.registrationExpiryKey ? toDbDate(i.registrationExpiryKey) : null,
  labelVersion: i.labelVersion ?? null,
  labelUrl: i.labelUrl ?? null,
  pregnancyPolicy: normalizeReproPolicy(i.pregnancyPolicy),
  lactationPolicy: normalizeReproPolicy(i.lactationPolicy),
  reproNoteBn: i.reproNoteBn ?? null,
  milkWithdrawalDays: i.milkWithdrawalDays ?? null,
  meatWithdrawalDays: i.meatWithdrawalDays ?? null,
  ...(i.availabilityChannels !== undefined ? { availabilityChannels: cleanChannels(i.availabilityChannels) } : {}),
  ...(i.availabilityNoteBn !== undefined ? { availabilityNoteBn: i.availabilityNoteBn?.trim() || null } : {}),
  ...(i.labelImageFileIds !== undefined ? { labelImageFileIds: [...new Set(i.labelImageFileIds)] } : {}),
});

export async function adminListProducts() {
  return getPrisma().vaccineProduct.findMany({ orderBy: [{ brandNameEn: 'asc' }], include: { company: { select: { id: true, nameBn: true, nameEn: true } }, sponsorships: { orderBy: { effectiveFrom: 'desc' }, include: { sponsorCompany: { select: { nameBn: true, nameEn: true } } } } } });
}

export async function adminCreateProduct(input: ProductInput): Promise<FlowResult<{ id: string }>> {
  const bad = validateNames(input);
  if (bad) return fail(400, 'PRODUCT_INVALID', bad);
  const codes = await checkCodes(input.diseaseCodes, input.groupCodes);
  if (!codes.ok) return codes;
  const imgs = await checkLabelImages(input.labelImageFileIds);
  if (!imgs.ok) return imgs;
  const prisma = getPrisma();
  if (await prisma.vaccineProduct.findUnique({ where: { code: input.code } })) return fail(409, 'PRODUCT_EXISTS', 'এই কোডে প্রোডাক্ট আছে।');
  const row = await prisma.vaccineProduct.create({ data: data(input) });
  return ok({ id: row.id });
}

/** Editing a VERIFIED product's clinical fields drops it back to UNVERIFIED (must be re-checked). */
export async function adminUpdateProduct(id: string, input: ProductInput): Promise<FlowResult<{ id: string; verification: string }>> {
  const bad = validateNames(input);
  if (bad) return fail(400, 'PRODUCT_INVALID', bad);
  const codes = await checkCodes(input.diseaseCodes, input.groupCodes);
  if (!codes.ok) return codes;
  const imgs = await checkLabelImages(input.labelImageFileIds);
  if (!imgs.ok) return imgs;
  const prisma = getPrisma();
  const cur = await prisma.vaccineProduct.findUnique({ where: { id } });
  if (!cur) return fail(404, 'PRODUCT_NOT_FOUND', 'প্রোডাক্ট পাওয়া যায়নি।');
  const row = await prisma.vaccineProduct.update({
    where: { id },
    data: { ...data(input), ...(cur.verification === 'VERIFIED' ? { verification: 'UNVERIFIED' as const, verifiedAt: null, verifiedByUserId: null } : {}) },
  });
  return ok({ id: row.id, verification: row.verification });
}

export async function adminSetVerification(id: string, to: 'VERIFIED' | 'UNVERIFIED' | 'WITHDRAWN', actorUserId: string, now: Date = new Date()): Promise<FlowResult<{ verification: string }>> {
  const prisma = getPrisma();
  const p = await prisma.vaccineProduct.findUnique({ where: { id } });
  if (!p) return fail(404, 'PRODUCT_NOT_FOUND', 'প্রোডাক্ট পাওয়া যায়নি।');
  if (to === 'VERIFIED') {
    if (!p.registrationNumber || !p.registrationExpiry || !p.labelVersion) return fail(409, 'VERIFY_INCOMPLETE', 'যাচাইয়ের আগে নিবন্ধন নম্বর, মেয়াদ ও লেবেল ভার্সন আবশ্যক।');
    if (p.labelImageFileIds.length === 0) return fail(409, 'VERIFY_LABEL_PHOTO_MISSING', 'যাচাইয়ের আগে প্রোডাক্টের লেবেলের অন্তত একটি ছবি আপলোড করুন।');
    if (keyFromDbDate(p.registrationExpiry) < todayKey(now)) return fail(409, 'REGISTRATION_EXPIRED', 'নিবন্ধনের মেয়াদ শেষ।');
    // Per-animal groups (cattle, dog, cat …) can be pregnant/lactating: the label policy must be decided explicitly.
    const animalGroups = await prisma.vaccinationGroup.count({ where: { code: { in: p.groupCodes }, unit: 'ANIMAL' } });
    if (animalGroups > 0 && (normalizeReproPolicy(p.pregnancyPolicy) === 'UNKNOWN' || normalizeReproPolicy(p.lactationPolicy) === 'UNKNOWN')) {
      return fail(409, 'VERIFY_REPRO_POLICY_MISSING', 'গর্ভাবস্থা ও দুগ্ধবতী অবস্থায় ব্যবহারের নীতি (লেবেল অনুযায়ী) ঠিক না করে যাচাই করা যাবে না।');
    }
  }
  await prisma.vaccineProduct.update({
    where: { id },
    data: { verification: to, ...(to === 'VERIFIED' ? { verifiedAt: now, verifiedByUserId: actorUserId } : { verifiedAt: null, verifiedByUserId: null }) },
  });
  return ok({ verification: to });
}

export async function adminSetActive(id: string, isActive: boolean): Promise<FlowResult<{ isActive: boolean }>> {
  const r = await getPrisma().vaccineProduct.updateMany({ where: { id }, data: { isActive } });
  return r.count ? ok({ isActive }) : fail(404, 'PRODUCT_NOT_FOUND', 'প্রোডাক্ট পাওয়া যায়নি।');
}

export async function adminDeleteProduct(id: string): Promise<FlowResult<{ deleted: true }>> {
  const prisma = getPrisma();
  const used = await prisma.vaccinationEvent.count({ where: { productId: id } });
  if (used > 0) return fail(409, 'PRODUCT_IN_USE', 'ইতিহাসে ব্যবহৃত প্রোডাক্ট মোছা যায় না; নিষ্ক্রিয় বা বাতিল করুন।');
  const r = await prisma.vaccineProduct.deleteMany({ where: { id } });
  return r.count ? ok({ deleted: true }) : fail(404, 'PRODUCT_NOT_FOUND', 'প্রোডাক্ট পাওয়া যায়নি।');
}

// ── sponsorship (admin only, never serialized to apps) ───────────────────────

export interface SponsorshipInput {
  productId: string;
  sponsorCompanyId: string;
  boostScore: number;
  regionScope?: string[];
  effectiveFromKey: DateKey;
  effectiveUntilKey?: DateKey | null;
  noteInternal?: string | null;
}

function checkSponsorship(i: SponsorshipInput): string | null {
  if (!Number.isFinite(i.boostScore) || i.boostScore < 0 || i.boostScore > 999) return 'বুস্ট স্কোর ০–৯৯৯ এর মধ্যে হতে হবে।';
  if (!isDateKey(i.effectiveFromKey)) return 'শুরুর তারিখ সঠিক নয়।';
  if (i.effectiveUntilKey && (!isDateKey(i.effectiveUntilKey) || i.effectiveUntilKey < i.effectiveFromKey)) return 'শেষ তারিখ শুরুর আগে হতে পারে না।';
  return null;
}

export async function adminListSponsorships() {
  return getPrisma().vaccineSponsorship.findMany({ orderBy: { createdAt: 'desc' }, include: { product: { select: { code: true, brandNameEn: true } }, sponsorCompany: { select: { nameBn: true, nameEn: true } } } });
}

export async function adminCreateSponsorship(i: SponsorshipInput, actorUserId: string): Promise<FlowResult<{ id: string }>> {
  const bad = checkSponsorship(i);
  if (bad) return fail(400, 'SPONSORSHIP_INVALID', bad);
  const prisma = getPrisma();
  const [p, c] = await Promise.all([prisma.vaccineProduct.findUnique({ where: { id: i.productId } }), prisma.vetCompany.findUnique({ where: { id: i.sponsorCompanyId } })]);
  if (!p || !c) return fail(404, 'REFERENCE_NOT_FOUND', 'প্রোডাক্ট বা কোম্পানি পাওয়া যায়নি।');
  const row = await prisma.vaccineSponsorship.create({
    data: {
      productId: i.productId,
      sponsorCompanyId: i.sponsorCompanyId,
      boostScore: i.boostScore,
      regionScope: i.regionScope ?? [],
      effectiveFrom: toDbDate(i.effectiveFromKey),
      effectiveUntil: i.effectiveUntilKey ? toDbDate(i.effectiveUntilKey) : null,
      noteInternal: i.noteInternal ?? null,
      approvedByUserId: actorUserId,
    },
  });
  return ok({ id: row.id });
}

export async function adminSetSponsorshipActive(id: string, isActive: boolean): Promise<FlowResult<{ isActive: boolean }>> {
  const r = await getPrisma().vaccineSponsorship.updateMany({ where: { id }, data: { isActive } });
  return r.count ? ok({ isActive }) : fail(404, 'SPONSORSHIP_NOT_FOUND', 'স্পন্সরশিপ পাওয়া যায়নি।');
}

export async function adminDeleteSponsorship(id: string): Promise<FlowResult<{ deleted: true }>> {
  const r = await getPrisma().vaccineSponsorship.deleteMany({ where: { id } });
  return r.count ? ok({ deleted: true }) : fail(404, 'SPONSORSHIP_NOT_FOUND', 'স্পন্সরশিপ পাওয়া যায়নি।');
}

// ── suggestions ──────────────────────────────────────────────────────────────

type ProductRow = {
  id: string;
  brandNameBn: string;
  brandNameEn: string;
  genericNameBn: string;
  genericNameEn: string;
  companyId: string | null;
  diseaseCodes: string[];
  groupCodes: string[];
  verification: 'UNVERIFIED' | 'VERIFIED' | 'WITHDRAWN';
  isActive: boolean;
  registrationExpiry: Date | null;
  pregnancyPolicy: string;
  lactationPolicy: string;
  availabilityChannels?: string[];
  availabilityNoteBn?: string | null;
  labelImageFileIds?: string[];
  company: { nameBn: string } | null;
};

export const toCandidate = (r: ProductRow): ProductCandidate => ({
  id: r.id,
  brandNameBn: r.brandNameBn,
  brandNameEn: r.brandNameEn,
  genericNameBn: r.genericNameBn,
  genericNameEn: r.genericNameEn,
  companyId: r.companyId,
  companyNameBn: r.company?.nameBn ?? null,
  diseaseCodes: r.diseaseCodes,
  groupCodes: r.groupCodes,
  verification: r.verification,
  isActive: r.isActive,
  registrationExpiryKey: r.registrationExpiry ? keyFromDbDate(r.registrationExpiry) : null,
  pregnancyPolicy: normalizeReproPolicy(r.pregnancyPolicy),
  lactationPolicy: normalizeReproPolicy(r.lactationPolicy),
  availabilityChannels: r.availabilityChannels ?? [],
  availabilityNoteBn: r.availabilityNoteBn ?? null,
  labelImageFileIds: r.labelImageFileIds ?? [],
});

export interface SuggestInput {
  diseaseCode: string;
  groupCode: string;
  regionCode?: string | null;
  /** Animal state. Omitted = UNKNOWN → only products explicitly ALLOWED for pregnancy AND lactation are offered. */
  reproductiveState?: 'PREGNANT' | 'NOT_PREGNANT' | 'NOT_APPLICABLE' | 'UNKNOWN';
  lactationState?: 'LACTATING' | 'NOT_LACTATING' | 'NOT_APPLICABLE' | 'UNKNOWN';
  planItemId?: string | null;
  actorUserId?: string | null;
  now?: Date;
}

/** Ranked, sponsor-free product views. Writes a backend-only audit row of what was shown and why. */
export async function suggestProducts(input: SuggestInput): Promise<ProductView[]> {
  const prisma = getPrisma();
  const today = todayKey(input.now ?? new Date());
  const rows = await prisma.vaccineProduct.findMany({
    where: { verification: 'VERIFIED', isActive: true, diseaseCodes: { has: input.diseaseCode }, groupCodes: { has: input.groupCode } },
    include: { company: { select: { nameBn: true } } },
  });
  if (rows.length === 0) return [];
  const sponsorRows = await prisma.vaccineSponsorship.findMany({ where: { productId: { in: rows.map((r) => r.id) }, isActive: true } });
  const sponsorships: SponsorshipRow[] = sponsorRows.map((s) => ({
    productId: s.productId,
    boostScore: Number(s.boostScore),
    regionScope: s.regionScope,
    effectiveFromKey: keyFromDbDate(s.effectiveFrom),
    effectiveUntilKey: s.effectiveUntil ? keyFromDbDate(s.effectiveUntil) : null,
    isActive: s.isActive,
  }));
  const ranked = rankProducts(rows.map((r) => toCandidate(r as unknown as ProductRow)), sponsorships, {
    diseaseCode: input.diseaseCode,
    groupCode: input.groupCode,
    todayKey: today,
    regionCode: input.regionCode ?? null,
    reproductiveState: input.reproductiveState ?? 'UNKNOWN',
    lactationState: input.lactationState ?? 'UNKNOWN',
  });
  const audit = buildRankingAudit(ranked);
  try {
    await prisma.vaccineProductSuggestionLog.create({
      data: { planItemId: input.planItemId ?? null, diseaseCode: input.diseaseCode, groupCode: input.groupCode, shownProductIds: audit.shownProductIds, rankingJson: audit.rankingJson, actorUserId: input.actorUserId ?? null },
    });
  } catch (e) {
    console.error('[vaccination] suggestion log failed', e);
  }
  return rankedToViews(ranked);
}

/** Product is allowed for this disease+group right now (used when a vet/technician picks one). */
export async function assertProductUsable(productId: string, diseaseCode: string, groupCode: string | null, now: Date = new Date(), animal: { reproductiveState: 'PREGNANT' | 'NOT_PREGNANT' | 'NOT_APPLICABLE' | 'UNKNOWN'; lactationState: 'LACTATING' | 'NOT_LACTATING' | 'NOT_APPLICABLE' | 'UNKNOWN' } = { reproductiveState: 'UNKNOWN', lactationState: 'UNKNOWN' }): Promise<FlowResult<true>> {
  const p = await getPrisma().vaccineProduct.findUnique({ where: { id: productId } });
  if (!p || p.verification !== 'VERIFIED' || !p.isActive) return fail(409, 'PRODUCT_NOT_USABLE', 'এই প্রোডাক্ট বর্তমানে ব্যবহারযোগ্য নয়।');
  if (p.registrationExpiry && keyFromDbDate(p.registrationExpiry) < todayKey(now)) return fail(409, 'PRODUCT_EXPIRED', 'প্রোডাক্টের নিবন্ধনের মেয়াদ শেষ।');
  if (!p.diseaseCodes.includes(diseaseCode)) return fail(409, 'PRODUCT_DISEASE_MISMATCH', 'প্রোডাক্টটি এই রোগের জন্য নয়।');
  if (groupCode && !p.groupCodes.includes(groupCode)) return fail(409, 'PRODUCT_GROUP_MISMATCH', 'প্রোডাক্টটি এই ধরনের প্রাণীর জন্য নয়।');
  const block = reproductiveBlock({ pregnancyPolicy: normalizeReproPolicy(p.pregnancyPolicy), lactationPolicy: normalizeReproPolicy(p.lactationPolicy) }, animal);
  if (block === 'PREGNANCY_RESTRICTED') return fail(409, 'PRODUCT_PREGNANCY_RESTRICTED', 'গর্ভাবস্থা (বা অজানা অবস্থা)য় এই প্রোডাক্ট লেবেল অনুযায়ী অনুমোদিত নয়।');
  if (block === 'LACTATION_RESTRICTED') return fail(409, 'PRODUCT_LACTATION_RESTRICTED', 'দুগ্ধবতী (বা অজানা অবস্থা)য় এই প্রোডাক্ট লেবেল অনুযায়ী অনুমোদিত নয়।');
  return ok(true);
}
