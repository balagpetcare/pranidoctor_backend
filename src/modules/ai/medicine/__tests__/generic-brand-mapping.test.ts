import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  generic: { getById: vi.fn(), findByCode: vi.fn(), list: vi.fn() },
  brand: { getById: vi.fn(), getBrandsForGeneric: vi.fn() },
  repo: { getSubstitutes: vi.fn(), linkBrandToGeneric: vi.fn() },
  prisma: {
    medicineBrand: { findMany: vi.fn(), count: vi.fn() },
    medicineGeneric: { count: vi.fn() },
  },
}));

vi.mock('../knowledge/generic-registry.service.js', () => ({ getGenericRegistryService: () => h.generic }));
vi.mock('../knowledge/brand-registry.service.js', () => ({ getBrandRegistryService: () => h.brand }));
vi.mock('../knowledge/medicine-knowledge.repository.js', () => ({ getMedicineKnowledgeRepository: () => h.repo }));
vi.mock('../../../../shared/database/prisma.js', () => ({ getPrisma: () => h.prisma }));

import {
  GenericBrandMappingService,
  getGenericBrandMappingService,
  resetGenericBrandMappingServiceForTests,
} from '../mapping/generic-brand-mapping.service.js';

const generic = (over: Record<string, unknown> = {}) => ({
  id: 'gen-1',
  genericCode: 'AMOX',
  genericNameEn: 'Amoxicillin',
  drugClass: 'ANTIBIOTIC',
  therapeuticCategory: 'ANTI_INFECTIVE',
  prescriptionRequired: true,
  isActive: true,
  ...over,
});

const brand = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  brandCode: `B-${id}`,
  brandNameEn: `Brand ${id}`,
  genericId: 'gen-1',
  genericCode: 'AMOX',
  companyId: 'co-1',
  companyCode: 'ACI',
  companyNameEn: 'ACI',
  form: 'INJECTION',
  strengthValue: '10',
  strengthUnit: 'ml',
  mrpBdt: '120',
  ...over,
});

