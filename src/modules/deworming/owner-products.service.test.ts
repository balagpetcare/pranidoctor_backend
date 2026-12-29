import { describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  item: vi.fn(),
  group: vi.fn(),
  subject: vi.fn(),
  suggest: vi.fn(),
}));
vi.mock('../../shared/database/prisma.js', () => ({
  getPrisma: () => ({
    dewormPlanItem: { findFirst: mocks.item },
    vaccinationGroup: { findUnique: mocks.group },
    // No rotation plan for this target -> applyRotation returns the list unchanged.
    dewormTarget: { findUnique: vi.fn().mockResolvedValue(null) },
    dewormRotationPlan: { findUnique: vi.fn().mockResolvedValue(null) },
  }),
}));
vi.mock('../vaccination/history.service.js', () => ({ loadSubject: mocks.subject }));
vi.mock('./product.service.js', () => ({ suggestProducts: mocks.suggest }));

import { ownerBrandsForItem } from './owner-products.service.js';

describe('owner brand MRP', () => {
  it('returns the effective date of the same priced pack, and null for unpriced brands', async () => {
    mocks.item.mockResolvedValue({ target: { code: 'TEST' }, plan: { snapshotJson: { subject: { groupCode: 'TEST' } } } });
    mocks.subject.mockResolvedValue({ ok: false });
    mocks.group.mockResolvedValue({ speciesCode: null });
    const base = { doseSpec: [], labelImageFileIds: [] };
    mocks.suggest.mockResolvedValue([
      { ...base, id: 'priced', packs: [
        { currentPriceBdt: null, priceAsOfKey: null },
        { currentPriceBdt: 125, priceAsOfKey: '2026-12-01', packLabel: 'Test pack' },
      ] },
      { ...base, id: 'unpriced', packs: [] },
    ]);
    const result = await ownerBrandsForItem('test-customer', 'ANIMAL', 'test-animal', 'test-item', []);
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('Expected owner brands');
    expect(result.data.brands.map(({ priceBdt, priceAsOfKey, packLabel }) => ({ priceBdt, priceAsOfKey, packLabel }))).toEqual([
      { priceBdt: 125, priceAsOfKey: '2026-12-01', packLabel: 'Test pack' },
      { priceBdt: null, priceAsOfKey: null, packLabel: null },
    ]);
  });
});
