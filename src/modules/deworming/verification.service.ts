/**
 * Deworming verification center (maker-checker) for products and rule versions.
 * Roles live in ClinicalReviewer; every step is appended to ClinicalVerificationEvent.
 * Rules of the pipeline are pure and tested in deworm.verification.rules.ts.
 */
import { getPrisma } from '../../shared/database/prisma.js';
import { fail, ok, type FlowResult } from '../service-flow/result.js';
import type { DateKey } from '../vaccination/flock-age.rules.js';

import {
  PRODUCT_CHECKLIST, RULE_CHECKLIST, canFinalApprove, checklistFor, canSubmit, canVetReview, canWithdraw, hashProductContent, hashRuleContent,
  missingChecklist, normalizeChecklist, productStage, rejectNoteOk, ruleStage,
  type GateResult, type ReviewStage, type ReviewerRole, type VerifyEntity,
} from './deworm.verification.rules.js';
import { productReadiness } from './product.service.js';
import { adminTransition, toDewormContent } from './rule.service.js';

const DOMAIN = 'DEWORMING';
export interface Actor { id: string; role: string }
const gate = (g: GateResult): FlowResult<true> => (g.ok ? ok(true) : fail(409, g.code, g.messageBn));
const nz = (s: string | null | undefined) => (s && s.trim().length > 0 ? s.trim() : null);

// ── roles ────────────────────────────────────────────────────────────────────

export interface MyRoles { isVetReviewer: boolean; isFinalApprover: boolean; canManageReviewers: boolean }

export async function rolesOf(actor: Actor): Promise<MyRoles> {
  const rows = await getPrisma().clinicalReviewer.findMany({ where: { userId: actor.id, domain: DOMAIN, isActive: true }, select: { role: true } });
  const has = (r: ReviewerRole) => rows.some((x) => x.role === r);
  return { isVetReviewer: has('VET_REVIEWER'), isFinalApprover: has('FINAL_APPROVER'), canManageReviewers: actor.role === 'SUPER_ADMIN' || has('FINAL_APPROVER') };
}

export async function myContext(actor: Actor) {
  return { roles: await rolesOf(actor), checklists: { PRODUCT: PRODUCT_CHECKLIST, RULE_VERSION: RULE_CHECKLIST } };
}

export async function listReviewers() {
  const prisma = getPrisma();
  const rows = await prisma.clinicalReviewer.findMany({ where: { domain: DOMAIN }, orderBy: [{ role: 'asc' }, { createdAt: 'asc' }] });
  const users = await prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.userId))] } }, select: { id: true, email: true } });
  const email = new Map(users.map((u) => [u.id, u.email]));
  return rows.map((r) => ({ id: r.id, userId: r.userId, email: email.get(r.userId) ?? null, role: r.role as ReviewerRole, vetLicenseNo: r.vetLicenseNo, isActive: r.isActive, createdAt: r.createdAt }));
}

/** Only a SUPER_ADMIN or an existing FINAL_APPROVER may grant roles. A VET_REVIEWER needs a licence number. */
export async function grantReviewer(actor: Actor, input: { email: string; role: ReviewerRole; vetLicenseNo?: string | null }): Promise<FlowResult<{ id: string }>> {
  const me = await rolesOf(actor);
  if (!me.canManageReviewers) return fail(403, 'NOT_ALLOWED', 'রিভিউয়ার নির্ধারণের অধিকার সুপার অ্যাডমিন বা চূড়ান্ত অনুমোদকের।');
  const licence = nz(input.vetLicenseNo);
  if (!licence) return fail(400, 'LICENCE_REQUIRED', 'ভেটেরিনারি লাইসেন্স/রেজিস্ট্রেশন নম্বর আবশ্যক।');
  const prisma = getPrisma();
  const user = await prisma.user.findUnique({ where: { email: input.email.trim().toLowerCase() }, select: { id: true } });
  if (!user) return fail(404, 'USER_NOT_FOUND', 'এই ইমেইলে কোনো ব্যবহারকারী নেই।');
  const row = await prisma.clinicalReviewer.upsert({
    where: { userId_domain_role: { userId: user.id, domain: DOMAIN, role: input.role } },
    create: { userId: user.id, domain: DOMAIN, role: input.role, vetLicenseNo: licence, grantedByUserId: actor.id },
    update: { isActive: true, vetLicenseNo: licence, grantedByUserId: actor.id },
  });
  return ok({ id: row.id });
}

