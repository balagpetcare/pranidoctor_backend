import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  findMany: vi.fn(),
  findUnique: vi.fn(),
  updateMany: vi.fn(),
  upsert: vi.fn(),
  logCreate: vi.fn(),
  providersOfUser: vi.fn(),
  partnerReadiness: vi.fn(),
  getPolicy: vi.fn(),
}));

vi.mock('../../shared/database/prisma.js', () => ({
  getPrisma: () => ({
    providerPresence: {
      findMany: mocks.findMany,
      findUnique: mocks.findUnique,
      updateMany: mocks.updateMany,
      upsert: mocks.upsert,
    },
    providerPresenceLog: { create: mocks.logCreate },
  }),
}));
vi.mock('./provider.service.js', () => ({ providersOfUser: mocks.providersOfUser }));
vi.mock('../partner-auth/partner-readiness.service.js', () => ({ partnerReadiness: mocks.partnerReadiness }));
vi.mock('./settings.service.js', () => ({ getPolicy: mocks.getPolicy }));

import { heartbeat, setToggle } from './presence.service.js';

const activeRef = { kind: 'DOCTOR', providerId: 'doctor-1', active: true };
const openedAt = new Date('2026-12-28T10:00:00Z');
const now = new Date('2026-12-28T11:30:00Z');

function openRow() {
  return {
    id: 'presence-1',
    kind: 'DOCTOR',
    providerId: 'doctor-1',
    adminOnlineAllowed: true,
    adminOnlineOverride: false,
    isOnline: true,
    lastSeenAt: now,
    offlineUntil: null,
    presenceSegmentOpenedAt: openedAt,
    presenceSegmentClosedAt: null,
  };
}

describe('presence online segments (ranking input)', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.providersOfUser.mockResolvedValue([activeRef]);
    mocks.getPolicy.mockResolvedValue({ heartbeatStaleSec: 60, offlineOptionsMin: [0] });
    mocks.partnerReadiness.mockResolvedValue([{ role: 'DOCTOR', ready: true }]);
    mocks.findMany.mockResolvedValue([]); // final getPresence read
    mocks.updateMany.mockResolvedValue({ count: 1 });
    mocks.upsert.mockResolvedValue({ isOnline: false });
  });

  it('logs the closed segment when the toggle goes offline', async () => {
    mocks.findMany.mockResolvedValue([openRow()]);
    await setToggle('user-1', false, 0, now);
    expect(mocks.updateMany).toHaveBeenCalledWith({
      where: { id: 'presence-1', presenceSegmentClosedAt: null },
      data: { presenceSegmentClosedAt: now },
    });
    expect(mocks.logCreate).toHaveBeenCalledWith({
      data: { kind: 'DOCTOR', providerId: 'doctor-1', onlineAt: openedAt, offlineAt: now },
    });
  });

  it('does not log when the provider was already offline before the toggle', async () => {
    const closed = { ...openRow(), isOnline: false, presenceSegmentClosedAt: now };
    mocks.findMany.mockResolvedValue([closed]);
    await setToggle('user-1', false, 0, now);
    expect(mocks.updateMany).not.toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ presenceSegmentClosedAt: now }),
    }));
    expect(mocks.logCreate).not.toHaveBeenCalled();
  });

  it('opens a segment when the toggle goes online', async () => {
    mocks.findMany.mockResolvedValue([{ kind: 'DOCTOR', providerId: 'doctor-1' }]); // grant check
    await setToggle('user-1', true, null, now);
    expect(mocks.updateMany).toHaveBeenCalledWith({
      where: { OR: [{ kind: 'DOCTOR', providerId: 'doctor-1' }], adminOnlineAllowed: true },
      data: expect.objectContaining({
        isOnline: true,
        presenceSegmentOpenedAt: now,
        presenceSegmentClosedAt: null,
      }),
    });
  });

  it('closes and logs the segment when heartbeat finds the provider not ready anymore', async () => {
    mocks.partnerReadiness.mockResolvedValue([{ role: 'DOCTOR', ready: false }]);
    mocks.findUnique.mockResolvedValue(openRow());
    await heartbeat('user-1', now);
    expect(mocks.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ isOnline: false, presenceSegmentClosedAt: now }),
    }));
    expect(mocks.logCreate).toHaveBeenCalledWith({
      data: { kind: 'DOCTOR', providerId: 'doctor-1', onlineAt: openedAt, offlineAt: now },
    });
  });

  it('re-opens a segment when a timed pause expires and the provider is ready', async () => {
    const paused = {
      id: 'presence-1', kind: 'DOCTOR', providerId: 'doctor-1',
      adminOnlineAllowed: true, adminOnlineOverride: false,
      isOnline: false, lastSeenAt: now, offlineUntil: new Date('2026-12-28T11:00:00Z'),
      presenceSegmentOpenedAt: null, presenceSegmentClosedAt: now,
    };
    mocks.findUnique.mockResolvedValue(paused);
    await heartbeat('user-1', now);
    expect(mocks.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        isOnline: true,
        presenceSegmentOpenedAt: now,
        presenceSegmentClosedAt: null,
      }),
    }));
    expect(mocks.logCreate).not.toHaveBeenCalled();
  });

  it('does not touch segments while online and ready (plain heartbeat)', async () => {
    mocks.findUnique.mockResolvedValue(openRow());
    await heartbeat('user-1', now);
    expect(mocks.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.not.objectContaining({
        presenceSegmentOpenedAt: expect.anything(),
        presenceSegmentClosedAt: expect.anything(),
      }),
    }));
    expect(mocks.logCreate).not.toHaveBeenCalled();
  });
});
