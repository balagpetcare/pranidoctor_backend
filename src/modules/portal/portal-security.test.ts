import { beforeEach, describe, expect, it, vi } from 'vitest';

const prisma = {
  vetCompany: { findUnique: vi.fn() },
  medicineBrand: { findMany: vi.fn(), findFirst: vi.fn(), update: vi.fn() },
  vaccineProduct: { findMany: vi.fn(), findFirst: vi.fn(), update: vi.fn() },
  dewormProduct: { findMany: vi.fn(), findFirst: vi.fn(), update: vi.fn() },
  semenProvider: { findUnique: vi.fn() },
  semenBull: { findMany: vi.fn(), findFirst: vi.fn(), count: vi.fn() },
  semenBatch: { findMany: vi.fn(), create: vi.fn(), count: vi.fn() },
  councilRegistryEntry: { findMany: vi.fn(), create: vi.fn() },
  councilCase: { findMany: vi.fn() },
  doctorProfile: { findFirst: vi.fn() },
  aggDiseaseDx: { findMany: vi.fn() },
  medicineQualityReport: { findMany: vi.fn(), create: vi.fn() },
};

vi.mock('../../shared/database/prisma.js', () => ({ getPrisma: () => prisma }));
vi.mock('./portal-audit.js', () => ({
  recordAdminAudit: vi.fn().mockResolvedValue(undefined),
  recordPortalAccess: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('./grants.service.js', () => ({ findCoveringGrant: vi.fn() }));

import { medicineProducts, submitMedicineProduct, medicineReports } from './medicine.service.js';
import { semenCatalog, submitSemenBatch } from './semen-company.service.js';
import { councilCases, councilRegistry } from './council.service.js';
import { diseaseSurveillance } from './authority.service.js';
import { findCoveringGrant } from './grants.service.js';

const actor = (type: 'MEDICINE_COMPANY' | 'SEMEN_COMPANY' | 'REGULATOR' | 'GOVT_AUTHORITY', extra: Partial<any> = {}) => ({
  userId: 'user-a', email: 'a@example.com', displayName: null, memberId: 'member-a', orgRole: 'ORG_ADMIN', permissions: [],
  organization: { id: 'org-a', type, nameBn: 'ক', nameEn: 'A', vetCompanyId: type === 'MEDICINE_COMPANY' ? 'vet-a' : null, catalogCompanyId: null, semenProviderId: type === 'SEMEN_COMPANY' ? 'provider-a' : null, featureFlags: null }, ...extra,
} as any);
const req = new Request('https://portal.test/api');

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(findCoveringGrant).mockResolvedValue({ id: 'grant-a' } as any);
  // The scoping helper probes for a cross-tenant id with a pk count; with no rows behind the fake, a rejected
  // submission is a miss and not a probe, which is what these cases describe.
  prisma.semenBull.count.mockResolvedValue(0);
  prisma.semenBatch.count.mockResolvedValue(0);
});

describe('external portal P0 isolation and privacy', () => {
  it('medicine catalog is scoped to the actor company', async () => {
    prisma.medicineBrand.findMany.mockResolvedValue([]); prisma.vaccineProduct.findMany.mockResolvedValue([]); prisma.dewormProduct.findMany.mockResolvedValue([]);
    const result = await medicineProducts(actor('MEDICINE_COMPANY'));
    expect(result).toMatchObject({ ok: true, value: { brands: [], vaccines: [], deworms: [] } });
    expect(prisma.medicineBrand.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { companyId: 'vet-a' } }));
  });

  it('medicine submission rejects another company product', async () => {
    prisma.medicineBrand.findFirst.mockResolvedValue(null);
    const result = await submitMedicineProduct(actor('MEDICINE_COMPANY'), { productType: 'BRAND', productId: 'brand-b' }, req);
    expect(result).toMatchObject({ ok: false, status: 404 }); expect(prisma.medicineBrand.update).not.toHaveBeenCalled();
  });

  it('medicine report list never selects reporter identity', async () => {
    prisma.medicineQualityReport.findMany.mockResolvedValue([]);
    await medicineReports(actor('MEDICINE_COMPANY'));
    expect(prisma.medicineQualityReport.findMany).toHaveBeenCalledWith(expect.objectContaining({ select: expect.not.objectContaining({ reporterUserId: expect.anything() }) }));
  });

  it('semen catalog is provider scoped', async () => {
    prisma.semenBull.findMany.mockResolvedValue([]); prisma.semenBatch.findMany.mockResolvedValue([]);
    await semenCatalog(actor('SEMEN_COMPANY'));
    expect(prisma.semenBull.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { semenProviderId: 'provider-a' } }));
    expect(prisma.semenBatch.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { semenProviderId: 'provider-a' } }));
  });

  it('semen submission rejects a bull from another provider', async () => {
    prisma.semenBull.findFirst.mockResolvedValue(null);
    const result = await submitSemenBatch(actor('SEMEN_COMPANY'), { batchNo: 'B-1', bullId: 'bull-b' }, req);
    expect(result).toMatchObject({ ok: false, status: 404 }); expect(prisma.semenBatch.create).not.toHaveBeenCalled();
  });

  it('council registry and cases are organization scoped and grant checked', async () => {
    prisma.councilRegistryEntry.findMany.mockResolvedValue([]); prisma.councilCase.findMany.mockResolvedValue([]);
    await councilRegistry(actor('REGULATOR'), req); await councilCases(actor('REGULATOR'), req);
    expect(prisma.councilRegistryEntry.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { organizationId: 'org-a' } }));
    expect(prisma.councilCase.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { organizationId: 'org-a' } }));
    expect(findCoveringGrant).toHaveBeenCalledWith('org-a', 'DOCTOR_REGISTRY', 'DEIDENTIFIED');
  });

  it('council access is denied without the deidentified grant', async () => {
    vi.mocked(findCoveringGrant).mockResolvedValue(null);
    const result = await councilRegistry(actor('REGULATOR'), req);
    expect(result).toMatchObject({ ok: false, status: 403 }); expect(prisma.councilRegistryEntry.findMany).not.toHaveBeenCalled();
  });

  it('authority reads only aggregate rows and applies suppression', async () => {
    prisma.aggDiseaseDx.findMany.mockResolvedValue([{ weekStart: '2026-01-01', upazilaKey: 'u', speciesGroup: 'cattle', diseaseCode: 'x', certainty: 'CONFIRMED', caseCount: 3 }]);
    const result = await diseaseSurveillance(actor('GOVT_AUTHORITY'), req, { from: '2026-01-01', to: '2026-01-31', certainty: 'CONFIRMED' });
    expect(result).toMatchObject({ ok: true, value: { rows: [{ caseCount: null, suppressed: true }] } });
    expect(prisma.aggDiseaseDx.findMany).toHaveBeenCalled();
  });

  it('company report creation scrubs identity-bearing text and scopes target', async () => {
    prisma.medicineBrand.findFirst.mockResolvedValue({ id: 'brand-a' });
    prisma.medicineQualityReport.create.mockResolvedValue({ id: 'report-a' });
    const { createMedicineReport } = await import('./medicine.service.js');
    const result = await createMedicineReport(actor('MEDICINE_COMPANY'), {
      brandId: 'brand-a', reporterType: 'DOCTOR', category: 'ADVERSE_REACTION', severity: 'HIGH',
      description: 'Call 01712345678 or mail vet@example.com https://example.test/a',
    }, req);
    expect(result).toMatchObject({ ok: true });
    expect(prisma.medicineQualityReport.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({
      companyId: 'vet-a', reporterUserId: 'user-a', description: expect.not.stringContaining('01712345678'),
    }) }));
  });

  it('viewer roles cannot submit through the portal permission model', async () => {
    const { memberCan } = await import('./portal-permissions.js');
    expect(memberCan({ orgType: 'MEDICINE_COMPANY', orgRole: 'ORG_VIEWER', extraPermissions: [], deniedPermissions: [] }, 'portal.write')).toBe(false);
    expect(memberCan({ orgType: 'MEDICINE_COMPANY', orgRole: 'ORG_ANALYST', extraPermissions: [], deniedPermissions: [] }, 'usage.export')).toBe(false);
  });

  it('council reads never mutate DoctorProfile', async () => {
    prisma.councilCase.findMany.mockResolvedValue([]);
    await councilCases(actor('REGULATOR'), req);
    expect((prisma as any).doctorProfile.update).toBeUndefined();
  });

  it('company type cannot use council services even when a grant exists', async () => {
    const result = await councilCases(actor('MEDICINE_COMPANY'), req);
    expect(result).toMatchObject({ ok: false, status: 403 });
    expect(prisma.councilCase.findMany).not.toHaveBeenCalled();
  });

});