export async function revokeReviewer(actor: Actor, id: string): Promise<FlowResult<{ revoked: true }>> {
  const me = await rolesOf(actor);
  if (!me.canManageReviewers) return fail(403, 'NOT_ALLOWED', 'রিভিউয়ার সরানোর অধিকার সুপার অ্যাডমিন বা চূড়ান্ত অনুমোদকের।');
  const prisma = getPrisma();
  const r = await prisma.clinicalReviewer.findUnique({ where: { id } });
  if (!r || r.domain !== DOMAIN) return fail(404, 'NOT_FOUND', 'পাওয়া যায়নি।');
  if (r.role === 'FINAL_APPROVER' && r.isActive) {
    const left = await prisma.clinicalReviewer.count({ where: { domain: DOMAIN, role: 'FINAL_APPROVER', isActive: true, id: { not: id } } });
    if (left === 0 && actor.role !== 'SUPER_ADMIN') return fail(409, 'LAST_APPROVER', 'শেষ চূড়ান্ত অনুমোদককে সরানো যাবে না।');
  }
  await prisma.clinicalReviewer.update({ where: { id }, data: { isActive: false } });
  return ok({ revoked: true });
}

// ── audit ────────────────────────────────────────────────────────────────────

async function log(e: { entityType: VerifyEntity; entityId: string; entityLabel: string; action: string; actor: Actor; roleLabel: string; checklist?: Record<string, boolean> | null; note?: string | null; contentHash?: string | null }) {
  await getPrisma().clinicalVerificationEvent.create({
    data: { domain: DOMAIN, entityType: e.entityType, entityId: e.entityId, entityLabel: e.entityLabel, action: e.action, actorUserId: e.actor.id, actorRole: e.roleLabel, ...(e.checklist ? { checklist: e.checklist } : {}), note: nz(e.note), contentHash: e.contentHash ?? null },
  });
}

export async function listEvents(entityType: VerifyEntity, entityId: string) {
  const prisma = getPrisma();
  const rows = await prisma.clinicalVerificationEvent.findMany({ where: { domain: DOMAIN, entityType, entityId }, orderBy: { createdAt: 'desc' }, take: 100 });
  const users = await prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.actorUserId))] } }, select: { id: true, email: true } });
  const email = new Map(users.map((u) => [u.id, u.email]));
  return rows.map((r) => ({ id: r.id, action: r.action, actorRole: r.actorRole, actorEmail: email.get(r.actorUserId) ?? null, note: r.note, checklist: r.checklist as Record<string, boolean> | null, createdAt: r.createdAt }));
}

// ── products ─────────────────────────────────────────────────────────────────

type ProductRow = NonNullable<Awaited<ReturnType<typeof loadProduct>>>;
const loadProduct = (id: string) => getPrisma().dewormProduct.findUnique({ where: { id } });
const productHash = (p: ProductRow) => hashProductContent({
  brandNameBn: p.brandNameBn, brandNameEn: p.brandNameEn, genericNameBn: p.genericNameBn, genericNameEn: p.genericNameEn, companyId: p.companyId,
  targetCodes: p.targetCodes, groupCodes: p.groupCodes, useCategories: p.useCategories, dosageForm: p.dosageForm, strengthText: p.strengthText, drugClass: p.drugClass,
  routeBn: p.routeBn, labelDoseText: p.labelDoseText, ageRestrictionText: p.ageRestrictionText, meatDays: p.meatDays, meatProhibited: p.meatProhibited,
  milkHours: p.milkHours, milkProhibited: p.milkProhibited, eggDays: p.eggDays, eggProhibited: p.eggProhibited, registrationNumber: p.registrationNumber,
  registrationExpiry: p.registrationExpiry, labelVersion: p.labelVersion, pregnancyPolicy: p.pregnancyPolicy, pregnancyEarlyPolicy: p.pregnancyEarlyPolicy, pregnancyMidPolicy: p.pregnancyMidPolicy, pregnancyLatePolicy: p.pregnancyLatePolicy, lactationPolicy: p.lactationPolicy, reproNoteBn: p.reproNoteBn, labelImageFileIds: p.labelImageFileIds, doseSpec: p.doseSpec,
});
const pLabel = (p: ProductRow) => `${p.brandNameEn} (${p.code})`;
const clearReview = { submittedAt: null, submittedByUserId: null, vetReviewedAt: null, vetReviewedByUserId: null, vetReviewHash: null } as const;

