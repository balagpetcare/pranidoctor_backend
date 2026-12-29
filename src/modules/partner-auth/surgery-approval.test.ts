import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  providerServiceOffering: { findUnique: vi.fn(), updateMany: vi.fn() },
  serviceCatalogItem: { findUnique: vi.fn() },
  aiTechnicianProfile: { findUnique: vi.fn() },
  notification: { create: vi.fn() },
}));
vi.mock('../../shared/database/prisma.js', () => ({ getPrisma: () => db }));
Object.assign(db, { $transaction: (callback: (tx: typeof db) => unknown) => callback(db) });
import { adminDecideOffering } from './service-catalog.admin.service.js';

describe('surgery offering approval', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    db.providerServiceOffering.findUnique.mockResolvedValue({ id: 'o', catalogId: 'c', mode: 'HOME_VISIT', approval: 'PENDING', kind: 'AI_TECHNICIAN', providerId: 'provider' });
    db.aiTechnicianProfile.findUnique.mockResolvedValue({ userId: 'partner' });
    db.serviceCatalogItem.findUnique.mockResolvedValue({ category: 'SURGERY' });
    db.providerServiceOffering.updateMany.mockResolvedValue({ count: 1 });
  });

  it('approves a scheduled home surgery offering', async () => {
    expect(await adminDecideOffering('o', 'approve', undefined)).toEqual({ ok: true });
    expect(db.providerServiceOffering.updateMany).toHaveBeenCalledWith({
      where: { id: 'o', approval: 'PENDING' }, data: { approval: 'APPROVED', approvalNote: null },
    });
  });

  it('approves surgery at the clinic', async () => {
    db.providerServiceOffering.findUnique.mockResolvedValue({ id: 'o', catalogId: 'c', mode: 'CLINIC_VISIT', approval: 'PENDING', kind: 'AI_TECHNICIAN', providerId: 'provider' });
    expect(await adminDecideOffering('o', 'approve', undefined)).toEqual({ ok: true });
  });

  it.each(['ONLINE_CONSULTATION', 'EMERGENCY_HOME', 'FIELD_SERVICE'])(
    'rejects approval for %s', async (mode) => {
      db.providerServiceOffering.findUnique.mockResolvedValue({ id: 'o', catalogId: 'c', mode });
      expect(await adminDecideOffering('o', 'approve', undefined)).toMatchObject({ ok: false, code: 'MODE_NOT_ALLOWED' });
      expect(db.providerServiceOffering.updateMany).not.toHaveBeenCalled();
    },
  );

  it('allows rejection with a reason', async () => {
    expect(await adminDecideOffering('o', 'reject', 'Review required')).toEqual({ ok: true });
    expect(db.providerServiceOffering.updateMany).toHaveBeenCalledWith({
      where: { id: 'o', approval: 'PENDING' }, data: { approval: 'REJECTED', approvalNote: 'Review required' },
    });
  });
});
