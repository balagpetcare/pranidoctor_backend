import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  ref: vi.fn(), readiness: vi.fn(), policy: vi.fn(), find: vi.fn(), upsert: vi.fn(), audit: vi.fn(),
  log: vi.fn(),
}));
vi.mock('./provider.service.js', () => ({ providerRefOf: mocks.ref }));
vi.mock('../partner-auth/partner-readiness.service.js', () => ({ partnerReadiness: mocks.readiness }));
vi.mock('./settings.service.js', () => ({ getPolicy: mocks.policy }));
vi.mock('../../shared/database/prisma.js', () => ({
  getPrisma: () => ({
    providerPresence: { findUnique: mocks.find },
    $transaction: (fn: (tx: unknown) => unknown) => fn({
      providerPresence: { findUnique: mocks.find, upsert: mocks.upsert },
      providerPresenceLog: { create: mocks.log },
      adminAuditEvent: { create: mocks.audit },
    }),
  }),
}));

import { updateAdminPresence } from './admin-presence.service.js';

describe('admin presence control', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.ref.mockResolvedValue({ userId: 'user-1', active: true });
    mocks.policy.mockResolvedValue({ heartbeatStaleSec: 60 });
    mocks.readiness.mockResolvedValue([{ role: 'DOCTOR', ready: false, missing: ['AREA'] }]);
    mocks.find.mockResolvedValue(null);
  });
  const actor = { id: 'admin-1', role: 'ADMIN' };

  it('allows a grant before the profile is ready', async () => {
    mocks.upsert.mockResolvedValue({ adminOnlineAllowed: true, isOnline: false });
    const result = await updateAdminPresence('DOCTOR', 'doctor-1', { adminOnlineAllowed: true }, actor);
    expect(result.ok).toBe(true);
    expect(mocks.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({ adminOnlineAllowed: true, isOnline: false }),
    }));
    expect(mocks.audit).toHaveBeenCalledOnce();
  });

  it('allows an audited online override while required information is missing', async () => {
    mocks.ref.mockResolvedValue({ userId: 'user-1', active: false, status: 'PENDING_VERIFICATION' });
    mocks.upsert.mockResolvedValue({ adminOnlineAllowed: true, adminOnlineOverride: true, isOnline: true });
    const result = await updateAdminPresence('DOCTOR', 'doctor-1', { online: true }, actor);
    expect(result.ok).toBe(true);
    expect(mocks.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({ adminOnlineAllowed: true, adminOnlineOverride: true, isOnline: true }),
    }));
    expect(mocks.audit).toHaveBeenCalledOnce();
  });

  it('blocks suspended providers', async () => {
    mocks.ref.mockResolvedValue({ userId: 'user-1', active: false, status: 'SUSPENDED' });
    const result = await updateAdminPresence('DOCTOR', 'doctor-1', { online: true }, actor);
    expect(result).toMatchObject({ ok: false, code: 'PROVIDER_BLOCKED' });
    expect(mocks.upsert).not.toHaveBeenCalled();
  });

  it('sets a ready and permitted provider online', async () => {
    mocks.readiness.mockResolvedValue([{ role: 'DOCTOR', ready: true, missing: [] }]);
    mocks.find.mockResolvedValue({ adminOnlineAllowed: true, isOnline: true, lastSeenAt: new Date(), offlineUntil: null });
    mocks.upsert.mockResolvedValue({ adminOnlineAllowed: true, isOnline: true });
    const result = await updateAdminPresence('DOCTOR', 'doctor-1', { online: true }, actor);
    expect(result).toMatchObject({ ok: true, data: { online: true, active: true } });
    expect(mocks.upsert).toHaveBeenCalledWith(expect.objectContaining({
      update: expect.objectContaining({ isOnline: true, adminOnlineOverride: true, offlineUntil: null }),
    }));
  });

  it('revokes permission and clears any timed return online', async () => {
    mocks.find.mockResolvedValue({ adminOnlineAllowed: true, isOnline: true, lastSeenAt: new Date(), offlineUntil: null });
    mocks.upsert.mockResolvedValue({ adminOnlineAllowed: false, isOnline: false });
    await updateAdminPresence('DOCTOR', 'doctor-1', { adminOnlineAllowed: false }, actor);
    expect(mocks.upsert).toHaveBeenCalledWith(expect.objectContaining({
      update: expect.objectContaining({ adminOnlineAllowed: false, isOnline: false, offlineUntil: null }),
    }));
  });

  it('closes and logs an open online segment when a revoke forces the provider offline', async () => {
    const openedAt = new Date('2026-12-28T10:00:00Z');
    const now = new Date('2026-12-28T11:30:00Z');
    vi.useFakeTimers();
    vi.setSystemTime(now);
    mocks.find.mockResolvedValue({
      adminOnlineAllowed: true, instantPermission: true, isOnline: true,
      lastSeenAt: new Date('2026-12-28T11:00:00Z'), offlineUntil: null,
      presenceSegmentOpenedAt: openedAt, presenceSegmentClosedAt: null,
    });
    mocks.upsert.mockResolvedValue({ adminOnlineAllowed: false, isOnline: false });
    await updateAdminPresence('DOCTOR', 'doctor-1', { adminOnlineAllowed: false }, actor);
    // the forced offline closes the segment and writes one log row
    expect(mocks.log).toHaveBeenCalledWith({ data: {
      kind: 'DOCTOR', providerId: 'doctor-1', onlineAt: openedAt, offlineAt: now,
    } });
    expect(mocks.upsert).toHaveBeenCalledWith(expect.objectContaining({
      update: expect.objectContaining({ presenceSegmentClosedAt: now }),
    }));
    vi.useRealTimers();
  });

  it('grants and audits the INSTANT permission with a dedicated action', async () => {
    mocks.find.mockResolvedValue(null);
    mocks.upsert.mockResolvedValue({ adminOnlineAllowed: false, instantPermission: true, isOnline: false });
    const result = await updateAdminPresence('DOCTOR', 'doctor-1', { instantPermission: true }, actor);
    expect(result.ok).toBe(true);
    // INSTANT is an independent permission: granting it must not itself grant online presence.
    expect(mocks.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({ instantPermission: true, adminOnlineAllowed: false }),
    }));
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        action: 'PROVIDER_INSTANT_PERMISSION_UPDATE',
        beforeJson: expect.objectContaining({ instantPermission: false }),
        afterJson: expect.objectContaining({ instantPermission: true }),
      }),
    }));
  });

  it('defaults the INSTANT permission to not granted on create', async () => {
    mocks.find.mockResolvedValue(null);
    mocks.upsert.mockResolvedValue({ adminOnlineAllowed: false, instantPermission: false, isOnline: false });
    await updateAdminPresence('DOCTOR', 'doctor-1', { adminOnlineAllowed: true }, actor);
    expect(mocks.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({ adminOnlineAllowed: true, instantPermission: false }),
    }));
  });

  it('revokes the INSTANT permission and audits it', async () => {
    mocks.find.mockResolvedValue({ adminOnlineAllowed: true, instantPermission: true, isOnline: false, lastSeenAt: new Date(), offlineUntil: null });
    mocks.upsert.mockResolvedValue({ adminOnlineAllowed: true, instantPermission: false, isOnline: false });
    const result = await updateAdminPresence('DOCTOR', 'doctor-1', { instantPermission: false }, actor);
    expect(result.ok).toBe(true);
    expect(mocks.upsert).toHaveBeenCalledWith(expect.objectContaining({
      update: expect.objectContaining({ instantPermission: false }),
    }));
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        action: 'PROVIDER_INSTANT_PERMISSION_UPDATE',
        beforeJson: expect.objectContaining({ instantPermission: true }),
        afterJson: expect.objectContaining({ instantPermission: false }),
      }),
    }));
  });
});
