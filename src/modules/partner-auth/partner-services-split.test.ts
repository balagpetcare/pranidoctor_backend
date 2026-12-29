import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  doctorProfile: { findUnique: vi.fn() },
  aiTechnicianProfile: { findUnique: vi.fn() },
  healthWorkerProfile: { findUnique: vi.fn() },
  doctorTrack: { findMany: vi.fn() },
  providerPresence: { findUnique: vi.fn() },
  providerServiceOffering: {
    findFirst: vi.fn(),
    create: vi.fn(),
    updateMany: vi.fn(),
  },
  adminAuditEvent: { create: vi.fn() },
  $transaction: vi.fn(),
}));
vi.mock('../../shared/database/prisma.js', () => ({ getPrisma: () => db }));

import { splitGroupOffering } from './partner-services.service.js';

const doctorCtx = () => {
  db.doctorProfile.findUnique.mockResolvedValue({
    id: 'd1', providerStatus: 'ACTIVE',
    onlineFeeBdt: null, emergencyFeeBdt: null, visitFeeBdt: null,
    acceptsOnlineConsultation: true, acceptsEmergency: true,
  });
  db.aiTechnicianProfile.findUnique.mockResolvedValue(null);
  db.healthWorkerProfile.findUnique.mockResolvedValue(null);
  db.doctorTrack.findMany.mockResolvedValue([{ kind: 'PET', status: 'ACTIVE', petSpecies: ['cat'] }]);
};

const groupOffering = () => ({
  id: 'legacy-1', mode: 'ONLINE_CONSULTATION', species: ['pet'],
  priceBdt: { toString: () => '300' }, durationMinutes: null,
  bookingModes: [], isActive: true, adminHidden: false,
  catalogId: null, approval: 'APPROVED', approvalNote: null,
  includes: [], title: 'পোষা প্রাণীর সেবা', description: null,
  sortOrder: 0, createdAt: new Date(),
});

describe('splitGroupOffering', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    doctorCtx();
    db.$transaction.mockImplementation(async (fn) => fn(db));
  });

  it('returns 404 when the offering does not exist', async () => {
    db.providerServiceOffering.findFirst.mockResolvedValue(null);
    const result = await splitGroupOffering('u1', 'missing', ['cat']);
    expect(result).toMatchObject({ ok: false, code: 'NOT_FOUND' });
    expect(db.providerServiceOffering.create).not.toHaveBeenCalled();
  });

  it('refuses to split an offering without a group code', async () => {
    const row = { ...groupOffering(), species: ['cat'] };
    db.providerServiceOffering.findFirst.mockResolvedValue(row);
    const result = await splitGroupOffering('u1', row.id, ['cat']);
    expect(result).toMatchObject({ ok: false, code: 'NOT_GROUP_OFFERING' });
  });

  it('rejects species the doctor is not approved for', async () => {
    const row = groupOffering();
    db.providerServiceOffering.findFirst.mockResolvedValue(row);
    const result = await splitGroupOffering('u1', row.id, ['cow']);
    expect(result).toMatchObject({ ok: false, code: 'SPECIES_NOT_APPROVED' });
    expect(db.providerServiceOffering.create).not.toHaveBeenCalled();
  });

  it('creates one fine-grained offering per chosen species and hides the legacy row', async () => {
    const row = groupOffering();
    db.providerServiceOffering.findFirst.mockResolvedValueOnce(row).mockResolvedValue(null);
    db.providerServiceOffering.create.mockResolvedValue({ id: 'new-1' });
    const result = await splitGroupOffering('u1', row.id, ['cat']);
    expect(result).toEqual({ ok: true, data: { created: 1, skipped: 0 } });
    expect(db.providerServiceOffering.create).toHaveBeenCalledTimes(1);
    expect(db.providerServiceOffering.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          species: ['cat'], mode: 'ONLINE_CONSULTATION', isActive: true,
          adminHidden: false, priceBdt: row.priceBdt, bookingModes: [],
        }),
      }),
    );
    expect(db.providerServiceOffering.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: row.id },
        data: { isActive: false, adminHidden: true, archivedAt: expect.any(Date) },
      }),
    );
    expect(db.adminAuditEvent.create).toHaveBeenCalledTimes(1);
  });

  it('skips species that already have an active offering and does not touch the legacy row', async () => {
    const row = groupOffering();
    db.providerServiceOffering.findFirst
      .mockResolvedValueOnce(row) // fetch legacy row
      .mockResolvedValue({ id: 'existing-1' }); // dup check inside tx
    const result = await splitGroupOffering('u1', row.id, ['cat']);
    expect(result).toEqual({ ok: true, data: { created: 0, skipped: 1 } });
    expect(db.providerServiceOffering.create).not.toHaveBeenCalled();
    expect(db.providerServiceOffering.updateMany).not.toHaveBeenCalled();
    expect(db.adminAuditEvent.create).not.toHaveBeenCalled();
  });

  it('is idempotent: a second run creates nothing new', async () => {
    const row = groupOffering();
    // run 1: main fetch then dup check; run 2: same again.
    db.providerServiceOffering.findFirst
      .mockResolvedValueOnce(row)
      .mockResolvedValueOnce({ id: 'existing-1' })
      .mockResolvedValueOnce(row)
      .mockResolvedValueOnce({ id: 'existing-1' });
    const first = await splitGroupOffering('u1', row.id, ['cat']);
    const second = await splitGroupOffering('u1', row.id, ['cat']);
    expect(first).toEqual({ ok: true, data: { created: 0, skipped: 1 } });
    expect(second).toEqual({ ok: true, data: { created: 0, skipped: 1 } });
    expect(db.providerServiceOffering.create).not.toHaveBeenCalled();
  });
});