export type ProductAction =
  | { action: 'SUBMIT' }
  | { action: 'VET_PASS'; checklist: Record<string, boolean>; note?: string | null }
  | { action: 'VET_REJECT'; note: string }
  | { action: 'FINAL_APPROVE'; note?: string | null }
  | { action: 'FINAL_REJECT'; note: string }
  | { action: 'WITHDRAW'; note: string };

export async function productAction(id: string, actor: Actor, a: ProductAction, now: Date = new Date()): Promise<FlowResult<{ stage: ReviewStage }>> {
  const prisma = getPrisma();
  const p = await loadProduct(id);
  if (!p) return fail(404, 'PRODUCT_NOT_FOUND', 'প্রোডাক্ট পাওয়া যায়নি।');
  const roles = await rolesOf(actor);
  const stage = productStage(p);
  const base = { entityType: 'PRODUCT' as const, entityId: id, entityLabel: pLabel(p), actor };

  if (a.action === 'SUBMIT') {
    const g = gate(canSubmit(stage)); if (!g.ok) return g;
    const r = await productReadiness(p, now); if (!r.ok) return r;
    await prisma.dewormProduct.update({ where: { id }, data: { ...clearReview, submittedAt: now, submittedByUserId: actor.id } });
    await log({ ...base, action: 'SUBMIT', roleLabel: 'PREPARER', contentHash: productHash(p) });
    return ok({ stage: 'PENDING_VET' });
  }

  if (a.action === 'VET_PASS' || a.action === 'VET_REJECT') {
    const g = gate(canVetReview({ stage, actorId: actor.id, submitterId: p.submittedByUserId, isVetReviewer: roles.isVetReviewer })); if (!g.ok) return g;
    if (a.action === 'VET_REJECT') {
      const n = gate(rejectNoteOk(a.note)); if (!n.ok) return n;
      await prisma.dewormProduct.update({ where: { id }, data: clearReview });
      await log({ ...base, action: 'VET_REJECT', roleLabel: 'VET_REVIEWER', note: a.note });
      return ok({ stage: 'DRAFT' });
    }
    const miss = missingChecklist('PRODUCT', a.checklist);
    if (miss.length) return fail(422, 'CHECKLIST_INCOMPLETE', `চেকলিস্ট অসম্পূর্ণ: ${miss.join('; ')}`);
    const r = await productReadiness(p, now); if (!r.ok) return r;
    const hash = productHash(p);
    await prisma.dewormProduct.update({ where: { id }, data: { vetReviewedAt: now, vetReviewedByUserId: actor.id, vetReviewHash: hash } });
    await log({ ...base, action: 'VET_PASS', roleLabel: 'VET_REVIEWER', checklist: normalizeChecklist('PRODUCT', a.checklist), note: a.note ?? null, contentHash: hash });
    return ok({ stage: 'PENDING_FINAL' });
  }

  if (a.action === 'FINAL_APPROVE' || a.action === 'FINAL_REJECT') {
    if (a.action === 'FINAL_REJECT') {
      if (!roles.isFinalApprover) return fail(409, 'NOT_FINAL_APPROVER', 'আপনি চূড়ান্ত অনুমোদক নন।');
      if (stage !== 'PENDING_FINAL') return fail(409, 'WRONG_STAGE', 'এটি এখন চূড়ান্ত অনুমোদনের অপেক্ষায় নেই।');
      const n = gate(rejectNoteOk(a.note)); if (!n.ok) return n;
      await prisma.dewormProduct.update({ where: { id }, data: clearReview });
      await log({ ...base, action: 'FINAL_REJECT', roleLabel: 'FINAL_APPROVER', note: a.note });
      return ok({ stage: 'DRAFT' });
    }
    const hashNow = productHash(p);
    const g = gate(canFinalApprove({ stage, isFinalApprover: roles.isFinalApprover, hashNow, hashReviewed: p.vetReviewHash })); if (!g.ok) return g;
    const r = await productReadiness(p, now); if (!r.ok) return r;
    await prisma.dewormProduct.update({ where: { id }, data: { verification: 'VERIFIED', verifiedAt: now, verifiedByUserId: actor.id } });
    await log({ ...base, action: 'FINAL_APPROVE', roleLabel: 'FINAL_APPROVER', note: a.note ?? null, contentHash: hashNow });
    return ok({ stage: 'VERIFIED' });
  }

  const w = gate(canWithdraw({ isVetReviewer: roles.isVetReviewer, isFinalApprover: roles.isFinalApprover, note: a.note })); if (!w.ok) return w;
  await prisma.dewormProduct.update({ where: { id }, data: { verification: 'WITHDRAWN', verifiedAt: null, verifiedByUserId: null, ...clearReview } });
  await log({ ...base, action: 'WITHDRAW', roleLabel: roles.isFinalApprover ? 'FINAL_APPROVER' : 'VET_REVIEWER', note: a.note });
  return ok({ stage: 'WITHDRAWN' });
}

