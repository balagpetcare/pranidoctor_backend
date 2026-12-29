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
    if (d.key === 'semen') await seedSemen(provider.id, user.id, org.id, hash);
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
async function seedSemen(providerId: string, userId: string, organizationId: string, passwordHash: string) {
  const bull = await prisma.semenBull.upsert({ where: { semenProviderId_code: { semenProviderId: providerId, code: 'DEMO-BULL-1' } }, create: { semenProviderId: providerId, code: 'DEMO-BULL-1', name: 'DEMO Bull One', healthCertFileIds: [], status: 'APPROVED', verifiedAt: new Date(), verifiedById: userId }, update: { name: 'DEMO Bull One', status: 'APPROVED', verifiedAt: new Date(), verifiedById: userId } });
  const batch = await prisma.semenBatch.upsert({ where: { semenProviderId_batchNo: { semenProviderId: providerId, batchNo: 'DEMO-BATCH-1' } }, create: { semenProviderId: providerId, bullId: bull.id, batchNo: 'DEMO-BATCH-1', status: 'APPROVED', origin: 'ADMIN', verifiedAt: new Date(), verifiedById: userId, strawsTotal: 10 }, update: { bullId: bull.id, status: 'APPROVED', origin: 'ADMIN', verifiedAt: new Date(), verifiedById: userId } });
  await seedSemenTechnicians(organizationId, batch.id, userId, passwordHash);
}

/**
 * Four technicians on the demo company's register, covering every lane the console draws: an active field worker
 * holding straws, one who has run dry, one application waiting for an answer and one invitation not yet accepted.
 * Fixed ids keep the seed re-runnable and keep the screenshots stable between runs.
 */
