import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  findMany: vi.fn(),
  findUnique: vi.fn(),
  updateMany: vi.fn(),
  providersOfUser: vi.fn(),
  partnerReadiness: vi.fn(),
  getPolicy: vi.fn(),
}));

vi.mock('../../shared/database/prisma.js', () => ({
  getPrisma: () => ({ providerPresence: { findMany: mocks.findMany, findUnique: mocks.findUnique, updateMany: mocks.updateMany } }),
}));
vi.mock('./provider.service.js', () => ({ providersOfUser: mocks.providersOfUser }));
vi.mock('../partner-auth/partner-readiness.service.js', () => ({ partnerReadiness: mocks.partnerReadiness }));
vi.mock('./settings.service.js', () => ({ getPolicy: mocks.getPolicy }));

import { heartbeat, setToggle } from './presence.service.js';

describe('administrator online permission', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.providersOfUser.mockResolvedValue([{ kind: 'DOCTOR', providerId: 'doctor-1', active: true }]);
  });

  it('preserves an explicit admin override during heartbeat for a pending profile', async () => {
    const now = new Date();
    const row = { id: 'presence-1', kind: 'DOCTOR', providerId: 'doctor-1', adminOnlineAllowed: true,
      adminOnlineOverride: true, isOnline: true, lastSeenAt: now, offlineUntil: null };
    mocks.providersOfUser.mockResolvedValue([{ kind: 'DOCTOR', providerId: 'doctor-1', active: false, status: 'PENDING_VERIFICATION' }]);
    mocks.findUnique.mockResolvedValue(row);
    mocks.findMany.mockResolvedValue([row]);
    mocks.partnerReadiness.mockResolvedValue([{ role: 'DOCTOR', ready: false }]);
    mocks.getPolicy.mockResolvedValue({ heartbeatStaleSec: 60, offlineOptionsMin: [0] });
    expect(await heartbeat('user-1', now)).toMatchObject({ ok: true, data: { toggleOn: true, active: true } });
    expect(mocks.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ adminOnlineAllowed: true, adminOnlineOverride: true }),
      data: expect.not.objectContaining({ isOnline: false }),
    }));
  });

  it('denies going online without an administrator grant', async () => {
    mocks.findMany.mockResolvedValue([]);
    expect(await setToggle('user-1', true)).toMatchObject({ ok: false, code: 'ADMIN_PERMISSION' });
    expect(mocks.updateMany).not.toHaveBeenCalled();
  });

  it('still requires readiness after a grant', async () => {
    mocks.findMany.mockResolvedValue([{ kind: 'DOCTOR', providerId: 'doctor-1' }]);
    mocks.partnerReadiness.mockResolvedValue([{ role: 'DOCTOR', ready: false, missing: ['AREA'] }]);
    expect(await setToggle('user-1', true)).toMatchObject({ ok: false, code: 'NOT_READY' });
    expect(mocks.updateMany).not.toHaveBeenCalled();
  });

  it('guards the online write against a concurrent revocation', async () => {
    mocks.findMany.mockResolvedValue([{ kind: 'DOCTOR', providerId: 'doctor-1' }]);
    mocks.partnerReadiness.mockResolvedValue([{ role: 'DOCTOR', ready: true }]);
    mocks.getPolicy.mockResolvedValue({ offlineOptionsMin: [0] });
    mocks.updateMany.mockResolvedValue({ count: 0 });
    expect(await setToggle('user-1', true)).toMatchObject({ ok: false, code: 'ADMIN_PERMISSION' });
    expect(mocks.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ adminOnlineAllowed: true }),
    }));
  });
});