// ── rule versions ────────────────────────────────────────────────────────────

type VersionRow = NonNullable<Awaited<ReturnType<typeof loadVersion>>>;
const loadVersion = (id: string) => getPrisma().dewormRuleVersion.findUnique({ where: { id }, include: { rule: { include: { target: { select: { code: true, nameBn: true } } } } } });
const ruleHash = (v: VersionRow) => hashRuleContent(toDewormContent(v as never));
const vLabel = (v: VersionRow) => `${v.rule.code} v${v.versionNo}`;

export type RuleAction =
  | { action: 'SUBMIT' }
  | { action: 'VET_PASS'; checklist: Record<string, boolean>; note?: string | null }
  | { action: 'VET_REJECT'; note: string }
  | { action: 'FINAL_APPROVE'; note?: string | null }
  | { action: 'FINAL_REJECT'; note: string }
  | { action: 'ACTIVATE'; effectiveFromKey?: DateKey | null; effectiveUntilKey?: DateKey | null }
  | { action: 'WITHDRAW'; note: string };

export async function ruleAction(versionId: string, actor: Actor, a: RuleAction, now: Date = new Date()): Promise<FlowResult<{ stage: ReviewStage; status: string }>> {
  const prisma = getPrisma();
  const v = await loadVersion(versionId);
  if (!v) return fail(404, 'VERSION_NOT_FOUND', 'ভার্সন পাওয়া যায়নি।');
  const roles = await rolesOf(actor);
  const stage = ruleStage(v);
  const base = { entityType: 'RULE_VERSION' as const, entityId: versionId, entityLabel: vLabel(v), actor };
  const done = (status: string): FlowResult<{ stage: ReviewStage; status: string }> => ok({ stage: ruleStage({ status, vetReviewedAt: status === 'IN_REVIEW' ? v.vetReviewedAt : null }), status });
  const resetVet = () => prisma.dewormRuleVersion.update({ where: { id: versionId }, data: { vetReviewedAt: null, vetReviewedByUserId: null, vetReviewHash: null } });

  if (a.action === 'SUBMIT') {
    const g = gate(canSubmit(stage)); if (!g.ok) return g;
    const t = await adminTransition(versionId, 'IN_REVIEW', actor.id, {}, now); if (!t.ok) return t;
    await resetVet();
    await log({ ...base, action: 'SUBMIT', roleLabel: 'PREPARER', contentHash: ruleHash(v) });
    return ok({ stage: 'PENDING_VET', status: 'IN_REVIEW' });
  }

  if (a.action === 'VET_PASS' || a.action === 'VET_REJECT') {
    const g = gate(canVetReview({ stage, actorId: actor.id, submitterId: v.authorUserId, isVetReviewer: roles.isVetReviewer })); if (!g.ok) return g;
    if (a.action === 'VET_REJECT') {
      const n = gate(rejectNoteOk(a.note)); if (!n.ok) return n;
      const t = await adminTransition(versionId, 'DRAFT', actor.id, {}, now); if (!t.ok) return t;
      await resetVet();
      await log({ ...base, action: 'VET_REJECT', roleLabel: 'VET_REVIEWER', note: a.note });
      return ok({ stage: 'DRAFT', status: 'DRAFT' });
    }
    const miss = missingChecklist('RULE_VERSION', a.checklist);
    if (miss.length) return fail(422, 'CHECKLIST_INCOMPLETE', `চেকলিস্ট অসম্পূর্ণ: ${miss.join('; ')}`);
    const hash = ruleHash(v);
    await prisma.dewormRuleVersion.update({ where: { id: versionId }, data: { vetReviewedAt: now, vetReviewedByUserId: actor.id, vetReviewHash: hash } });
    await log({ ...base, action: 'VET_PASS', roleLabel: 'VET_REVIEWER', checklist: normalizeChecklist('RULE_VERSION', a.checklist), note: a.note ?? null, contentHash: hash });
    return ok({ stage: 'PENDING_FINAL', status: 'IN_REVIEW' });
  }

  if (a.action === 'FINAL_APPROVE' || a.action === 'FINAL_REJECT') {
    if (a.action === 'FINAL_REJECT') {
      if (!roles.isFinalApprover) return fail(409, 'NOT_FINAL_APPROVER', 'আপনি চূড়ান্ত অনুমোদক নন।');
      if (stage !== 'PENDING_FINAL') return fail(409, 'WRONG_STAGE', 'এটি এখন চূড়ান্ত অনুমোদনের অপেক্ষায় নেই।');
      const n = gate(rejectNoteOk(a.note)); if (!n.ok) return n;
      const t = await adminTransition(versionId, 'DRAFT', actor.id, {}, now); if (!t.ok) return t;
      await resetVet();
      await log({ ...base, action: 'FINAL_REJECT', roleLabel: 'FINAL_APPROVER', note: a.note });
      return ok({ stage: 'DRAFT', status: 'DRAFT' });
    }
    const hashNow = ruleHash(v);
    const g = gate(canFinalApprove({ stage, isFinalApprover: roles.isFinalApprover, hashNow, hashReviewed: v.vetReviewHash })); if (!g.ok) return g;
    const t = await adminTransition(versionId, 'APPROVED', actor.id, {}, now); if (!t.ok) return t;
    await log({ ...base, action: 'FINAL_APPROVE', roleLabel: 'FINAL_APPROVER', note: a.note ?? null, contentHash: hashNow });
    return done('APPROVED');
  }

  if (a.action === 'ACTIVATE') {
    if (!roles.isFinalApprover) return fail(409, 'NOT_FINAL_APPROVER', 'রুল চালু করার অধিকার চূড়ান্ত অনুমোদকের।');
    if (v.status !== 'APPROVED') return fail(409, 'WRONG_STAGE', 'শুধু অনুমোদিত রুল চালু করা যায়।');
    if (v.vetReviewHash !== ruleHash(v)) return fail(409, 'CONTENT_CHANGED', 'রিভিউয়ের পর তথ্য বদলেছে — আবার রিভিউ লাগবে।');
    const t = await adminTransition(versionId, 'ACTIVE', actor.id, { ...(a.effectiveFromKey !== undefined ? { effectiveFromKey: a.effectiveFromKey } : {}), ...(a.effectiveUntilKey !== undefined ? { effectiveUntilKey: a.effectiveUntilKey } : {}) }, now); if (!t.ok) return t;
    await log({ ...base, action: 'ACTIVATE', roleLabel: 'FINAL_APPROVER' });
    return ok({ stage: 'VERIFIED', status: 'ACTIVE' });
  }

  const w = gate(canWithdraw({ isVetReviewer: roles.isVetReviewer, isFinalApprover: roles.isFinalApprover, note: a.note })); if (!w.ok) return w;
  const t = await adminTransition(versionId, 'WITHDRAWN', actor.id, {}, now); if (!t.ok) return t;
  await log({ ...base, action: 'WITHDRAW', roleLabel: roles.isFinalApprover ? 'FINAL_APPROVER' : 'VET_REVIEWER', note: a.note });
  return ok({ stage: 'WITHDRAWN', status: 'WITHDRAWN' });
}

