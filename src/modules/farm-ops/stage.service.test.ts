import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const db = {
    animal: { findMany: vi.fn(), findFirst: vi.fn(), updateMany: vi.fn(), update: vi.fn() },
    animalStageEvent: { create: vi.fn(), findFirst: vi.fn() },
    fatteningBatchAnimal: { findMany: vi.fn() },
    milkRecord: { groupBy: vi.fn() },
    farm: { findUnique: vi.fn() },
    $transaction: vi.fn(),
  };
  return { db, access: vi.fn(), getPrisma: vi.fn() };
});
vi.mock('../../shared/database/prisma.js', () => ({ getPrisma: mocks.getPrisma }));
vi.mock('./farm-ops.service.js', () => ({ resolveAccess: mocks.access }));
import { applyStageEvent, listFarmAnimals, reconcileFarmAges } from './stage.service.js';

beforeEach(() => {
  vi.resetAllMocks();
  mocks.getPrisma.mockReturnValue(mocks.db);
  mocks.access.mockResolvedValue({ role: 'OWNER' });
  mocks.db.$transaction.mockImplementation(async (fn: (tx: typeof mocks.db) => Promise<void>) => fn(mocks.db));
  mocks.db.fatteningBatchAnimal.findMany.mockResolvedValue([]);
  mocks.db.milkRecord.groupBy.mockResolvedValue([]);
  mocks.db.farm.findUnique.mockResolvedValue({ subType: null });
});

describe('farm stage lifecycle', () => {
  it('reconciles age transitions without a farm screen request', async () => {
    mocks.db.animal.findMany.mockResolvedValue([
      { id: 'a', farmId: 'farm', ownerId: 'owner', sex: 'MALE', stage: 'CALF', dateOfBirth: new Date('2024-01-01') },
    ]);
    mocks.db.animal.updateMany.mockResolvedValue({ count: 1 });
    expect(await reconcileFarmAges(new Date('2025-01-01T12:00:00Z'))).toBe(1);
    expect(mocks.db.animalStageEvent.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ stage: 'GROWING', source: 'AUTO_AGE' }),
    }));
  });
  it('persists age changes and their history together', async () => {
    mocks.db.animal.findMany.mockResolvedValue([
      { id: 'a', farmId: 'farm', ownerId: 'owner', sex: 'FEMALE', stage: 'CALF', dateOfBirth: new Date('2024-01-01'), photos: [] },
      { id: 'b', farmId: 'farm', ownerId: 'owner', sex: 'MALE', stage: 'CALF', dateOfBirth: new Date('2024-01-01'), photos: [] },
    ]);
    mocks.db.animal.updateMany.mockResolvedValue({ count: 1 });
    const result = await listFarmAnimals('owner', 'farm', new Date('2025-01-01T12:00:00Z'));
    expect(result.ok && result.data.animals.map((a) => a.stage)).toEqual(['HEIFER', 'GROWING']);
    expect(mocks.db.animalStageEvent.create).toHaveBeenCalledTimes(2);
    expect(mocks.db.$transaction).toHaveBeenCalledTimes(1);
  });

  it('does not write duplicate history if another request already changed the stage', async () => {
    mocks.db.animal.findMany.mockResolvedValue([
      { id: 'a', farmId: 'farm', ownerId: 'owner', sex: 'FEMALE', stage: 'CALF', dateOfBirth: new Date('2024-01-01'), photos: [] },
    ]);
    mocks.db.animal.updateMany.mockResolvedValue({ count: 0 });
    await listFarmAnimals('owner', 'farm', new Date('2025-01-01T12:00:00Z'));
    expect(mocks.db.animalStageEvent.create).not.toHaveBeenCalled();
  });

  it('rejects a lifecycle event for a viewer before reading the animal', async () => {
    mocks.access.mockResolvedValue({ role: 'VET' });
    const result = await applyStageEvent('viewer', 'farm', 'a', { event: 'CALVED' });
    expect(result.ok).toBe(false);
    expect(mocks.db.animal.findFirst).not.toHaveBeenCalled();
  });

  it('rejects incompatible events', async () => {
    mocks.db.animal.findFirst.mockResolvedValue({ stage: 'FATTENING' });
    const result = await applyStageEvent('owner', 'farm', 'a', { event: 'CALVED' });
    expect(result.ok).toBe(false);
    expect(mocks.db.animalStageEvent.create).not.toHaveBeenCalled();
  });

  it('records a confirmed calving and updates the current stage', async () => {
    mocks.db.animal.findFirst.mockResolvedValue({ id: 'a', stage: 'CLOSE_UP', sex: 'FEMALE', dateOfBirth: new Date('2020-01-01') });
    mocks.db.animal.updateMany.mockResolvedValue({ count: 1 });
    mocks.db.animalStageEvent.findFirst.mockResolvedValue({ stage: 'DAIRY_MILKING', setOn: new Date('2025-01-01') });
    const result = await applyStageEvent('owner', 'farm', 'a', { event: 'CALVED', date: '2025-01-01' }, new Date('2025-01-02'));
    expect(result.ok).toBe(true);
    expect(mocks.db.animalStageEvent.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ animalId: 'a', stage: 'DAIRY_MILKING', fromStage: 'CLOSE_UP' }),
    }));
    expect(mocks.db.animal.update).toHaveBeenCalled();
  });

  it('rejects a concurrent stage change without creating history', async () => {
    mocks.db.animal.findFirst.mockResolvedValue({ id: 'a', stage: 'CLOSE_UP', sex: 'FEMALE', dateOfBirth: new Date('2020-01-01') });
    mocks.db.animal.updateMany.mockResolvedValue({ count: 0 });
    const result = await applyStageEvent('owner', 'farm', 'a', { event: 'CALVED' }, new Date('2025-01-02'));
    expect(result.ok).toBe(false);
    expect(mocks.db.animalStageEvent.create).not.toHaveBeenCalled();
  });
});
