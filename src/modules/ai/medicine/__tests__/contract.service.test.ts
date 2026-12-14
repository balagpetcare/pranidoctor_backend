import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CONTRACT_AUDIT_EVENT_TYPES } from '../medicine.constants.js';

const prisma = vi.hoisted(() => ({
  medicineContract: { findMany: vi.fn(), findUnique: vi.fn(), create: vi.fn(), update: vi.fn(), count: vi.fn() },
  medicineContractBrand: { findMany: vi.fn(), upsert: vi.fn(), delete: vi.fn() },
  medicineContractAudit: { create: vi.fn() },
}));

vi.mock('../../../../shared/database/prisma.js', () => ({ getPrisma: () => prisma }));

import { ContractService, getContractService, resetContractServiceForTests } from '../contracts/contract.service.js';

/** A database row as Prisma returns it (the service turns it into a view). */
const row = (over: Record<string, unknown> = {}) => ({
  id: 'contract-1',
  contractCode: 'CAMP-2026-Q1',
  contractType: 'CAMPAIGN',
  status: 'DRAFT',
  sponsorCompanyId: null,
  organizationId: null,
  campaignId: null,
  regionScope: ['DHAKA'],
  titleEn: 'Campaign 2026 Q1',
  titleBn: 'ক্যাম্পেইন ২০২৬',
  description: null,
  priorityScore: 100,
  sponsorWeight: 1,
  campaignWeight: 1,
  regionWeight: 1,
  organizationWeight: 1,
  effectiveFrom: new Date('2026-01-01T00:00:00Z'),
  effectiveUntil: null,
  rulesJson: null,
  exclusionsJson: null,
  budgetBdt: 100000,
  spentBdt: 0,
  createdById: null,
  approvedById: null,
  approvedAt: null,
  createdAt: new Date('2026-01-01T00:00:00Z'),
  updatedAt: new Date('2026-01-01T00:00:00Z'),
  sponsorCompany: null,
  _count: { contractBrands: 2 },
  ...over,
});

const auditEvents = (): string[] => prisma.medicineContractAudit.create.mock.calls.map((c) => (c[0] as { data: { eventType: string } }).data.eventType);