// ── bulk ─────────────────────────────────────────────────────────────────────

export interface BulkResult { requested: number; done: number; failed: Array<{ id: string; code: string; message: string }> }
export interface BulkInput { action: 'SUBMIT' | 'VET_PASS' | 'FINAL_APPROVE' | 'WITHDRAW' | 'ACTIVATE'; attest?: boolean; note?: string | null; effectiveFromKey?: DateKey | null }
const MAX_BULK = 200;

/**
 * Applies one action to many items. Every item goes through the SAME gates as a single action (roles, stage,
 * no self-review, readiness, content hash), so a bulk run can only succeed where each item would. Items that fail are listed.
 * A bulk vet review needs the reviewer to attest that each selected item was checked against its label/source.
 */
export async function bulkAction(entityType: VerifyEntity, ids: string[], actor: Actor, input: BulkInput): Promise<FlowResult<BulkResult>> {
  const unique = [...new Set(ids)];
  if (unique.length === 0 || unique.length > MAX_BULK) return fail(400, 'BULK_SIZE', `১ থেকে ${MAX_BULK}টি আইটেম বাছুন।`);
  if (input.action === 'VET_PASS' && input.attest !== true) return fail(422, 'ATTEST_REQUIRED', 'বাল্ক রিভিউয়ে নিশ্চিত করতে হবে যে প্রতিটি আইটেম লেবেল/সূত্রের সাথে মিলিয়ে দেখা হয়েছে।');
  if (input.action === 'ACTIVATE' && entityType !== 'RULE_VERSION') return fail(400, 'BULK_INVALID', 'চালু করা শুধু রুলের জন্য।');
  const allTrue = Object.fromEntries(checklistFor(entityType).map((i) => [i.key, true]));
  const failed: BulkResult['failed'] = [];
  let done = 0;
  for (const id of unique) {
    let r: FlowResult<unknown>;
    if (entityType === 'PRODUCT') {
      const a: ProductAction | null =
        input.action === 'SUBMIT' ? { action: 'SUBMIT' }
        : input.action === 'VET_PASS' ? { action: 'VET_PASS', checklist: allTrue, note: 'বাল্ক রিভিউ — প্রতিটি লেবেল মিলিয়ে দেখা হয়েছে' }
        : input.action === 'FINAL_APPROVE' ? { action: 'FINAL_APPROVE', note: 'বাল্ক অনুমোদন' }
        : input.action === 'WITHDRAW' ? { action: 'WITHDRAW', note: input.note ?? '' }
        : null;
      r = a ? await productAction(id, actor, a) : fail(400, 'BULK_INVALID', 'অসমর্থিত অ্যাকশন।');
    } else {
      const a: RuleAction | null =
        input.action === 'SUBMIT' ? { action: 'SUBMIT' }
        : input.action === 'VET_PASS' ? { action: 'VET_PASS', checklist: allTrue, note: 'বাল্ক রিভিউ — প্রতিটি রুল সূত্রের সাথে মিলিয়ে দেখা হয়েছে' }
        : input.action === 'FINAL_APPROVE' ? { action: 'FINAL_APPROVE', note: 'বাল্ক অনুমোদন' }
        : input.action === 'ACTIVATE' ? { action: 'ACTIVATE', effectiveFromKey: input.effectiveFromKey ?? null }
        : input.action === 'WITHDRAW' ? { action: 'WITHDRAW', note: input.note ?? '' }
        : null;
      r = a ? await ruleAction(id, actor, a) : fail(400, 'BULK_INVALID', 'অসমর্থিত অ্যাকশন।');
    }
    if (r.ok) done += 1;
    else failed.push({ id, code: r.code, message: r.message });
  }
  return ok({ requested: unique.length, done, failed });
}