describe('GenericBrandMappingService', () => {
  let service: GenericBrandMappingService;

  beforeEach(() => {
    resetGenericBrandMappingServiceForTests();
    for (const group of [h.generic, h.brand, h.repo, h.prisma.medicineBrand, h.prisma.medicineGeneric])
      for (const f of Object.values(group)) (f as ReturnType<typeof vi.fn>).mockReset();
    service = getGenericBrandMappingService();
  });

  afterEach(() => resetGenericBrandMappingServiceForTests());

  it('getBrandsForGeneric asks only for active brands', async () => {
    h.brand.getBrandsForGeneric.mockResolvedValue([brand('1'), brand('2')]);
    const r = await service.getBrandsForGeneric('gen-1');
    expect(r).toHaveLength(2);
    expect(h.brand.getBrandsForGeneric).toHaveBeenCalledWith('gen-1', { isActive: true });
  });

  it('getBrandsForGenericCode returns [] for an unknown code, brands for a known one', async () => {
    h.generic.findByCode.mockResolvedValueOnce(null);
    expect(await service.getBrandsForGenericCode('NOPE')).toEqual([]);
    expect(h.brand.getBrandsForGeneric).not.toHaveBeenCalled();

    h.generic.findByCode.mockResolvedValueOnce(generic());
    h.brand.getBrandsForGeneric.mockResolvedValue([brand('1')]);
    expect(await service.getBrandsForGenericCode('AMOX')).toHaveLength(1);
    expect(h.brand.getBrandsForGeneric).toHaveBeenCalledWith('gen-1', { isActive: true });
  });

  it('getGenericForBrand follows brand → generic', async () => {
    h.brand.getById.mockResolvedValue(brand('1'));
    h.generic.getById.mockResolvedValue(generic());
    expect((await service.getGenericForBrand('1'))?.id).toBe('gen-1');
    expect(h.generic.getById).toHaveBeenCalledWith('gen-1');
  });

  it('getFullMappingForGeneric lists the generic with its brands', async () => {
    h.generic.getById.mockResolvedValue(generic());
    h.brand.getBrandsForGeneric.mockResolvedValue([brand('1'), brand('2')]);
    const r = await service.getFullMappingForGeneric('gen-1');
    expect(r).toMatchObject({ genericId: 'gen-1', genericCode: 'AMOX', genericNameEn: 'Amoxicillin' });
    expect(r?.brands.map((b) => b.brandId)).toEqual(['1', '2']);
    expect(r?.brands[0]).toMatchObject({ companyNameEn: 'ACI', mrpBdt: '120' });
  });

  it('getFullMappingForGeneric returns null when the registry has no generic', async () => {
    h.generic.getById.mockResolvedValue(null);
    expect(await service.getFullMappingForGeneric('x')).toBeNull();
  });

  it('getFullMappingForBrand joins brand, generic and company', async () => {
    h.brand.getById.mockResolvedValue(brand('1'));
    h.generic.getById.mockResolvedValue(generic());
    const r = await service.getFullMappingForBrand('1');
    expect(r).toMatchObject({
      brandId: '1',
      generic: { genericCode: 'AMOX', drugClass: 'ANTIBIOTIC', prescriptionRequired: true },
      company: { companyId: 'co-1', companyCode: 'ACI' },
    });
  });

  it('getFullMappingForBrand returns null when the generic is missing', async () => {
    h.brand.getById.mockResolvedValue(brand('1'));
    h.generic.getById.mockResolvedValue(null);
    expect(await service.getFullMappingForBrand('1')).toBeNull();
  });

  it('findAlternativeBrands excludes the brand itself', async () => {
    h.brand.getById.mockResolvedValue(brand('1'));
    h.brand.getBrandsForGeneric.mockResolvedValue([brand('1'), brand('2'), brand('3')]);
    const r = await service.findAlternativeBrands('1');
    expect(r.map((b) => b.id)).toEqual(['2', '3']);
  });

  it('findGenericSubstitutes keeps only active generics that exist', async () => {
    h.generic.getById.mockResolvedValue(generic());
    h.repo.getSubstitutes.mockResolvedValue(['generic:AMPI', 'generic:OLD', 'generic:GONE']);
    h.generic.findByCode.mockImplementation(async (code: string) =>
      code === 'AMPI' ? generic({ id: 'gen-2', genericCode: 'AMPI' }) : code === 'OLD' ? generic({ id: 'gen-3', isActive: false }) : null,
    );
    const r = await service.findGenericSubstitutes('gen-1');
    expect(h.repo.getSubstitutes).toHaveBeenCalledWith('generic:AMOX');
    expect(r.map((g) => g.id)).toEqual(['gen-2']);
  });

  it('same therapeutic category / drug class lists exclude the generic itself', async () => {
    h.generic.getById.mockResolvedValue(generic());
    h.generic.list.mockResolvedValue({ items: [generic(), generic({ id: 'gen-2' })], total: 2 });
    expect((await service.findSameTherapeuticClassGenerics('gen-1')).map((g) => g.id)).toEqual(['gen-2']);
    expect(h.generic.list).toHaveBeenCalledWith(expect.objectContaining({ therapeuticCategory: 'ANTI_INFECTIVE', isActive: true }));
    expect((await service.findSameDrugClassGenerics('gen-1')).map((g) => g.id)).toEqual(['gen-2']);
    expect(h.generic.list).toHaveBeenLastCalledWith(expect.objectContaining({ drugClass: 'ANTIBIOTIC', isActive: true }));
  });

  it('a generic without a category / class has no same-class peers (and no query)', async () => {
    h.generic.getById.mockResolvedValue(generic({ therapeuticCategory: null, drugClass: null }));
    expect(await service.findSameTherapeuticClassGenerics('gen-1')).toEqual([]);
    expect(await service.findSameDrugClassGenerics('gen-1')).toEqual([]);
    expect(h.generic.list).not.toHaveBeenCalled();
  });

  describe('getMappingStats', () => {
    it('counts generics with and without brands and finds the largest group', async () => {
      h.prisma.medicineBrand.findMany.mockResolvedValue([
        { id: 'b1', genericId: 'g1' },
        { id: 'b2', genericId: 'g1' },
        { id: 'b3', genericId: 'g1' },
        { id: 'b4', genericId: 'g2' },
      ]);
      h.prisma.medicineGeneric.count.mockResolvedValue(5);
      h.prisma.medicineBrand.count.mockResolvedValue(4);
      expect(await service.getMappingStats()).toEqual({
        totalGenerics: 5,
        genericsWithBrands: 2,
        genericsWithoutBrands: 3,
        totalBrands: 4,
        avgBrandsPerGeneric: 2,
        maxBrandsForGeneric: { genericId: 'g1', count: 3 },
      });
    });

    it('an empty catalogue gives zeros and no max group', async () => {
      h.prisma.medicineBrand.findMany.mockResolvedValue([]);
      h.prisma.medicineGeneric.count.mockResolvedValue(0);
      h.prisma.medicineBrand.count.mockResolvedValue(0);
      const r = await service.getMappingStats();
      expect(r).toMatchObject({ avgBrandsPerGeneric: 0, maxBrandsForGeneric: null });
    });
  });

  it('syncAllGraphEdges links every active brand and returns the count', async () => {
    h.prisma.medicineBrand.findMany.mockResolvedValue([
      { brandCode: 'B1', generic: { genericCode: 'G1' }, company: { companyCode: 'C1' } },
      { brandCode: 'B2', generic: { genericCode: 'G1' }, company: { companyCode: 'C2' } },
    ]);
    expect(await service.syncAllGraphEdges()).toBe(2);
    expect(h.repo.linkBrandToGeneric).toHaveBeenCalledWith('B2', 'G1', 'C2');
  });
});
