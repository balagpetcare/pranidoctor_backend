import { loadEnvironment } from '../src/shared/config/load-env.js';
loadEnvironment();
import { prisma, disconnectPrisma } from '../src/lib/prisma.js';
if ((process.env.NODE_ENV ?? 'development').toLowerCase() !== 'development') throw new Error('portal:dev-reset is development-only.');
const host = new URL(process.env.DATABASE_URL ?? '').hostname;
if (!['localhost', '127.0.0.1', '::1'].includes(host)) throw new Error('portal:dev-reset requires a localhost database.');
async function main() {
  const orgs = await prisma.organization.findMany({ where: { featureFlags: { path: ['demo'], equals: true } }, select: { id: true } });
  const orgIds = orgs.map((o) => o.id);
  if (!orgIds.length) return console.info('[portal:dev-reset] no DEMO organizations found.');
  await prisma.$transaction(async (tx) => {
    await tx.dataAccessGrant.deleteMany({ where: { organizationId: { in: orgIds } } });
    await tx.organizationMember.deleteMany({ where: { organizationId: { in: orgIds } } });
    // Technician fixtures go before the batch they point at, and before the organisation the issues belong to.
    await tx.stockIssue.deleteMany({ where: { organizationId: { in: orgIds } } });
    await tx.technicianSemenInventory.deleteMany({ where: { id: { startsWith: 'demo-tech-lot-' } } });
    await tx.aiTechnicianService.deleteMany({ where: { id: { startsWith: 'demo-tech-service-' } } });
    await tx.companyTechnicianLink.deleteMany({ where: { id: { startsWith: 'demo-tech-link-' } } });
    await tx.organization.deleteMany({ where: { id: { in: orgIds } } });
    await tx.medicineQualityReport.deleteMany({ where: { id: 'demo-portal-quality-report' } });
    await tx.medicineBrand.deleteMany({ where: { brandCode: { startsWith: 'DEMO-PORTAL-' } } });
    await tx.semenBatch.deleteMany({ where: { batchNo: { startsWith: 'DEMO-' } } });
    await tx.semenBull.deleteMany({ where: { code: { startsWith: 'DEMO-' } } });
    await tx.councilCase.deleteMany({ where: { id: 'demo-portal-council-case' } });
    await tx.aggDiseaseDx.deleteMany({ where: { upazilaKey: 'DEMO' } });
    await tx.vetCompany.deleteMany({ where: { companyCode: 'DEMO-PORTAL-VET' } });
    await tx.catalogMedicineCompany.deleteMany({ where: { code: 'DEMO-PORTAL-CATALOG' } });
    await tx.semenProvider.deleteMany({ where: { slug: 'demo-portal-semen' } });
  });
  await prisma.user.deleteMany({ where: { email: 'portal-demo@pranidoctor.local' } });
  await prisma.user.deleteMany({ where: { email: { startsWith: 'demo-tech-' } } });
  console.info('[portal:dev-reset] DEMO portal fixture removed.');
}
main().catch((e) => { console.error('[portal:dev-reset] failed:', e instanceof Error ? e.message : 'unknown error'); process.exitCode = 1; }).finally(() => disconnectPrisma());
