import { beforeEach, describe, expect, it, vi } from 'vitest';
const db = vi.hoisted(() => ({ setting: { findUnique: vi.fn() }, animal: { findMany: vi.fn() }, milkRecord: { findMany: vi.fn() },
  weightRecord: { findMany: vi.fn() }, animalMeasurement: { findMany: vi.fn() },
  animalStageEvent: { findMany: vi.fn() }, livestockAuditLog: { findMany: vi.fn() } }));
vi.mock('../../shared/database/prisma.js', () => ({ getPrisma: () => db }));
import { eligibleFormulaAnimals } from './formula-eligibility.js';
const saved = { savedAt: '2025-01-01T12:00:00Z', detail: [{ animalId: 'a', stage: 'DAIRY_MILKING' }],
  formula: { animals: [{ animalId: 'a' }] } };
beforeEach(() => {
  vi.resetAllMocks();
  db.setting.findUnique.mockResolvedValue({ valueJson: { codes: ['FEED'] } });
  db.animal.findMany.mockResolvedValue([{ id: 'a', stage: 'DAIRY_MILKING', stageSince: null }]);
  for (const m of [db.milkRecord, db.weightRecord, db.animalMeasurement, db.animalStageEvent, db.livestockAuditLog]) m.findMany.mockResolvedValue([]);
});
describe('formula eligibility', () => {
  it('uses only current animals in the requested farm', async () => {
    expect(await eligibleFormulaAnimals('owner', 'farm', ['DAIRY_MILKING'], saved)).toEqual(new Set(['a']));
    expect(db.animal.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ ownerId: 'owner', farmId: 'farm', status: 'ACTIVE' }) }));
  });
  it('requires the entire shared mix to be reviewed after input changes', async () => {
    db.milkRecord.findMany.mockResolvedValue([{ animalId: 'a' }]);
    expect((await eligibleFormulaAnimals('owner', 'farm', ['DAIRY_MILKING'], saved)).size).toBe(0);
  });
  it('rejects moved or restaged animals and incomplete snapshots', async () => {
    db.animal.findMany.mockResolvedValue([]);
    expect((await eligibleFormulaAnimals('owner', 'farm', ['DAIRY_MILKING'], saved)).size).toBe(0);
    expect((await eligibleFormulaAnimals('owner', 'farm', ['DAIRY_MILKING'], { ...saved, savedAt: null })).size).toBe(0);
  });
});