// ── state of one item (for the review page) ──────────────────────────────────

export interface EntityState {
  entityType: VerifyEntity; id: string; stage: ReviewStage; status: string; submittedAt: Date | null; submittedByEmail: string | null;
  vetReviewedAt: Date | null; vetReviewedByEmail: string | null; changedSinceVetReview: boolean;
}
export async function entityState(entityType: VerifyEntity, id: string): Promise<FlowResult<EntityState>> {
  const prisma = getPrisma();
  const emailOf = async (uid: string | null) => (uid ? (await prisma.user.findUnique({ where: { id: uid }, select: { email: true } }))?.email ?? null : null);
  if (entityType === 'PRODUCT') {
    const p = await loadProduct(id);
    if (!p) return fail(404, 'PRODUCT_NOT_FOUND', 'প্রোডাক্ট পাওয়া যায়নি।');
    return ok({ entityType, id, stage: productStage(p), status: p.verification, submittedAt: p.submittedAt, submittedByEmail: await emailOf(p.submittedByUserId), vetReviewedAt: p.vetReviewedAt, vetReviewedByEmail: await emailOf(p.vetReviewedByUserId), changedSinceVetReview: !!p.vetReviewHash && p.vetReviewHash !== productHash(p) });
  }
  const r = await loadVersion(id);
  if (!r) return fail(404, 'VERSION_NOT_FOUND', 'ভার্সন পাওয়া যায়নি।');
  return ok({ entityType, id, stage: ruleStage(r), status: r.status, submittedAt: r.status === 'DRAFT' ? null : r.updatedAt, submittedByEmail: await emailOf(r.authorUserId), vetReviewedAt: r.vetReviewedAt, vetReviewedByEmail: await emailOf(r.vetReviewedByUserId), changedSinceVetReview: !!r.vetReviewHash && r.vetReviewHash !== ruleHash(r) });
}

