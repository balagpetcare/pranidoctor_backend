import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  admin: vi.fn(), partner: vi.fn(), transaction: vi.fn(), profile: vi.fn(),
  tx: {
    $queryRaw: vi.fn(),
    user: { findUnique: vi.fn(), findMany: vi.fn() },
    adminAuditEvent: { create: vi.fn() },
    notification: { create: vi.fn(), createMany: vi.fn() },
    doctorProfile: { findUnique: vi.fn() },
    doctorProfileArea: { findFirst: vi.fn() },
    doctorServiceBase: { findFirst: vi.fn(), create: vi.fn(), updateMany: vi.fn(), update: vi.fn() },
  },
}));
vi.mock('../../../shared/database/prisma.js', () => ({
  getPrisma: () => ({ $transaction: mocks.transaction, doctorProfile: { findUnique: mocks.profile } }),
}));
vi.mock('../../partner-auth/partner-guard.js', () => ({ requirePartnerUser: mocks.partner }));
vi.mock('../../../legacy/web/lib/admin-auth/api-guard.js', () => ({ requireAdminApiActor: mocks.admin }));
import { handleServiceBaseDecision, handleServiceBasePropose } from './doctor-service-base.adapter.js';

const ctx = { params: Promise.resolve({ role: 'DOCTOR', id: 'd1', baseId: 'b1' }) };
const request = (body: unknown) => new Request('http://localhost/api/admin/test', {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
});
describe('private service base review', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.admin.mockResolvedValue({ ok: true, actor: { id: 'admin1', role: 'ADMIN' } });
    mocks.tx.user.findUnique.mockResolvedValue({ role: 'ADMIN' });
    mocks.transaction.mockImplementation(async (fn: (tx: typeof mocks.tx) => unknown) => fn(mocks.tx));
    mocks.tx.doctorServiceBase.findFirst.mockResolvedValue({ id: 'b1', areaId: 'district1', status: 'PENDING_VERIFICATION' });
    mocks.tx.doctorProfile.findUnique.mockResolvedValue({ providerStatus: 'ACTIVE' });
  });
  it('approves a pending base and retires the previous one in one transaction', async () => {
    expect((await handleServiceBaseDecision(request({ action: 'approve' }), ctx)).status).toBe(200);
    expect(mocks.tx.doctorServiceBase.findFirst).toHaveBeenCalledWith({ where: { id: 'b1', doctorProfileId: 'd1' } });
    expect(mocks.tx.doctorServiceBase.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { doctorProfileId: 'd1', areaId: 'district1', status: 'ACTIVE' },
      data: expect.objectContaining({ status: 'SUSPENDED', reviewedById: 'admin1' }),
    }));
    expect(mocks.tx.doctorServiceBase.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'b1' }, data: expect.objectContaining({ status: 'ACTIVE', reviewedById: 'admin1' }),
    }));
  });
  it('rejects non-admins and missing reasons before touching the database', async () => {
    mocks.admin.mockResolvedValueOnce({ ok: true, actor: { id: 'u1', role: 'CUSTOMER' } });
    expect((await handleServiceBaseDecision(request({ action: 'approve' }), ctx)).status).toBe(403);
    expect((await handleServiceBaseDecision(request({ action: 'reject' }), ctx)).status).toBe(422);
    expect(mocks.transaction).not.toHaveBeenCalled();
  });
  it('preserves the existing base when a proposal is rejected', async () => {
    expect((await handleServiceBaseDecision(request({ action: 'reject', note: 'Incorrect location' }), ctx)).status).toBe(200);
    expect(mocks.tx.doctorServiceBase.updateMany).not.toHaveBeenCalled();
    expect(mocks.tx.doctorServiceBase.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ status: 'REJECTED' }),
    }));
  });
  it('does not approve a base for an inactive doctor', async () => {
    mocks.tx.doctorProfile.findUnique.mockResolvedValue({ providerStatus: 'SUSPENDED' });
    expect((await handleServiceBaseDecision(request({ action: 'approve' }), ctx)).status).toBe(409);
    expect(mocks.tx.doctorServiceBase.update).not.toHaveBeenCalled();
  });
});

describe('district service base proposals', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.partner.mockResolvedValue({ ok: true, userId: 'u1' });
    mocks.tx.user.findMany.mockResolvedValue([]);
    mocks.profile.mockResolvedValue({ id: 'd1' });
    mocks.transaction.mockImplementation(async (fn: (tx: typeof mocks.tx) => unknown) => fn(mocks.tx));
  });
  it('requires a selected district and a radius at most 50 km', async () => {
    expect((await handleServiceBasePropose(request({ latitude: 23.8, longitude: 90.4, radiusKm: 5, consent: true }))).status).toBe(422);
    expect((await handleServiceBasePropose(request({ areaId: 'a1', latitude: 23.8, longitude: 90.4, radiusKm: 51, consent: true }))).status).toBe(422);
    mocks.tx.doctorProfileArea.findFirst.mockResolvedValue(null);
    expect((await handleServiceBasePropose(request({ areaId: 'a1', latitude: 23.8, longitude: 90.4, radiusKm: 5, consent: true }))).status).toBe(422);
    expect(mocks.tx.doctorServiceBase.create).not.toHaveBeenCalled();
  });
  it('uses an owned approved base for radius changes without exposing coordinates', async () => {
    mocks.tx.doctorProfileArea.findFirst.mockResolvedValue({ id: 'link' });
    mocks.tx.doctorServiceBase.findFirst.mockResolvedValueOnce({ latitude: 23.8, longitude: 90.4 }).mockResolvedValueOnce(null);
    mocks.tx.doctorServiceBase.create.mockResolvedValue({ id: 'b2', areaId: 'a1', radiusKm: 50, status: 'PENDING_VERIFICATION' });
    const response = await handleServiceBasePropose(request({ areaId: 'a1', baseId: 'b1', radiusKm: 50, consent: true }));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.data.item).not.toHaveProperty('latitude');
    expect(mocks.tx.doctorServiceBase.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'b1', doctorProfileId: 'd1', areaId: 'a1', status: 'ACTIVE' },
    }));
  });
});
