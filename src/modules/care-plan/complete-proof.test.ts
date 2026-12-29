import { describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ item: vi.fn() }));
vi.mock('../../shared/database/prisma.js', () => ({
  getPrisma: () => ({ dewormPlanItem: { findFirst: mocks.item } }),
}));

import { completeCareTask } from './complete.service.js';

describe('deworm care completion proof', () => {
  it('requires proof for a planned task before recording a dose', async () => {
    mocks.item.mockResolvedValue({ id: 'item-test-1', status: 'PLANNED' });
    const result = await completeCareTask('customer-test-1', 'user-test-1', 'animal-test-1', 'DEWORM:item-test-1', null);
    expect(result).toMatchObject({ ok: false, httpStatus: 422, code: 'PROOF_REQUIRED' });
    expect(mocks.item).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'item-test-1', plan: { customerId: 'customer-test-1', subjectKind: 'ANIMAL', subjectId: 'animal-test-1' } },
    }));
  });
});
