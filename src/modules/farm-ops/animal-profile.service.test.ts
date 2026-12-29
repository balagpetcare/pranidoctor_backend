import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  access: vi.fn(), identifiers: vi.fn(), weight: vi.fn(), care: vi.fn(), history: vi.fn(), reproduction: vi.fn(),
  db: {
    animal: { findFirst: vi.fn() }, animalStageEvent: { findMany: vi.fn() },
    livestockAuditLog: { findMany: vi.fn() }, milkRecord: { findMany: vi.fn() },
    farmTreatment: { findMany: vi.fn() }, healthEvent: { findMany: vi.fn() },
    feedRationPlan: { findFirst: vi.fn() }, farmLedgerEntry: { findMany: vi.fn() }, farmDailyLog: { findMany: vi.fn() },
  },
}));
vi.mock('../../shared/database/prisma.js', () => ({ getPrisma: () => mocks.db }));
vi.mock('./farm-ops.service.js', () => ({ resolveAccess: mocks.access }));
vi.mock('./animal-identifiers.service.js', () => ({ listIdentifiers: mocks.identifiers }));
vi.mock('../animal-weight/index.js', () => ({ createPrismaWeightStore: () => ({}), getWeightView: mocks.weight }));
vi.mock('../care-plan/care-plan.service.js', () => ({ getAnimalCarePlan: mocks.care }));
vi.mock('../care-plan/history.service.js', () => ({ getAnimalHistory: mocks.history }));
vi.mock('./reproduction.service.js', () => ({ loadReproductiveStates: mocks.reproduction }));
import { animalProfile } from './animal-profile.service.js';

beforeEach(() => {
  vi.resetAllMocks();
  mocks.access.mockResolvedValue({ role: 'WORKER' });
  mocks.db.animal.findFirst.mockResolvedValue({
    id: 'a', ownerId: 'owner', farmId: 'farm', sex: 'UNKNOWN', dateOfBirth: null, photos: [],
  });
  mocks.identifiers.mockResolvedValue([]);
  mocks.weight.mockResolvedValue({ ok: true, data: { current: { status: 'MISSING' }, gain: null, history: [] } });
  mocks.care.mockResolvedValue({ ok: true, data: { todayKey: '2026-12-20', setup: [], buckets: [], heldForUnwell: 0, heldForNoReport: 0 } });
  mocks.history.mockResolvedValue({ ok: true, data: { events: [{ kind: 'RATION', facts: [{ label: 'cost', value: '20' }] }] } });
  mocks.reproduction.mockResolvedValue(new Map());
  for (const fn of [mocks.db.animalStageEvent.findMany, mocks.db.livestockAuditLog.findMany,
    mocks.db.milkRecord.findMany, mocks.db.farmTreatment.findMany, mocks.db.healthEvent.findMany,
    mocks.db.farmLedgerEntry.findMany, mocks.db.farmDailyLog.findMany]) fn.mockResolvedValue([]);
  mocks.db.feedRationPlan.findFirst.mockResolvedValue({ id: 'r', kind: 'ORDINARY', selectedTier: 'BALANCED', costBdtPerDay: 25 });
});

describe('animal profile access', () => {
  it('rejects an unshared section before reading the animal', async () => {
    mocks.access.mockResolvedValue(null);
    expect((await animalProfile('stranger', 'a', 'farm')).ok).toBe(false);
    expect(mocks.db.animal.findFirst).not.toHaveBeenCalled();
  });
  it('scopes a shared animal to the authorized section and redacts costs', async () => {
    const result = await animalProfile('worker', 'a', 'farm');
    expect(mocks.db.animal.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'a', deletedAt: null, farmId: 'farm' },
    }));
    expect(mocks.db.farmLedgerEntry.findMany).not.toHaveBeenCalled();
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.ration?.costPerDayTk).toBeNull();
    expect(result.data.history[0]?.facts).toEqual([]);
    expect(result.data.animal).not.toHaveProperty('ownerId');
  });
  it('requires ownership for the unshared profile and exposes costs to the owner', async () => {
    const result = await animalProfile('owner', 'a');
    expect(mocks.db.animal.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'a', deletedAt: null, ownerId: 'owner' },
    }));
    expect(result.ok && result.data.ration?.costPerDayTk).toBe(25);
  });
});
