import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({
  animalFindFirst: vi.fn(), requestCreate: vi.fn(), serviceFindFirst: vi.fn(), techFindFirst: vi.fn(), serviceFindUnique: vi.fn(),
}));
vi.mock('@/lib/prisma', () => ({ prisma: {
  animal: { findFirst: mocks.animalFindFirst }, aiServiceRequest: { create: mocks.requestCreate }, aiTechnicianService: { findFirst: mocks.serviceFindFirst, findUnique: mocks.serviceFindUnique }, aiTechnicianProfile: { findFirst: mocks.techFindFirst },
} }));
vi.mock('@/lib/mobile-ai-technician/semen-inventory-service', () => ({ aggregateStockForService: vi.fn() }));
import { createAiServiceRequestForCustomer } from '../../legacy/web/lib/mobile-ai-services/ai-services-service.js';
const body = { animalId: 'animal-1', animalType: 'COW', district: 'D', upazila: 'U', addressDetail: 'Address' } as never;
beforeEach(() => { vi.resetAllMocks(); mocks.animalFindFirst.mockResolvedValue({ id: 'animal-1' }); mocks.requestCreate.mockResolvedValue({ id: 'request-1', animalId: 'animal-1', customerUserId: 'user-1', createdAt: new Date(), updatedAt: new Date(), technicianProfile: null }); });
describe('AI request animal ownership and active validation', () => {
  it('accepts owned active animal', async () => { const result = await createAiServiceRequestForCustomer('user-1', body); expect(result.ok).toBe(true); expect(mocks.animalFindFirst).toHaveBeenCalledWith({ where: { id: 'animal-1', owner: { userId: 'user-1' }, deletedAt: null, status: 'ACTIVE' }, select: { id: true } }); expect(mocks.requestCreate).toHaveBeenCalled(); });
  it('rejects wrong owner', async () => { mocks.animalFindFirst.mockResolvedValue(null); expect((await createAiServiceRequestForCustomer('intruder', body)).ok).toBe('ANIMAL_NOT_FOUND'); expect(mocks.requestCreate).not.toHaveBeenCalled(); });
  it('rejects inactive or deleted animal', async () => { mocks.animalFindFirst.mockResolvedValue(null); expect((await createAiServiceRequestForCustomer('user-1', body)).ok).toBe('ANIMAL_NOT_FOUND'); expect(mocks.animalFindFirst.mock.calls[0]?.[0].where).toEqual(expect.objectContaining({ deletedAt: null, status: 'ACTIVE' })); });
});
