import { z } from 'zod';

import { getPrisma } from '../../shared/database/prisma.js';
import type { PortalActor } from './portal-auth.service.js';
import { recordAdminAudit } from './portal-audit.js';

type Fail = { ok: false; status: number; code: string; message: string };
type Ok<T> = { ok: true; value: T };
const fail = (status: number, code: string, message: string): Fail => ({ ok: false, status, code, message });

const reportSchema = z.object({
  brandId: z.string().trim().min(1).optional(),
  vaccineProductId: z.string().trim().min(1).optional(),
  dewormProductId: z.string().trim().min(1).optional(),
  reporterType: z.enum(['DOCTOR', 'FARMER', 'TECHNICIAN']),
  category: z.enum(['ADVERSE_REACTION', 'QUALITY_DEFECT', 'EFFICACY', 'PACKAGING', 'OTHER']),
  severity: z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']),
  description: z.string().trim().min(10).max(5000),
  batchNo: z.string().trim().max(64).optional(),
}).refine((v) => Boolean(v.brandId || v.vaccineProductId || v.dewormProductId), 'একটি পণ্য নির্বাচন করুন।');

const scrub = (s: string) => s
  .replace(/https?:\/\/[^\s]+/gi, '[লিংক সরানো হয়েছে]')
  .replace(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/g, '[ইমেইল সরানো হয়েছে]')
  .replace(/(?:\+?880|0)1\d{9}/g, '[ফোন সরানো হয়েছে]');

async function companyId(actor: PortalActor) {
  if (actor.organization.type !== 'MEDICINE_COMPANY' || !actor.organization.vetCompanyId) return null;
  return actor.organization.vetCompanyId;
}

export async function medicineProfile(actor: PortalActor): Promise<Ok<unknown> | Fail> {
  const id = await companyId(actor); if (!id) return fail(403, 'WRONG_ORG_TYPE', 'Not available');
  const row = await getPrisma().vetCompany.findUnique({ where: { id }, select: { id: true, companyCode: true, nameBn: true, nameEn: true, shortNameEn: true, licenseNumber: true, status: true, isVerified: true, verifiedAt: true } });
  return row ? { ok: true, value: row } : fail(404, 'COMPANY_NOT_FOUND', 'Company not found');
}

export async function medicineProducts(actor: PortalActor): Promise<Ok<unknown> | Fail> {
  const id = await companyId(actor); if (!id) return fail(403, 'WRONG_ORG_TYPE', 'Not available');
  const p = getPrisma();
  const [brands, vaccines, deworms] = await Promise.all([
    p.medicineBrand.findMany({ where: { companyId: id }, select: { id: true, brandCode: true, brandNameBn: true, brandNameEn: true, registrationNumber: true, registrationExpiry: true, isActive: true, verification: true, submittedAt: true, vetReviewedAt: true, verificationRejectionReason: true } }),
    p.vaccineProduct.findMany({ where: { companyId: id }, select: { id: true, code: true, brandNameBn: true, brandNameEn: true, registrationNumber: true, registrationExpiry: true, isActive: true, verification: true, submittedAt: true, vetReviewedAt: true, verificationRejectionReason: true } }),
    p.dewormProduct.findMany({ where: { companyId: id }, select: { id: true, code: true, brandNameBn: true, brandNameEn: true, registrationNumber: true, registrationExpiry: true, isActive: true, verification: true, submittedAt: true, vetReviewedAt: true } }),
  ]);
  return { ok: true, value: { brands, vaccines, deworms } };
}

export async function submitMedicineProduct(actor: PortalActor, input: unknown, request?: Request): Promise<Ok<{ id: string }> | Fail> {
  const id = await companyId(actor); if (!id) return fail(403, 'WRONG_ORG_TYPE', 'Not available');
  const parsed = z.object({ productType: z.enum(['BRAND', 'VACCINE', 'DEWORM']), productId: z.string().trim().min(1), labelImageFileIds: z.array(z.string().trim().min(1)).max(10).optional() }).safeParse(input);
  if (!parsed.success) return fail(422, 'INVALID_INPUT', 'পণ্যের তথ্য সঠিক নয়।');
  const d = parsed.data; const p = getPrisma();
  if (d.productType === 'BRAND') {
    const row = await p.medicineBrand.findFirst({ where: { id: d.productId, companyId: id }, select: { id: true } }); if (!row) return fail(404, 'PRODUCT_NOT_FOUND', 'নিজের পণ্য নয় বা পাওয়া যায়নি।');
    await p.medicineBrand.update({ where: { id: row.id }, data: { verification: 'UNVERIFIED', submittedByUserId: actor.userId, submittedAt: new Date(), vetReviewedByUserId: null, vetReviewedAt: null, vetReviewHash: null } });
  } else if (d.productType === 'VACCINE') {
    const row = await p.vaccineProduct.findFirst({ where: { id: d.productId, companyId: id }, select: { id: true } }); if (!row) return fail(404, 'PRODUCT_NOT_FOUND', 'নিজের পণ্য নয় বা পাওয়া যায়নি।');
    await p.vaccineProduct.update({ where: { id: row.id }, data: { verification: 'UNVERIFIED', submittedByUserId: actor.userId, submittedAt: new Date(), vetReviewedByUserId: null, vetReviewedAt: null, vetReviewHash: null, ...(d.labelImageFileIds ? { labelImageFileIds: d.labelImageFileIds } : {}) } });
  } else {
    const row = await p.dewormProduct.findFirst({ where: { id: d.productId, companyId: id }, select: { id: true } }); if (!row) return fail(404, 'PRODUCT_NOT_FOUND', 'নিজের পণ্য নয় বা পাওয়া যায়নি।');
    await p.dewormProduct.update({ where: { id: row.id }, data: { verification: 'UNVERIFIED', submittedByUserId: actor.userId, submittedAt: new Date(), vetReviewedByUserId: null, vetReviewedAt: null, vetReviewHash: null, ...(d.labelImageFileIds ? { labelImageFileIds: d.labelImageFileIds } : {}) } });
  }
  await recordAdminAudit({ actorUserId: actor.userId, actorRole: 'ORG_USER', action: 'MEDICINE_PRODUCT_SUBMIT', targetType: d.productType, targetId: d.productId, organizationId: actor.organization.id, ...(request ? { request } : {}) });
  return { ok: true, value: { id: d.productId } };
}

