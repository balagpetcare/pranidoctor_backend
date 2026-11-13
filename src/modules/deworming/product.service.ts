/**
 * Deworming products. Label dose and withdrawal live here (from the registered label) — never in rules
 * or code. Only VERIFIED, active, in-date products registered for the target + group are ever offered
 * to a vet or attached to a plan; owners never see a product list.
 */
import { getPrisma } from '../../shared/database/prisma.js';
import { fail, ok, type FlowResult } from '../service-flow/result.js';
import { keyFromDbDate, todayKey, type DateKey } from '../vaccination/flock-age.rules.js';
import type { SubjectKind } from '../vaccination/subject.adapter.js';

import { productEligibility, toProductWithdrawal, validateWithdrawalInput, type DewormProductRow } from './deworm.product.rules.js';
import { checkWithdrawal, type WithdrawalIntent, type WithdrawalResult } from './deworming.safety.js';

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
  meatProhibited?: boolean | undefined;
  milkHours?: number | null;
  milkProhibited?: boolean | undefined;
  eggDays?: number | null;
  eggProhibited?: boolean | undefined;
  registrationNumber?: string | null;
  registrationExpiryKey?: DateKey | null;
  labelVersion?: string | null;
  labelUrl?: string | null;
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
  return validateWithdrawalInput({ meatDays: i.meatDays ?? null, milkHours: i.milkHours ?? null, eggDays: i.eggDays ?? null });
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
});

// ── admin ────────────────────────────────────────────────────────────────────

export async function adminListProducts() {
  return getPrisma().dewormProduct.findMany({ orderBy: [{ brandNameEn: 'asc' }], include: { company: { select: { id: true, nameBn: true, nameEn: true } } } });
}

export async function adminCreateProduct(input: DewormProductInput): Promise<FlowResult<{ id: string }>> {
  const bad = validate(input);
  if (bad) return fail(400, 'PRODUCT_INVALID', bad);
  const codes = await checkCodes(input.targetCodes, input.groupCodes);
  if (!codes.ok) return codes;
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
  const prisma = getPrisma();
  const cur = await prisma.dewormProduct.findUnique({ where: { id } });
  if (!cur) return fail(404, 'PRODUCT_NOT_FOUND', 'প্রোডাক্ট পাওয়া যায়নি।');
  const row = await prisma.dewormProduct.update({
    where: { id },
    data: { ...data(input), ...(cur.verification === 'VERIFIED' ? { verification: 'UNVERIFIED' as const, verifiedAt: null, verifiedByUserId: null } : {}) },
  });
  return ok({ id: row.id, verification: row.verification });
}

export async function adminSetVerification(id: string, to: 'VERIFIED' | 'UNVERIFIED' | 'WITHDRAWN', actorUserId: string, now: Date = new Date()): Promise<FlowResult<{ verification: string }>> {
  const prisma = getPrisma();
  const p = await prisma.dewormProduct.findUnique({ where: { id } });
  if (!p) return fail(404, 'PRODUCT_NOT_FOUND', 'প্রোডাক্ট পাওয়া যায়নি।');
  if (to === 'VERIFIED') {
    if (!p.registrationNumber || !p.registrationExpiry || !p.labelVersion) return fail(409, 'VERIFY_INCOMPLETE', 'যাচাইয়ের আগে নিবন্ধন নম্বর, মেয়াদ ও লেবেল ভার্সন আবশ্যক।');
    if (keyFromDbDate(p.registrationExpiry) < todayKey(now)) return fail(409, 'REGISTRATION_EXPIRED', 'নিবন্ধনের মেয়াদ শেষ।');
    if (!p.labelDoseText || p.labelDoseText.trim().length === 0) return fail(409, 'VERIFY_INCOMPLETE', 'যাচাইয়ের আগে লেবেলের ডোজ লিখুন।');
  }
  await prisma.dewormProduct.update({
    where: { id },
    data: { verification: to, ...(to === 'VERIFIED' ? { verifiedAt: now, verifiedByUserId: actorUserId } : { verifiedAt: null, verifiedByUserId: null }) },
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
}

type Row = Awaited<ReturnType<typeof loadRow>>;
async function loadRow(id: string) {
  return getPrisma().dewormProduct.findUnique({ where: { id }, include: { company: { select: { nameBn: true } } } });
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

const toView = (p: NonNullable<Row>): DewormProductView => {
  const w = toProductWithdrawal(eligibilityRow(p));
  return {
    id: p.id,
    brandNameBn: p.brandNameBn,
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
  };
};

/** Eligible products for a target + group, in a stable alphabetical order (no commercial ranking for deworming). */
export async function suggestProducts(targetCode: string, groupCode: string, now: Date = new Date()): Promise<DewormProductView[]> {
  const today = todayKey(now);
  const rows = await getPrisma().dewormProduct.findMany({
    where: { verification: 'VERIFIED', isActive: true, targetCodes: { has: targetCode }, groupCodes: { has: groupCode } },
    orderBy: { brandNameEn: 'asc' },
    include: { company: { select: { nameBn: true } } },
  });
  return rows.filter((p) => productEligibility(eligibilityRow(p), { targetCode, groupCode, todayKey: today }) === 'OK').map(toView);
}

/** Validates a product for a target + group and returns its id, or a Bangla error. */
export async function assertProductUsable(productId: string, targetCode: string, groupCode: string | null, now: Date = new Date()): Promise<FlowResult<{ id: string }>> {
  const p = await loadRow(productId);
  if (!p) return fail(404, 'PRODUCT_NOT_FOUND', 'প্রোডাক্ট পাওয়া যায়নি।');
  const e = productEligibility(eligibilityRow(p), { targetCode, groupCode, todayKey: todayKey(now) });
  if (e !== 'OK') {
    const { PRODUCT_ELIGIBILITY_BN } = await import('./deworm.product.rules.js');
    return fail(409, `PRODUCT_${e}`, PRODUCT_ELIGIBILITY_BN[e]);
  }
  return ok({ id: p.id });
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