describe('ContractService', () => {
  let service: ContractService;

  beforeEach(() => {
    resetContractServiceForTests();
    for (const m of Object.values(prisma)) for (const f of Object.values(m)) (f as ReturnType<typeof vi.fn>).mockReset();
    prisma.medicineContractAudit.create.mockResolvedValue({});
    service = getContractService();
  });

  afterEach(() => resetContractServiceForTests());

  describe('list', () => {
    it('maps rows to views and returns the total', async () => {
      prisma.medicineContract.findMany.mockResolvedValue([row()]);
      prisma.medicineContract.count.mockResolvedValue(1);
      const r = await service.list({ limit: 10, offset: 0 });
      expect(r.total).toBe(1);
      expect(r.items[0]).toMatchObject({
        contractCode: 'CAMP-2026-Q1',
        brandCount: 2,
        sponsorWeight: '1',
        budgetBdt: '100000',
        effectiveFrom: '2026-01-01T00:00:00.000Z',
        effectiveUntil: null,
      });
    });

    it('filters by status and by contract type', async () => {
      prisma.medicineContract.findMany.mockResolvedValue([]);
      prisma.medicineContract.count.mockResolvedValue(0);
      await service.list({ status: 'ACTIVE', contractType: 'SPONSOR' });
      expect(prisma.medicineContract.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: expect.objectContaining({ status: 'ACTIVE', contractType: 'SPONSOR' }) }),
      );
    });

    it('activeOnly keeps the date window even when a search text is also given', async () => {
      prisma.medicineContract.findMany.mockResolvedValue([]);
      prisma.medicineContract.count.mockResolvedValue(0);
      await service.list({ activeOnly: true, search: 'camp' });
      const where = (prisma.medicineContract.findMany.mock.calls[0]?.[0] as { where: { status: string; AND: Array<{ OR: unknown[] }> } }).where;
      expect(where.status).toBe('ACTIVE');
      expect(where.AND).toHaveLength(2);
      expect(where.AND[0]?.OR).toEqual(expect.arrayContaining([{ effectiveUntil: null }]));
      expect(where.AND[1]?.OR).toHaveLength(3);
    });
  });

  describe('getById', () => {
    it('returns the contract when found', async () => {
      prisma.medicineContract.findUnique.mockResolvedValue(row());
      expect((await service.getById('contract-1')).id).toBe('contract-1');
    });
    it('throws when it does not exist', async () => {
      prisma.medicineContract.findUnique.mockResolvedValue(null);
      await expect(service.getById('non-existent')).rejects.toThrow('Contract not found: non-existent');
    });
  });

  describe('create', () => {
    const input = {
      contractCode: 'NEW-CAMP',
      contractType: 'CAMPAIGN' as const,
      titleEn: 'New Campaign',
      effectiveFrom: new Date('2026-02-01T00:00:00Z'),
    };

    it('rejects a duplicate contract code', async () => {
      prisma.medicineContract.findUnique.mockResolvedValue(row());
      await expect(service.create(input, 'user-1')).rejects.toThrow('Contract code already exists: NEW-CAMP');
      expect(prisma.medicineContract.create).not.toHaveBeenCalled();
    });

    it('always starts as DRAFT with defaults, records the creator and writes an audit event', async () => {
      prisma.medicineContract.findUnique.mockResolvedValue(null);
      prisma.medicineContract.create.mockResolvedValue(row({ id: 'contract-new', contractCode: 'NEW-CAMP', status: 'DRAFT' }));
      const r = await service.create(input, 'user-1');
      expect(r).toMatchObject({ contractCode: 'NEW-CAMP', status: 'DRAFT' });
      expect(prisma.medicineContract.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ status: 'DRAFT', priorityScore: 100, regionScope: [], createdById: 'user-1', budgetBdt: null }),
        }),
      );
      expect(auditEvents()).toEqual([CONTRACT_AUDIT_EVENT_TYPES.CREATED]);
    });
  });

  describe('status changes', () => {
    beforeEach(() => {
      prisma.medicineContract.findUnique.mockResolvedValue(row());
    });

    it('activate sets ACTIVE and audits ACTIVATED', async () => {
      prisma.medicineContract.update.mockResolvedValue(row({ status: 'ACTIVE' }));
      const r = await service.activate('contract-1', 'user-1');
      expect(prisma.medicineContract.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'contract-1' }, data: { status: 'ACTIVE' } }));
      expect(r.status).toBe('ACTIVE');
      expect(auditEvents()).toEqual([CONTRACT_AUDIT_EVENT_TYPES.ACTIVATED]);
    });

    it('pause sets PAUSED and audits PAUSED', async () => {
      prisma.medicineContract.update.mockResolvedValue(row({ status: 'PAUSED' }));
      const r = await service.pause('contract-1', 'user-1');
      expect(r.status).toBe('PAUSED');
      expect(auditEvents()).toEqual([CONTRACT_AUDIT_EVENT_TYPES.PAUSED]);
    });

    it('a missing contract cannot be activated', async () => {
      prisma.medicineContract.findUnique.mockResolvedValue(null);
      await expect(service.activate('contract-1')).rejects.toThrow('Contract not found: contract-1');
      expect(prisma.medicineContract.update).not.toHaveBeenCalled();
    });

    it('approve activates and records who approved and when', async () => {
      prisma.medicineContract.update.mockResolvedValue(row({ status: 'ACTIVE', approvedById: 'admin-1', approvedAt: new Date('2026-03-01T00:00:00Z') }));
      const r = await service.approve('contract-1', 'admin-1');
      expect(prisma.medicineContract.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ status: 'ACTIVE', approvedById: 'admin-1', approvedAt: expect.any(Date) }) }),
      );
      expect(r.approvedById).toBe('admin-1');
      expect(auditEvents()).toEqual([CONTRACT_AUDIT_EVENT_TYPES.APPROVED]);
    });
  });

  describe('brands', () => {
    const cb = (over: Record<string, unknown> = {}) => ({
      id: 'cb-1',
      contractId: 'contract-1',
      brandId: 'brand-1',
      boostScore: 10,
      exclusiveInContract: false,
      createdAt: new Date('2026-01-01T00:00:00Z'),
      brand: { brandCode: 'BRAND1', brandNameEn: 'Brand 1' },
      ...over,
    });

    it('addBrand upserts the link (boost defaults to 0) and audits BRAND_ADDED', async () => {
      prisma.medicineContractBrand.upsert.mockResolvedValue(cb({ boostScore: 0 }));
      const r = await service.addBrand('contract-1', 'brand-1', undefined, 'user-1');
      expect(prisma.medicineContractBrand.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { contractId_brandId: { contractId: 'contract-1', brandId: 'brand-1' } },
          create: expect.objectContaining({ boostScore: 0, exclusiveInContract: false }),
        }),
      );
      expect(r).toMatchObject({ brandCode: 'BRAND1', boostScore: '0' });
      expect(auditEvents()).toEqual([CONTRACT_AUDIT_EVENT_TYPES.BRAND_ADDED]);
    });

    it('addBrand passes the boost and exclusivity options through', async () => {
      prisma.medicineContractBrand.upsert.mockResolvedValue(cb({ exclusiveInContract: true }));
      await service.addBrand('contract-1', 'brand-1', { boostScore: 10, exclusiveInContract: true });
      expect(prisma.medicineContractBrand.upsert).toHaveBeenCalledWith(
        expect.objectContaining({ create: expect.objectContaining({ boostScore: 10, exclusiveInContract: true }) }),
      );
    });

    it('removeBrand returns true and audits, or false when nothing was linked', async () => {
      prisma.medicineContractBrand.delete.mockResolvedValueOnce({});
      expect(await service.removeBrand('contract-1', 'brand-1', 'user-1')).toBe(true);
      expect(auditEvents()).toEqual([CONTRACT_AUDIT_EVENT_TYPES.BRAND_REMOVED]);

      prisma.medicineContractBrand.delete.mockRejectedValueOnce(new Error('Record not found'));
      expect(await service.removeBrand('contract-1', 'brand-2')).toBe(false);
    });

    it('getContractBrands maps the linked brands', async () => {
      prisma.medicineContractBrand.findMany.mockResolvedValue([cb()]);
      const r = await service.getContractBrands('contract-1');
      expect(r).toHaveLength(1);
      expect(r[0]).toMatchObject({ brandCode: 'BRAND1', brandNameEn: 'Brand 1', boostScore: '10' });
    });
  });

  describe('getActiveContractsForContext', () => {
    it('returns nothing, and does not query, when no context is given', async () => {
      expect(await service.getActiveContractsForContext({})).toEqual([]);
      expect(prisma.medicineContract.findMany).not.toHaveBeenCalled();
    });

    it('asks only for ACTIVE contracts inside their dates that match the company, organisation or region', async () => {
      prisma.medicineContract.findMany.mockResolvedValue([row({ status: 'ACTIVE' })]);
      const r = await service.getActiveContractsForContext({ companyId: 'co-1', organizationId: 'org-1', region: 'DHAKA' });
      expect(r).toHaveLength(1);
      const where = (prisma.medicineContract.findMany.mock.calls[0]?.[0] as { where: { status: string; OR: unknown[] } }).where;
      expect(where.status).toBe('ACTIVE');
      expect(where.OR).toEqual([
        { sponsorCompanyId: 'co-1' },
        { contractType: 'ORGANIZATION', organizationId: 'org-1' },
        { contractType: 'REGIONAL', regionScope: { has: 'DHAKA' } },
      ]);
    });
  });
});
