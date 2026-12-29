import { describe, expect, it, vi } from 'vitest';

vi.mock('../../legacy/web/lib/animal-registry/service.js', () => ({ patchAnimal: vi.fn(), archiveAnimal: vi.fn() }));

import { AnimalRegistryError } from '../../legacy/web/lib/animal-registry/errors.js';
import { ANIMAL_DATASETS, listAnimalRecords } from './animal-records.service.js';
import { editAnimal, setAnimalStatus, type AnimalDeps } from './animal.service.js';

const ADMIN = { id: 'adm', role: 'ADMIN' } as const;
const SUPPORT = { id: 'sup', role: 'SUPPORT' } as const;
const reason = 'মালিক ফোনে জানিয়েছেন';

function setup(over: Record<string, unknown> = {}) {
  const row = { ownerId: 'o1', deletedAt: null, status: 'ACTIVE', farmId: 'f1', name: 'লালী', tagNumber: '12', breedNote: null, sex: 'FEMALE', dateOfBirth: null, dobIsApproximate: false, color: null, notes: 'গোপন নোট', stage: 'HEIFER', breed: null, ...over };
  const tx = { animal: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) }, farmLedgerEntry: { updateMany: vi.fn() }, livestockAuditLog: { create: vi.fn() } };
  const db = { animal: { findUnique: vi.fn().mockResolvedValue(row), findUniqueOrThrow: vi.fn().mockResolvedValue({ ...row, stage: null }) }, $transaction: (f: (t: typeof tx) => unknown) => f(tx) };
  const deps = { db: db as unknown as AnimalDeps['db'], audit: vi.fn(), now: () => new Date('2026-12-25T03:00:00Z'), patch: vi.fn().mockResolvedValue({}), archive: vi.fn().mockResolvedValue({}) };
  return { deps, tx };
}

describe('editing an animal', () => {
  it('sends only real changes to the registry and keeps notes out of the log', async () => {
    const { deps } = setup();
    expect(await editAnimal(ADMIN, 'a1', { name: 'লালী', tagNumber: '13', notes: 'আরেকটি গোপন নোট', reason }, deps)).toMatchObject({ ok: true, value: { changed: ['tagNumber', 'notes'], stageCleared: true } });
    expect(deps.patch).toHaveBeenCalledWith('o1', 'a1', { tagNumber: '13', notes: 'আরেকটি গোপন নোট' });
    expect(JSON.stringify(deps.audit.mock.calls)).not.toContain('গোপন');
  });
  it('refuses support, a missing reason, no change, a future birth date and unknown fields', async () => {
    const { deps } = setup();
    expect(await editAnimal(SUPPORT, 'a1', { name: 'x', reason }, deps)).toMatchObject({ code: 'FORBIDDEN' });
    expect(await editAnimal(ADMIN, 'a1', { name: 'x', reason: 'no' }, deps)).toMatchObject({ code: 'REASON_REQUIRED' });
    expect(await editAnimal(ADMIN, 'a1', { name: 'লালী', reason }, deps)).toMatchObject({ code: 'NO_CHANGE' });
    expect(await editAnimal(ADMIN, 'a1', { dateOfBirth: '2026-12-26', reason }, deps)).toMatchObject({ code: 'INVALID_INPUT' });
    expect(await editAnimal(ADMIN, 'a1', { ownerId: 'o2', reason }, deps)).toMatchObject({ code: 'INVALID_INPUT' });
    expect(deps.patch).not.toHaveBeenCalled();
  });
  it('explains a used tag in Bengali', async () => {
    const { deps } = setup();
    deps.patch.mockRejectedValue(new AnimalRegistryError('TAG_ALREADY_USED', 'This tag number is already used'));
    expect(await editAnimal(ADMIN, 'a1', { tagNumber: '9', reason }, deps)).toMatchObject({ status: 409, code: 'TAG_ALREADY_USED', message: expect.stringContaining('ট্যাগ') });
    expect(deps.audit).not.toHaveBeenCalled();
  });
});

describe('changing the status', () => {
  it('never passes a price or the admin reason to the farmer side', async () => {
    const { deps } = setup();
    expect(await setAnimalStatus(ADMIN, 'a1', { action: 'SOLD', date: '2026-12-20', reason }, deps)).toMatchObject({ ok: true, value: { status: 'SOLD' } });
    const [, , details] = deps.archive.mock.calls[0]!;
    expect(details).toMatchObject({ reason: 'SOLD', date: '2026-12-20' });
    expect(details).not.toHaveProperty('priceTk');
    expect(details.note).not.toContain(reason);
  });
  it('restoring also takes back the sale income', async () => {
    const { deps, tx } = setup({ status: 'SOLD' });
    expect(await setAnimalStatus(ADMIN, 'a1', { action: 'RESTORE', reason }, deps)).toMatchObject({ ok: true, value: { status: 'ACTIVE' } });
    expect(tx.farmLedgerEntry.updateMany).toHaveBeenCalledWith({ where: { sourceKey: 'animal-sale:a1', deletedAt: null }, data: { deletedAt: expect.any(Date), sourceKey: null } });
  });
  it('refuses the wrong direction, a future date and support', async () => {
    expect(await setAnimalStatus(ADMIN, 'a1', { action: 'RESTORE', reason }, setup().deps)).toMatchObject({ code: 'ALREADY_ACTIVE' });
    expect(await setAnimalStatus(ADMIN, 'a1', { action: 'SOLD', reason }, setup({ status: 'DECEASED' }).deps)).toMatchObject({ code: 'ANIMAL_NOT_ACTIVE' });
    expect(await setAnimalStatus(ADMIN, 'a1', { action: 'SOLD', date: '2027-01-01', reason }, setup().deps)).toMatchObject({ code: 'INVALID_INPUT' });
    expect(await setAnimalStatus(SUPPORT, 'a1', { action: 'SOLD', reason }, setup().deps)).toMatchObject({ code: 'FORBIDDEN' });
  });
});

it('keeps clinical text, farm books and the admin log from support', async () => {
  const { deps } = setup();
  for (const key of ['checkins', 'health', 'treatments', 'cases', 'prescriptions', 'expenses', 'ledger', 'adminLog'] as const) {
    expect(ANIMAL_DATASETS[key]).toMatchObject({ private: true });
    expect(await listAnimalRecords(SUPPORT, 'a1', key, {}, deps.db)).toMatchObject({ ok: false, status: 403 });
  }
  expect(await listAnimalRecords(ADMIN, 'a1', 'constructor', {}, deps.db)).toMatchObject({ ok: false, status: 404 });
});