// ── queue ────────────────────────────────────────────────────────────────────

export interface QueueItem {
  entityType: VerifyEntity; id: string; label: string; sublabel: string; stage: ReviewStage; status: string;
  submittedAt: Date | null; submittedByEmail: string | null; vetReviewedAt: Date | null; waitingDays: number | null; missing: string[];
}

export async function queue(now: Date = new Date()): Promise<{ items: QueueItem[]; counts: Record<ReviewStage | 'READY_TO_ACTIVATE', number> }> {
  const prisma = getPrisma();
  const [products, versions, animalGroups] = await Promise.all([
    prisma.dewormProduct.findMany({ where: { verification: { not: 'VERIFIED' } }, include: { company: { select: { nameEn: true, nameBn: true } } }, orderBy: { brandNameEn: 'asc' } }),
    prisma.dewormRuleVersion.findMany({ where: { status: { in: ['DRAFT', 'IN_REVIEW', 'APPROVED'] } }, include: { rule: { include: { target: { select: { nameBn: true } } } } }, orderBy: { createdAt: 'asc' } }),
    prisma.vaccinationGroup.findMany({ where: { unit: 'ANIMAL' }, select: { code: true } }),
  ]);
  const animal = new Set(animalGroups.map((g) => g.code));
  const userIds = [...new Set([...products.map((p) => p.submittedByUserId), ...versions.map((v) => v.authorUserId)].filter((x): x is string => !!x))];
  const users = await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, email: true } });
  const email = new Map(users.map((u) => [u.id, u.email]));
  const days = (d: Date | null) => (d ? Math.max(0, Math.floor((now.getTime() - d.getTime()) / 86400000)) : null);

  const items: QueueItem[] = [];
  for (const p of products) {
    const stage = productStage(p);
    if (stage === 'WITHDRAWN') continue;
    const missing: string[] = [];
    if (!p.companyId) missing.push('কোম্পানি');
    if (!p.registrationNumber) missing.push('রেজিস্ট্রেশন নম্বর');
    if (!p.registrationExpiry) missing.push('নিবন্ধনের মেয়াদ');
    if (!p.labelVersion) missing.push('লেবেল সংস্করণ');
    if (!p.labelDoseText) missing.push('লেবেলের মাত্রা');
    if (p.labelImageFileIds.length === 0) missing.push('লেবেলের ছবি');
    if (p.groupCodes.some((g) => animal.has(g)) && (p.pregnancyPolicy === 'UNKNOWN' || p.pregnancyEarlyPolicy === 'UNKNOWN' || p.pregnancyMidPolicy === 'UNKNOWN' || p.pregnancyLatePolicy === 'UNKNOWN' || p.lactationPolicy === 'UNKNOWN')) missing.push('গর্ভ/দুগ্ধ নীতি');
    items.push({ entityType: 'PRODUCT', id: p.id, label: p.brandNameEn, sublabel: `${p.company?.nameBn || p.company?.nameEn || 'কোম্পানি নেই'} • ${p.genericNameBn}`, stage, status: p.verification, submittedAt: p.submittedAt, submittedByEmail: p.submittedByUserId ? email.get(p.submittedByUserId) ?? null : null, vetReviewedAt: p.vetReviewedAt, waitingDays: days(p.submittedAt), missing });
  }
  for (const v of versions) {
    const stage = ruleStage(v);
    items.push({ entityType: 'RULE_VERSION', id: v.id, label: `${v.rule.code} v${v.versionNo}`, sublabel: `${v.rule.target.nameBn} • ${v.groupCodes.join(', ') || '—'}`, stage, status: v.status, submittedAt: v.status === 'DRAFT' ? null : v.updatedAt, submittedByEmail: v.authorUserId ? email.get(v.authorUserId) ?? null : null, vetReviewedAt: v.vetReviewedAt, waitingDays: v.status === 'DRAFT' ? null : days(v.updatedAt), missing: [] });
  }
  const counts = { DRAFT: 0, PENDING_VET: 0, PENDING_FINAL: 0, VERIFIED: 0, WITHDRAWN: 0, READY_TO_ACTIVATE: 0 };
  for (const i of items) {
    counts[i.stage] += 1;
    if (i.entityType === 'RULE_VERSION' && i.status === 'APPROVED') counts.READY_TO_ACTIVATE += 1;
  }
  return { items, counts };
}

