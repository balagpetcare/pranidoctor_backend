import { loadEnvironment } from '../src/shared/config/load-env.js';
loadEnvironment();
import bcrypt from 'bcryptjs';
import { OrganizationStatus, OrganizationType, OrgMemberRole, UserRole, UserStatus, DataGrantLevel } from '../src/generated/prisma/index.js';
import { prisma, disconnectPrisma } from '../src/lib/prisma.js';

const password = process.env.PORTAL_DEV_SEED_PASSWORD?.trim();
if (!password || password.length < 10) throw new Error('PORTAL_DEV_SEED_PASSWORD must be set (10+ characters); value is never printed.');
if ((process.env.NODE_ENV ?? 'development').toLowerCase() !== 'development') throw new Error('portal:dev-seed is development-only.');
const dbUrl = process.env.DATABASE_URL ?? '';
const dbHost = new URL(dbUrl).hostname;
if (!['localhost', '127.0.0.1', '::1'].includes(dbHost)) throw new Error('portal:dev-seed requires a localhost database.');

const email = 'portal-demo@pranidoctor.local';
const DEMO = 'DEMO — local portal fixture; removable with portal:dev-reset';
const definitions = [
  { key: 'medicine', type: OrganizationType.MEDICINE_COMPANY, nameEn: 'DEMO Medicine Portal', datasets: [['MEDICINE_USAGE', DataGrantLevel.AGGREGATE]] },
  { key: 'semen', type: OrganizationType.SEMEN_COMPANY, nameEn: 'DEMO Semen Portal', datasets: [['SEMEN_USAGE', DataGrantLevel.AGGREGATE]] },
  { key: 'council', type: OrganizationType.REGULATOR, nameEn: 'DEMO Council Portal', datasets: [['DOCTOR_REGISTRY', DataGrantLevel.DEIDENTIFIED], ['CASE_REVIEW', DataGrantLevel.DEIDENTIFIED], ['COMPLIANCE', DataGrantLevel.AGGREGATE]] },
  { key: 'authority', type: OrganizationType.GOVT_AUTHORITY, nameEn: 'DEMO Authority Portal', datasets: [['DISEASE_SURVEILLANCE', DataGrantLevel.AGGREGATE]] },
] as const;

async function main() {
  const hash = await bcrypt.hash(password, 12);
  const user = await prisma.user.upsert({ where: { email }, create: { email, passwordHash: hash, role: UserRole.ORG_USER, status: UserStatus.ACTIVE }, update: { passwordHash: hash, role: UserRole.ORG_USER, status: UserStatus.ACTIVE } });
  const vet = await prisma.vetCompany.upsert({ where: { companyCode: 'DEMO-PORTAL-VET' }, create: { companyCode: 'DEMO-PORTAL-VET', nameBn: 'ডেমো ভেট কোম্পানি', nameEn: 'DEMO VetCompany', shortNameEn: 'DEMO', isVerified: true, verifiedAt: new Date() }, update: { nameEn: 'DEMO VetCompany', isVerified: true } });
  const catalog = await prisma.catalogMedicineCompany.upsert({ where: { code: 'DEMO-PORTAL-CATALOG' }, create: { code: 'DEMO-PORTAL-CATALOG', name: 'DEMO CatalogMedicineCompany', country: 'DEMO', notes: DEMO }, update: { name: 'DEMO CatalogMedicineCompany', notes: DEMO, isActive: true } });
  const provider = await prisma.semenProvider.upsert({ where: { slug: 'demo-portal-semen' }, create: { slug: 'demo-portal-semen', name: 'DEMO SemenProvider', nameBn: 'ডেমো সিমেন প্রোভাইডার', description: DEMO }, update: { name: 'DEMO SemenProvider', description: DEMO, isActive: true } });

  for (const d of definitions) {
    let org = await prisma.organization.findFirst({ where: { nameEn: d.nameEn } });
    const links = d.type === OrganizationType.MEDICINE_COMPANY ? { vetCompanyId: vet.id, catalogCompanyId: catalog.id } : d.type === OrganizationType.SEMEN_COMPANY ? { semenProviderId: provider.id } : {};
    if (!org) org = await prisma.organization.create({ data: { type: d.type, status: OrganizationStatus.ACTIVE, nameBn: `ডেমো ${d.nameEn}`, nameEn: d.nameEn, shortName: 'DEMO', featureFlags: { demo: true }, maxMembers: 10, verifiedAt: new Date(), verifiedById: user.id, ...links } });
    else org = await prisma.organization.update({ where: { id: org.id }, data: { status: OrganizationStatus.ACTIVE, featureFlags: { demo: true }, ...links } });
    await prisma.organizationMember.upsert({ where: { organizationId_userId: { organizationId: org.id, userId: user.id } }, create: { organizationId: org.id, userId: user.id, orgRole: OrgMemberRole.ORG_ADMIN, acceptedAt: new Date() }, update: { orgRole: OrgMemberRole.ORG_ADMIN, isActive: true, acceptedAt: new Date() } });
    for (const [dataset, level] of d.datasets) await prisma.dataAccessGrant.upsert({ where: { id: `${org.id}-demo-${dataset}` }, create: { id: `${org.id}-demo-${dataset}`, organizationId: org.id, dataset, level, legalBasis: DEMO, approvedById: user.id }, update: { revokedAt: null, level, legalBasis: DEMO, approvedById: user.id } });
    if (d.key === 'medicine') await seedMedicine(vet.id, user.id);
    if (d.key === 'semen') await seedSemen(provider.id, user.id);
    if (d.key === 'council') await seedCouncil(org.id, user.id);
    if (d.key === 'authority') await prisma.aggDiseaseDx.upsert({ where: { weekStart_upazilaKey_speciesGroup_diseaseCode_certainty: { weekStart: '2026-12-14', upazilaKey: 'DEMO', speciesGroup: 'DEMO', diseaseCode: 'DEMO-DISEASE', certainty: 'CONFIRMED' } }, create: { weekStart: '2026-12-14', upazilaKey: 'DEMO', speciesGroup: 'DEMO', diseaseCode: 'DEMO-DISEASE', certainty: 'CONFIRMED', isCatalog: false, caseCount: 0 }, update: { caseCount: 0 } });
  }
  console.info('[portal:dev-seed] DEMO organizations, links, grants and clearly marked fixture rows upserted. Password was not printed.');
}

