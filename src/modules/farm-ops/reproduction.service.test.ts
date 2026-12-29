import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => {
  const db = { animal: { findFirst: vi.fn(), updateMany: vi.fn(), update: vi.fn() },
    animalStageEvent: { create: vi.fn() }, livestockAuditLog: { findUnique: vi.fn(), findFirst: vi.fn(), findMany: vi.fn(), create: vi.fn() },
    $transaction: vi.fn() };
  return { db, access: vi.fn() };
});
vi.mock('../../shared/database/prisma.js', () => ({ getPrisma: () => mocks.db }));
vi.mock('./farm-ops.service.js', () => ({ resolveAccess: mocks.access }));
import { recordReproduction } from './reproduction.service.js';
const now = new Date('2025-06-01T12:00:00Z');
const input = { event: 'PREGNANCY_CONFIRMED', date: '2025-05-01', conceptionDate: '2025-03-01', requestId: 'r1' } as const;
beforeEach(() => {
  vi.resetAllMocks();
  mocks.access.mockResolvedValue({ role: 'OWNER' });
  mocks.db.$transaction.mockImplementation(async (fn: (tx: typeof mocks.db) => unknown) => fn(mocks.db));
  mocks.db.animal.findFirst.mockResolvedValue({ ownerId: 'owner', sex: 'FEMALE', stage: 'DAIRY_MILKING', stageSince: null, dateOfBirth: new Date('2020-01-01') });
  mocks.db.animal.updateMany.mockResolvedValue({ count: 1 });
  mocks.db.livestockAuditLog.findUnique.mockResolvedValue(null);
  mocks.db.livestockAuditLog.findFirst.mockResolvedValue(null);
  mocks.db.livestockAuditLog.findMany.mockResolvedValue([]);
});
describe('reproductive event recording', () => {
  it('records pregnancy without changing the milking stage', async () => {
    expect((await recordReproduction('owner', 'farm', 'a', input, now)).ok).toBe(true);
    expect(mocks.db.animalStageEvent.create).not.toHaveBeenCalled();
    expect(mocks.db.livestockAuditLog.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ entityType: 'FARM_ANIMAL_REPRODUCTION' }) }));
  });
  it('updates stage and history for confirmed dry-off', async () => {
    expect((await recordReproduction('owner', 'farm', 'a', { event: 'DRY_OFF', date: '2025-05-01', requestId: 'r2' }, now)).ok).toBe(true);
    expect(mocks.db.animal.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ stage: 'DRY' }) }));
    expect(mocks.db.animalStageEvent.create).toHaveBeenCalled();
  });
  it('rejects viewers and out-of-order events', async () => {
    mocks.access.mockResolvedValueOnce({ role: 'VET' });
    expect((await recordReproduction('vet', 'farm', 'a', input, now)).ok).toBe(false);
    mocks.db.livestockAuditLog.findMany.mockResolvedValue([{ payload: { event: 'CALVED', date: '2025-05-20', sequence: 1 } }]);
    expect((await recordReproduction('owner', 'farm', 'a', input, now)).ok).toBe(false);
    expect(mocks.db.livestockAuditLog.create).not.toHaveBeenCalled();
  });
});

describe('calf links', () => {
  it('links a registered calf in the same section to a confirmed birth', async () => {
    mocks.db.animal.findFirst.mockResolvedValueOnce({ ownerId: 'owner', sex: 'FEMALE', stage: 'HEIFER',
      stageSince: null, dateOfBirth: new Date('2020-01-01') })
      .mockResolvedValueOnce({ stage: 'CALF', dateOfBirth: new Date('2025-05-01'), dobIsApproximate: false });
    const result = await recordReproduction('owner', 'farm', 'dam',
      { event: 'CALVED', date: '2025-05-01', requestId: 'birth-1', calfId: 'calf' }, now);
    expect(result.ok).toBe(true);
    expect(mocks.db.livestockAuditLog.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ payload: expect.objectContaining({ calfId: 'calf' }) }),
    }));
  });
  it('rejects a calf already linked to another birth', async () => {
    mocks.db.animal.findFirst.mockResolvedValueOnce({ ownerId: 'owner', sex: 'FEMALE', stage: 'HEIFER',
      stageSince: null, dateOfBirth: null }).mockResolvedValueOnce({ stage: 'CALF', dateOfBirth: null });
    mocks.db.livestockAuditLog.findFirst.mockResolvedValue({ id: 'prior' });
    const result = await recordReproduction('owner', 'farm', 'dam',
      { event: 'CALVED', date: '2025-05-01', requestId: 'birth-2', calfId: 'calf' }, now);
    expect(result.ok).toBe(false);
    expect(mocks.db.livestockAuditLog.create).not.toHaveBeenCalled();
  });
});
