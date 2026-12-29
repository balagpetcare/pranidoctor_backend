import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  animal: { findFirst: vi.fn() },
  animalDailyCheckin: { findUnique: vi.fn(), upsert: vi.fn() },
  livestockAuditLog: { findFirst: vi.fn(), create: vi.fn() },
  $transaction: vi.fn(),
}));
vi.mock('../../shared/database/prisma.js', () => ({ getPrisma: () => db }));
import { saveCheckin } from './checkin.service.js';

const now = new Date('2026-12-20T06:00:00Z');
const previous = { id: 'check', dayKey: '2026-12-20', status: 'WELL', signs: [], note: null };
beforeEach(() => {
  vi.resetAllMocks();
  db.animal.findFirst.mockResolvedValue({ id: 'animal' });
  db.animalDailyCheckin.findUnique.mockResolvedValue(null);
  db.animalDailyCheckin.upsert.mockResolvedValue({ ...previous, status: 'SICK' });
  db.livestockAuditLog.findFirst.mockResolvedValue(null);
  db.$transaction.mockImplementation(async (fn: (tx: typeof db) => unknown) => fn(db));
});

describe('check-in revision audit', () => {
  it('records every submission even when concurrent first writes both observed no prior row', async () => {
    await saveCheckin('owner', 'animal', { status: 'WELL' }, now);
    await saveCheckin('owner', 'animal', { status: 'SICK' }, now);
    expect(db.livestockAuditLog.create).toHaveBeenCalledTimes(2);
    expect(db.livestockAuditLog.create).toHaveBeenLastCalledWith(expect.objectContaining({
      data: expect.objectContaining({ payload: expect.objectContaining({ status: 'SICK' }) }),
    }));
  });

  it('preserves a legacy projection before recording its first revision', async () => {
    db.animalDailyCheckin.findUnique.mockResolvedValue(previous);
    await saveCheckin('owner', 'animal', { status: 'SICK' }, now);
    expect(db.livestockAuditLog.create).toHaveBeenCalledTimes(2);
    expect(db.livestockAuditLog.create).toHaveBeenNthCalledWith(1, expect.objectContaining({
      data: expect.objectContaining({ payload: expect.objectContaining({ status: 'WELL' }) }),
    }));
  });

  it('appends only the new revision when the day already has an audit', async () => {
    db.animalDailyCheckin.findUnique.mockResolvedValue(previous);
    db.livestockAuditLog.findFirst.mockResolvedValue({ id: 'audit' });
    await saveCheckin('owner', 'animal', { status: 'SICK' }, now);
    expect(db.livestockAuditLog.create).toHaveBeenCalledTimes(1);
  });
});
