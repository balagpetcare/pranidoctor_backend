import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  auth: vi.fn(), transaction: vi.fn(),
  profile: { findUnique: vi.fn(), update: vi.fn() },
  tx: {
    $queryRaw: vi.fn(),
    doctorProfile: { findUnique: vi.fn(), update: vi.fn() },
    providerPresence: { upsert: vi.fn(), updateMany: vi.fn() },
  },
}));
vi.mock('../../../shared/database/prisma.js', () => ({
  getPrisma: () => ({ doctorProfile: mocks.profile, $transaction: mocks.transaction }),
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
    mocks.profile.findUnique.mockResolvedValue({ id: 'd1', providerStatus: 'ACTIVE', locationSyncConsentAt: null });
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
      data: { lat: null, lng: null, locationUpdatedAt: null },
    });
  });
  it('refuses a position without consent or approval', async () => {
    mocks.tx.doctorProfile.findUnique.mockResolvedValue({ providerStatus: 'ACTIVE', locationSyncConsentAt: null });
    expect((await syncDoctorLocation(request({ lat: 23.8, lng: 90.4 }))).status).toBe(409);
    expect(mocks.tx.providerPresence.upsert).not.toHaveBeenCalled();
  });
  it('updates position without changing online status', async () => {
    mocks.tx.doctorProfile.findUnique.mockResolvedValue({ providerStatus: 'ACTIVE', locationSyncConsentAt: new Date() });
    expect((await syncDoctorLocation(request({ lat: 23.8, lng: 90.4 }))).status).toBe(200);
    expect(mocks.tx.providerPresence.upsert).toHaveBeenCalledWith(expect.objectContaining({
      where: { kind_providerId: { kind: 'DOCTOR', providerId: 'd1' } },
      update: expect.objectContaining({ lat: 23.8, lng: 90.4 }),
    }));
    expect(mocks.tx.providerPresence.upsert.mock.calls[0]?.[0].update).not.toHaveProperty('isOnline');
  });
  it('rejects invalid points before writing', async () => {
    expect((await syncDoctorLocation(request({ lat: 91, lng: 90 }))).status).toBe(422);
    expect(mocks.transaction).not.toHaveBeenCalled();
  });
});
