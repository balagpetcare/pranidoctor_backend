import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  auth: vi.fn(), transaction: vi.fn(),
  profile: { findUnique: vi.fn(), update: vi.fn() },
  aiTechnicianProfile: { findUnique: vi.fn() },
  healthWorkerProfile: { findUnique: vi.fn() },
  setting: { findUnique: vi.fn() },
  providerPresence: { findMany: vi.fn(), updateMany: vi.fn() },
  tx: {
    $queryRaw: vi.fn(),
    doctorProfile: { findUnique: vi.fn(), update: vi.fn() },
    providerPresence: { upsert: vi.fn(), updateMany: vi.fn() },
  },
}));
vi.mock('../../../shared/database/prisma.js', () => ({
  getPrisma: () => ({
    doctorProfile: mocks.profile,
    aiTechnicianProfile: mocks.aiTechnicianProfile,
    healthWorkerProfile: mocks.healthWorkerProfile,
    setting: mocks.setting,
    providerPresence: mocks.providerPresence,
    $transaction: mocks.transaction,
  }),
}));
vi.mock('../../partner-auth/partner-guard.js', () => ({ requirePartnerUser: mocks.auth }));
import { getDoctorLocationSync, setDoctorLocationSync, syncDoctorLocation } from './doctor-location-sync.adapter.js';

const request = (body?: unknown) => new Request('http://localhost/location-sync', body === undefined ? {} : {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
});

describe('doctor foreground location consent', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.auth.mockResolvedValue({ ok: true, userId: 'u1' });
    mocks.profile.findUnique.mockResolvedValue({ id: 'd1', userId: 'u1', providerStatus: 'ACTIVE', displayName: 'Dr', locationSyncConsentAt: null, user: { status: 'ACTIVE' } });
    mocks.aiTechnicianProfile.findUnique.mockResolvedValue(null);
    mocks.healthWorkerProfile.findUnique.mockResolvedValue(null);
    mocks.setting.findUnique.mockResolvedValue(null);
    mocks.providerPresence.findMany.mockResolvedValue([]);
    mocks.transaction.mockImplementation(async (fn: (tx: typeof mocks.tx) => unknown) => fn(mocks.tx));
  });

  it('does not expose coordinates in settings', async () => {
    const response = await getDoctorLocationSync(request());
    expect(await response.json()).toEqual(expect.objectContaining({ data: { enabled: false, active: true } }));
  });

  it('clears the last position when consent is revoked', async () => {
    expect((await setDoctorLocationSync(request({ enabled: false }))).status).toBe(200);
    expect(mocks.tx.providerPresence.updateMany).toHaveBeenCalledWith({
      where: { kind: 'DOCTOR', providerId: 'd1' },
      data: { lat: null, lng: null, locationUpdatedAt: null, locationSharingConsentAt: null, lastGpsAt: null },
    });
  });

  it('refuses a position without consent or approval', async () => {
    expect((await syncDoctorLocation(request({ lat: 23.8, lng: 90.4 }))).status).toBe(403);
    expect(mocks.providerPresence.updateMany).not.toHaveBeenCalled();
  });

  it('updates position without changing online status', async () => {
    mocks.profile.findUnique.mockResolvedValue({ id: 'd1', userId: 'u1', providerStatus: 'ACTIVE', displayName: 'Dr', locationSyncConsentAt: new Date(), user: { status: 'ACTIVE' } });
    mocks.providerPresence.findMany.mockResolvedValue([{ kind: 'DOCTOR', providerId: 'd1', locationSharingConsentAt: new Date(), lat: null, lng: null, locationUpdatedAt: null }]);
    expect((await syncDoctorLocation(request({ lat: 23.8, lng: 90.4 }))).status).toBe(200);
    expect(mocks.providerPresence.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ lat: 23.8, lng: 90.4 }) }));
    expect(mocks.providerPresence.updateMany.mock.calls[0]?.[0].data).not.toHaveProperty('isOnline');
  });

  it('rejects invalid points before writing', async () => {
    expect((await syncDoctorLocation(request({ lat: 91, lng: 90 }))).status).toBe(422);
    expect(mocks.transaction).not.toHaveBeenCalled();
  });
});