async function seedMedicine(companyId: string, userId: string) {
  const generic = await prisma.medicineGeneric.findFirst();
  if (!generic) return;
  const brand = await prisma.medicineBrand.upsert({ where: { brandCode: 'DEMO-PORTAL-BRAND-1' }, create: { brandCode: 'DEMO-PORTAL-BRAND-1', brandNameEn: 'DEMO VetCare One', brandNameBn: 'ডেমো ভেটকেয়ার এক', genericId: generic.id, companyId, registrationNumber: 'DEMO', submittedByUserId: userId, submittedAt: new Date() }, update: { companyId, brandNameEn: 'DEMO VetCare One', isActive: true } });
  await prisma.medicineBrand.upsert({ where: { brandCode: 'DEMO-PORTAL-BRAND-2' }, create: { brandCode: 'DEMO-PORTAL-BRAND-2', brandNameEn: 'DEMO VetCare Two', brandNameBn: 'ডেমো ভেটকেয়ার দুই', genericId: generic.id, companyId, registrationNumber: 'DEMO', submittedByUserId: userId, submittedAt: new Date() }, update: { companyId, brandNameEn: 'DEMO VetCare Two', isActive: true } });
  await prisma.medicineQualityReport.upsert({ where: { id: 'demo-portal-quality-report' }, create: { id: 'demo-portal-quality-report', brandId: brand.id, companyId, reporterType: 'DOCTOR', category: 'QUALITY_DEFECT', severity: 'LOW', description: DEMO, status: 'NEW' }, update: { companyId, brandId: brand.id, description: DEMO, status: 'NEW' } });
}
async function seedSemen(providerId: string, userId: string) {
  const bull = await prisma.semenBull.upsert({ where: { semenProviderId_code: { semenProviderId: providerId, code: 'DEMO-BULL-1' } }, create: { semenProviderId: providerId, code: 'DEMO-BULL-1', name: 'DEMO Bull One', healthCertFileIds: [], status: 'APPROVED', verifiedAt: new Date(), verifiedById: userId }, update: { name: 'DEMO Bull One', status: 'APPROVED', verifiedAt: new Date(), verifiedById: userId } });
  await prisma.semenBatch.upsert({ where: { semenProviderId_batchNo: { semenProviderId: providerId, batchNo: 'DEMO-BATCH-1' } }, create: { semenProviderId: providerId, bullId: bull.id, batchNo: 'DEMO-BATCH-1', status: 'APPROVED', origin: 'ADMIN', verifiedAt: new Date(), verifiedById: userId, strawsTotal: 10 }, update: { bullId: bull.id, status: 'APPROVED', origin: 'ADMIN', verifiedAt: new Date(), verifiedById: userId } });
}
async function seedCouncil(organizationId: string, userId: string) {
  await prisma.councilCase.upsert({ where: { id: 'demo-portal-council-case' }, create: { id: 'demo-portal-council-case', organizationId, licenseNumber: 'DEMO-LICENSE-1', status: 'OPEN', noticeText: DEMO, createdById: userId }, update: { organizationId, status: 'OPEN', noticeText: DEMO } });
}
main().catch((e) => { console.error('[portal:dev-seed] failed:', e instanceof Error ? e.message : 'unknown error'); process.exitCode = 1; }).finally(() => disconnectPrisma());