// ── companies (bulk verify) ──────────────────────────────────────────────────

export async function listCompanies(statusFilter: 'PENDING' | 'ACTIVE' | 'ALL', search: string) {
  const where = {
    ...(statusFilter === 'PENDING' ? { status: 'PENDING_VERIFICATION' as const } : statusFilter === 'ACTIVE' ? { status: 'ACTIVE' as const } : {}),
    ...(search ? { OR: [{ nameBn: { contains: search, mode: 'insensitive' as const } }, { nameEn: { contains: search, mode: 'insensitive' as const } }, { companyCode: { contains: search, mode: 'insensitive' as const } }] } : {}),
  };
  const rows = await getPrisma().vetCompany.findMany({
    where, orderBy: [{ status: 'asc' }, { nameEn: 'asc' }], take: 500,
    select: { id: true, companyCode: true, nameBn: true, nameEn: true, licenseNumber: true, websiteUrl: true, status: true, isVerified: true, verifiedAt: true, _count: { select: { dewormProducts: true, vaccineProducts: true } } },
  });
  return rows.map((c) => ({ id: c.id, companyCode: c.companyCode, nameBn: c.nameBn, nameEn: c.nameEn, licenseNumber: c.licenseNumber, websiteUrl: c.websiteUrl, status: c.status, isVerified: c.isVerified, verifiedAt: c.verifiedAt, dewormProductCount: c._count.dewormProducts, vaccineProductCount: c._count.vaccineProducts }));
}

/** VERIFY = company is real and registered: becomes ACTIVE + verified (appears in product pickers). DEACTIVATE = hides it. Final approver / super admin only; every company is audited. */
export async function bulkCompanies(actor: Actor, ids: string[], action: 'VERIFY' | 'DEACTIVATE', note: string | null): Promise<FlowResult<{ requested: number; done: number; failed: Array<{ id: string; code: string; message: string }> }>> {
  const roles = await rolesOf(actor);
  if (!roles.canManageReviewers) return fail(403, 'FORBIDDEN', 'কোম্পানি যাচাই করতে পারবেন কেবল চূড়ান্ত অনুমোদক বা সুপার অ্যাডমিন।');
  const unique = [...new Set(ids)];
  if (unique.length === 0 || unique.length > 200) return fail(422, 'VALIDATION_ERROR', 'এক সাথে ১–২০০টি কোম্পানি বাছুন।');
  const prisma = getPrisma();
  const rows = await prisma.vetCompany.findMany({ where: { id: { in: unique } }, select: { id: true, nameEn: true, status: true, isVerified: true } });
  const byId = new Map(rows.map((r) => [r.id, r]));
  const failed: Array<{ id: string; code: string; message: string }> = [];
  let done = 0;
  for (const id of unique) {
    const c = byId.get(id);
    if (!c) { failed.push({ id, code: 'NOT_FOUND', message: 'কোম্পানি পাওয়া যায়নি' }); continue; }
    if (action === 'VERIFY' && c.status === 'ACTIVE' && c.isVerified) { failed.push({ id, code: 'ALREADY', message: `${c.nameEn}: আগেই যাচাই হয়েছে` }); continue; }
    if (action === 'DEACTIVATE' && c.status === 'INACTIVE') { failed.push({ id, code: 'ALREADY', message: `${c.nameEn}: আগেই নিষ্ক্রিয়` }); continue; }
    await prisma.vetCompany.update({
      where: { id },
      data: action === 'VERIFY' ? { status: 'ACTIVE', isVerified: true, verifiedAt: new Date(), verifiedById: actor.id } : { status: 'INACTIVE' },
    });
    await prisma.clinicalVerificationEvent.create({
      data: { domain: DOMAIN, entityType: 'COMPANY', entityId: id, entityLabel: c.nameEn, action: action === 'VERIFY' ? 'COMPANY_VERIFY' : 'COMPANY_DEACTIVATE', actorUserId: actor.id, actorRole: actor.role === 'SUPER_ADMIN' && !roles.isFinalApprover ? 'SUPER_ADMIN' : 'FINAL_APPROVER', note: nz(note), contentHash: null },
    });
    done += 1;
  }
  return ok({ requested: unique.length, done, failed });
}