export async function medicineReports(actor: PortalActor): Promise<Ok<unknown> | Fail> {
  const id = await companyId(actor); if (!id) return fail(403, 'WRONG_ORG_TYPE', 'Not available');
  const rows = await getPrisma().medicineQualityReport.findMany({ where: { companyId: id }, orderBy: { createdAt: 'desc' }, select: { id: true, brandId: true, vaccineProductId: true, dewormProductId: true, reporterType: true, category: true, severity: true, description: true, batchNo: true, status: true, companyResponse: true, respondedAt: true, createdAt: true } });
  return { ok: true, value: rows };
}

export async function createMedicineReport(actor: PortalActor, input: unknown, request?: Request): Promise<Ok<{ id: string }> | Fail> {
  const id = await companyId(actor); if (!id) return fail(403, 'WRONG_ORG_TYPE', 'Not available');
  const parsed = reportSchema.safeParse(input); if (!parsed.success) return fail(422, 'INVALID_INPUT', parsed.error.issues[0]?.message ?? 'Invalid input');
  const d = parsed.data; const p = getPrisma();
  const targets = [d.brandId && await p.medicineBrand.findFirst({ where: { id: d.brandId, companyId: id }, select: { id: true } }), d.vaccineProductId && await p.vaccineProduct.findFirst({ where: { id: d.vaccineProductId, companyId: id }, select: { id: true } }), d.dewormProductId && await p.dewormProduct.findFirst({ where: { id: d.dewormProductId, companyId: id }, select: { id: true } })];
  if (targets.some((x) => x === null)) return fail(404, 'PRODUCT_NOT_FOUND', 'নিজের পণ্য নয় বা পাওয়া যায়নি।');
  const row = await p.medicineQualityReport.create({ data: { companyId: id, reporterUserId: actor.userId, reporterType: d.reporterType, category: d.category, severity: d.severity, description: scrub(d.description), batchNo: d.batchNo ?? null, brandId: d.brandId ?? null, vaccineProductId: d.vaccineProductId ?? null, dewormProductId: d.dewormProductId ?? null }, select: { id: true } });
  await recordAdminAudit({ actorUserId: actor.userId, actorRole: 'ORG_USER', action: 'MEDICINE_QUALITY_REPORT_CREATE', targetType: 'MedicineQualityReport', targetId: row.id, organizationId: actor.organization.id, ...(request ? { request } : {}) });
  return { ok: true, value: row };
}

export async function respondMedicineReport(actor: PortalActor, reportId: string, response: string, request?: Request): Promise<Ok<{ id: string }> | Fail> {
  const id = await companyId(actor); if (!id) return fail(403, 'WRONG_ORG_TYPE', 'Not available');
  const text = response.trim(); if (text.length < 2 || text.length > 5000) return fail(422, 'INVALID_INPUT', 'উত্তর ২–৫০০০ অক্ষরের হতে হবে।');
  const row = await getPrisma().medicineQualityReport.findFirst({ where: { id: reportId, companyId: id, status: { not: 'CLOSED' } }, select: { id: true } });
  if (!row) return fail(404, 'REPORT_NOT_FOUND', 'Report not found');
  await getPrisma().medicineQualityReport.update({ where: { id: row.id }, data: { companyResponse: scrub(text), respondedAt: new Date(), status: 'COMPANY_RESPONDED' } });
  await recordAdminAudit({ actorUserId: actor.userId, actorRole: 'ORG_USER', action: 'MEDICINE_QUALITY_REPORT_RESPOND', targetType: 'MedicineQualityReport', targetId: row.id, organizationId: actor.organization.id, ...(request ? { request } : {}) });
  return { ok: true, value: row };
}