async function seedSemenTechnicians(organizationId: string, batchId: string, invitedById: string, passwordHash: string) {
  const day = 24 * 60 * 60 * 1000;
  const ago = (days: number) => new Date(Date.now() - days * day);
  const people = [
    { slug: 'rakib', nameBn: 'ডেমো রাকিব হাসান', nameEn: 'DEMO Rakib Hasan', district: 'ঢাকা', upazila: 'সাভার', area: 'সাভার ও আশুলিয়া', years: 6, fee: 500, emergency: true, code: 'DEMO-RT-01', note: 'সাভার রুটে নিয়মিত, গরমে সকালে যায়।' },
    { slug: 'salma', nameBn: 'ডেমো সালমা আক্তার', nameEn: 'DEMO Salma Akter', district: 'ঢাকা', upazila: 'ধামরাই', area: 'ধামরাই সদর', years: 3, fee: 400, emergency: false, code: 'DEMO-RT-02', note: null },
    { slug: 'jasim', nameBn: 'ডেমো জসিম উদ্দিন', nameEn: 'DEMO Jasim Uddin', district: 'গাজীপুর', upazila: 'কালিয়াকৈর', area: 'কালিয়াকৈর', years: 9, fee: 600, emergency: true, code: 'DEMO-RT-03', note: null },
    { slug: 'nurul', nameBn: 'ডেমো নুরুল ইসলাম', nameEn: 'DEMO Nurul Islam', district: 'মানিকগঞ্জ', upazila: 'সাটুরিয়া', area: 'সাটুরিয়া', years: 2, fee: 350, emergency: false, code: null, note: null },
  ];

  for (const [index, person] of people.entries()) {
    const email = `demo-tech-${person.slug}@pranidoctor.local`;
    const user = await prisma.user.upsert({
      where: { email },
      create: { email, passwordHash, role: UserRole.AI_TECHNICIAN, status: UserStatus.ACTIVE, phone: `0170000000${index + 1}` },
      update: { passwordHash, role: UserRole.AI_TECHNICIAN, status: UserStatus.ACTIVE },
    });
    const profile = await prisma.aiTechnicianProfile.upsert({
      where: { userId: user.id },
      create: { userId: user.id, displayName: person.nameEn, status: 'APPROVED', providerStatus: 'ACTIVE', publishedAt: ago(120), reviewedAt: ago(120), reviewedById: invitedById, district: person.district, upazila: person.upazila, unionOrArea: person.area, experienceYears: person.years, serviceFeeBdt: person.fee, acceptsEmergency: person.emergency, bio: DEMO },
      update: { displayName: person.nameEn, status: 'APPROVED', providerStatus: 'ACTIVE', district: person.district, upazila: person.upazila, unionOrArea: person.area, experienceYears: person.years, serviceFeeBdt: person.fee, acceptsEmergency: person.emergency },
    });

    // Person 3 applied from the partner app and is waiting; person 4 was invited and has not answered. Both are live
    // rows the register must show, so neither carries an acceptedAt or an endedAt.
    const requested = person.slug === 'jasim';
    const invited = person.slug === 'nurul';
    const linkId = `demo-tech-link-${person.slug}`;
    const link = await prisma.companyTechnicianLink.upsert({
      where: { id: linkId },
      create: {
        id: linkId,
        organizationId,
        aiTechnicianId: profile.id,
        status: requested ? 'REQUESTED' : invited ? 'INVITED' : 'ACTIVE',
        invitedById: requested ? user.id : invitedById,
        invitedAt: ago(requested ? 2 : invited ? 1 : 60),
        appliedAt: requested ? ago(2) : null,
        applicationNote: requested ? 'কালিয়াকৈর ও টঙ্গী এলাকায় ৯ বছর ধরে কৃত্রিম প্রজনন করি।' : null,
        acceptedAt: requested || invited ? null : ago(59),
        internalCode: person.code,
        note: person.note,
      },
      update: {
        status: requested ? 'REQUESTED' : invited ? 'INVITED' : 'ACTIVE',
        appliedAt: requested ? ago(2) : null,
        applicationNote: requested ? 'কালিয়াকৈর ও টঙ্গী এলাকায় ৯ বছর ধরে কৃত্রিম প্রজনন করি।' : null,
        acceptedAt: requested || invited ? null : ago(59),
        endedAt: null,
        endedBy: null,
        endReason: null,
        internalCode: person.code,
        note: person.note,
      },
    });

    if (requested || invited) continue;

    const onHand = person.slug === 'rakib' ? 6 : 0;
    const issued = person.slug === 'rakib' ? 10 : 4;
    const service = await prisma.aiTechnicianService.upsert({
      where: { id: `demo-tech-service-${person.slug}` },
      create: { id: `demo-tech-service-${person.slug}`, aiTechnicianId: profile.id, title: `${DEMO} AI visit`, animalType: 'CATTLE', basePrice: person.fee, status: 'ACTIVE' },
      update: { basePrice: person.fee, status: 'ACTIVE' },
    });
    const lotId = `demo-tech-lot-${person.slug}`;
    const lot = await prisma.technicianSemenInventory.upsert({
      where: { id: lotId },
      create: { id: lotId, aiTechnicianServiceId: service.id, semenBatchId: batchId, currentQuantity: onHand, usedQuantity: issued - onHand, batchNumber: 'DEMO-BATCH-1', expiryDate: new Date('2027-09-30T00:00:00.000Z'), sourceNote: DEMO, isActive: true },
      update: { currentQuantity: onHand, usedQuantity: issued - onHand, semenBatchId: batchId },
    });

    const issueId = `demo-tech-issue-${person.slug}`;
    await prisma.stockIssue.upsert({
      where: { id: issueId },
      create: { id: issueId, organizationId, linkId: link.id, batchId, quantityIssued: issued, quantityConfirmed: issued, status: 'CONFIRMED', issuedBy: invitedById, issuedAt: ago(person.slug === 'rakib' ? 9 : 40), confirmedAt: ago(person.slug === 'rakib' ? 8 : 39), confirmedBy: user.id, idempotencyKey: `demo-seed:${issueId}`, note: DEMO },
      update: { quantityIssued: issued, quantityConfirmed: issued, status: 'CONFIRMED' },
    });
    // No seed movement: `SemenStockMovement` rejects DELETE, so a fixture row written here could never be reset.
    void lot;
  }
}
async function seedCouncil(organizationId: string, userId: string) {
  await prisma.councilCase.upsert({ where: { id: 'demo-portal-council-case' }, create: { id: 'demo-portal-council-case', organizationId, licenseNumber: 'DEMO-LICENSE-1', status: 'OPEN', noticeText: DEMO, createdById: userId }, update: { organizationId, status: 'OPEN', noticeText: DEMO } });
}
main().catch((e) => { console.error('[portal:dev-seed] failed:', e instanceof Error ? e.message : 'unknown error'); process.exitCode = 1; }).finally(() => disconnectPrisma());
