import { createHash } from 'node:crypto';
import { getPrisma } from '../../shared/database/prisma.js';
import { fail, ok, type FlowResult } from '../service-flow/result.js';

export type MedicineEntity = 'BRAND' | 'VACCINE';
export type MedicineAction =
  | { action: 'SUBMIT' }
  | { action: 'VET_PASS'; note?: string | null }
  | { action: 'VET_REJECT'; note: string }
  | { action: 'FINAL_APPROVE'; note?: string | null }
  | { action: 'FINAL_REJECT'; note: string };
export type MedicineActor = { id: string; role: string };
type Stage = 'DRAFT' | 'PENDING_VET' | 'PENDING_FINAL' | 'VERIFIED' | 'WITHDRAWN';
const DOMAIN = 'MEDICINE';
const modelFor = (entity: MedicineEntity) => entity === 'BRAND' ? getPrisma().medicineBrand : getPrisma().vaccineProduct;
const stage = (row: any): Stage => row.verification === 'VERIFIED' ? 'VERIFIED' : row.verification === 'WITHDRAWN' ? 'WITHDRAWN' : !row.submittedAt ? 'DRAFT' : row.vetReviewedAt ? 'PENDING_FINAL' : 'PENDING_VET';
export const clinicalContentHash = (row: any) => createHash('sha256').update(JSON.stringify({
  id: row.id,
  companyId: row.companyId,
  code: row.code ?? row.brandCode,
  clinical: {
    names: [row.brandNameBn, row.brandNameEn, row.genericNameBn, row.genericNameEn],
    genericId: row.genericId,
    strengthValue: row.strengthValue,
    strengthUnit: row.strengthUnit,
    form: row.form,
    packSizeValue: row.packSizeValue,
    packSizeUnit: row.packSizeUnit,
    diseaseCodes: row.diseaseCodes,
    groupCodes: row.groupCodes,
    routeBn: row.routeBn,
    doseText: row.doseText,
    ageRestrictionText: row.ageRestrictionText,
    storageText: row.storageText,
    registrationNumber: row.registrationNumber,
    registrationExpiry: row.registrationExpiry,
    labelVersion: row.labelVersion,
    pregnancyPolicy: row.pregnancyPolicy,
    lactationPolicy: row.lactationPolicy,
    reproNoteBn: row.reproNoteBn,
    milkWithdrawalDays: row.milkWithdrawalDays,
    meatWithdrawalDays: row.meatWithdrawalDays,
  },
})).digest('hex');
const hash = clinicalContentHash;
const noteOk = (note?: string | null) => !!note && note.trim().length >= 3;

async function roles(actor: MedicineActor) {
  const rows = await getPrisma().clinicalReviewer.findMany({ where: { userId: actor.id, domain: DOMAIN, isActive: true }, select: { role: true } });
  return { vet: rows.some((r) => r.role === 'VET_REVIEWER'), final: rows.some((r) => r.role === 'FINAL_APPROVER') };
}
async function audit(entity: MedicineEntity, id: string, action: string, actor: MedicineActor, note?: string | null, contentHash?: string | null) {
  await getPrisma().clinicalVerificationEvent.create({ data: { domain: DOMAIN, entityType: entity, entityId: id, action, actorUserId: actor.id, actorRole: actor.role, note: note?.trim() || null, contentHash: contentHash ?? null } });
}

export async function medicineEntityAction(entity: MedicineEntity, id: string, actor: MedicineActor, input: MedicineAction, now = new Date()): Promise<FlowResult<{ stage: Stage }>> {
  const p: any = modelFor(entity);
  const row = await p.findUnique({ where: { id } });
  if (!row) return fail(404, 'NOT_FOUND', 'পণ্য পাওয়া যায়নি।');
  const current = stage(row); const r = await roles(actor);
  if (input.action === 'SUBMIT') {
    if (current !== 'DRAFT') return fail(409, 'WRONG_STAGE', 'শুধু খসড়া পণ্য জমা দেওয়া যায়।');
    await p.update({ where: { id }, data: { submittedAt: now, submittedByUserId: actor.id, vetReviewedAt: null, vetReviewedByUserId: null, vetReviewHash: null, verificationRejectionReason: null, verification: 'UNVERIFIED' } });
    await audit(entity, id, 'SUBMIT', actor, null, hash(row)); return ok({ stage: 'PENDING_VET' });
  }
  if (input.action === 'VET_PASS' || input.action === 'VET_REJECT') {
    if (!r.vet) return fail(403, 'NOT_VET_REVIEWER', 'আপনি মেডিসিন ভেট রিভিউয়ার নন।');
    if (current !== 'PENDING_VET') return fail(409, 'WRONG_STAGE', 'পণ্যটি ভেট রিভিউয়ের অপেক্ষায় নেই।');
    if (row.submittedByUserId === actor.id) return fail(409, 'SELF_REVIEW', 'জমাদাতা নিজে রিভিউ করতে পারবেন না।');
    if (input.action === 'VET_REJECT') {
      if (!noteOk(input.note)) return fail(422, 'NOTE_REQUIRED', 'প্রত্যাখ্যানের কারণ লিখুন।');
      await p.update({ where: { id }, data: { submittedAt: null, submittedByUserId: null, vetReviewedAt: null, vetReviewedByUserId: null, vetReviewHash: null, verificationRejectionReason: input.note } });
      await audit(entity, id, 'VET_REJECT', actor, input.note); return ok({ stage: 'DRAFT' });
    }
    const h = hash(row); await p.update({ where: { id }, data: { vetReviewedAt: now, vetReviewedByUserId: actor.id, vetReviewHash: h } });
    await audit(entity, id, 'VET_PASS', actor, input.note, h); return ok({ stage: 'PENDING_FINAL' });
  }
  if (!r.final) return fail(403, 'NOT_FINAL_APPROVER', 'আপনি চূড়ান্ত অনুমোদক নন।');
  if (current !== 'PENDING_FINAL') return fail(409, 'WRONG_STAGE', 'পণ্যটি চূড়ান্ত অনুমোদনের অপেক্ষায় নেই।');
  if (input.action === 'FINAL_REJECT') {
    if (!noteOk(input.note)) return fail(422, 'NOTE_REQUIRED', 'প্রত্যাখ্যানের কারণ লিখুন।');
    await p.update({ where: { id }, data: { submittedAt: null, submittedByUserId: null, vetReviewedAt: null, vetReviewedByUserId: null, vetReviewHash: null, verificationRejectionReason: input.note } });
    await audit(entity, id, 'FINAL_REJECT', actor, input.note); return ok({ stage: 'DRAFT' });
  }
  if (row.vetReviewHash !== hash(row)) return fail(409, 'CONTENT_CHANGED', 'রিভিউয়ের পর পণ্যের তথ্য বদলেছে।');
  await p.update({ where: { id }, data: { verification: 'VERIFIED', verifiedAt: now, verifiedByUserId: actor.id } });
  await audit(entity, id, 'FINAL_APPROVE', actor, input.note, row.vetReviewHash); return ok({ stage: 'VERIFIED' });
}

export async function medicineReviewers(actor: MedicineActor) {
  if (actor.role !== 'SUPER_ADMIN') return fail(403, 'FORBIDDEN', 'শুধু সুপার অ্যাডমিন রিভিউয়ার পরিচালনা করতে পারেন।');
  return ok(await getPrisma().clinicalReviewer.findMany({ where: { domain: DOMAIN }, orderBy: { createdAt: 'asc' } }));
}
