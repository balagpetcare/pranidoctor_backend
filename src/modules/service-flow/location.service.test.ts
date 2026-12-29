import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  db: {
    providerPresence: { findMany: vi.fn(), updateMany: vi.fn() },
    serviceRequest: { findFirst: vi.fn() },
    providerLocationPoint: { findFirst: vi.fn(), create: vi.fn(), deleteMany: vi.fn() },
    setting: { findUnique: vi.fn() },
  },
  providersOfUser: vi.fn(),
  getPolicy: vi.fn(),
  poll: vi.fn(),
  write: vi.fn(),
}));

vi.mock('../../shared/database/prisma.js', () => ({ getPrisma: () => mocks.db }));
vi.mock('./provider.service.js', () => ({ providersOfUser: mocks.providersOfUser }));
vi.mock('./settings.service.js', () => ({ getPolicy: mocks.getPolicy }));
vi.mock('../../shared/monitoring/metrics/index.js', () => ({
  recordLiveLocationPoll: mocks.poll,
  recordLocationWrite: mocks.write,
}));

import { liveLocationForCustomer, postLocation } from './location.service.js';

const now = new Date('2026-12-19T12:00:00.000Z');
const provider = {
  kind: 'DOCTOR' as const,
  providerId: 'doctor-1',
  userId: 'user-1',
  active: true,
  displayName: 'Test',
};
const presence = {
  kind: 'DOCTOR' as const,
  providerId: 'doctor-1',
  locationSharingConsentAt: now,
  lat: 23.8,
  lng: 90.4,
  locationUpdatedAt: now,
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.providersOfUser.mockResolvedValue([provider]);
  mocks.getPolicy.mockResolvedValue({ locationIntervalSec: 30 });
  mocks.db.providerPresence.findMany.mockResolvedValue([presence]);
  mocks.db.serviceRequest.findFirst.mockResolvedValue(null);
  mocks.db.providerLocationPoint.findFirst.mockResolvedValue(null);
});

describe('location privacy and live tracking', () => {
  it('rejects invalid coordinates and missing provider approval', async () => {
    expect(await postLocation('user-1', { lat: 91, lng: 90.4 }, now)).toMatchObject({
      ok: false,
      code: 'INVALID_LOCATION',
    });
    mocks.providersOfUser.mockResolvedValue([]);
    expect(await postLocation('user-1', { lat: 23.8, lng: 90.4 }, now)).toMatchObject({
      ok: false,
      code: 'NOT_APPROVED',
    });
  });

  it('requires explicit consent before any GPS write', async () => {
    mocks.db.providerPresence.findMany.mockResolvedValue([
      { ...presence, locationSharingConsentAt: null },
    ]);
    expect(await postLocation('user-1', { lat: 23.81, lng: 90.41 }, now)).toMatchObject({
      ok: false,
      code: 'LOCATION_NOT_ENABLED',
    });
    expect(mocks.db.providerPresence.updateMany).not.toHaveBeenCalled();
  });

  it('throttles idle GPS writes by distance and interval', async () => {
    const result = await postLocation('user-1', { lat: 23.8001, lng: 90.4001 }, now);
    expect(result).toMatchObject({ ok: true, data: { shared: false } });
    expect(mocks.db.providerPresence.updateMany).not.toHaveBeenCalled();
    const later = new Date(now.getTime() + 31_000);
    await postLocation('user-1', { lat: 23.8001, lng: 90.4001 }, later);
    expect(mocks.db.providerPresence.updateMany).toHaveBeenCalledTimes(1);
  });

  it('rejects a location post for an unassigned or terminal booking', async () => {
    mocks.db.serviceRequest.findFirst.mockResolvedValue(null);
    expect(
      await postLocation('user-1', { lat: 23.81, lng: 90.41, serviceRequestId: 'other' }, now)
    ).toMatchObject({ ok: false, code: 'BOOKING_NOT_AUTHORIZED' });
    expect(mocks.db.providerLocationPoint.create).not.toHaveBeenCalled();
  });

  it('writes an active assigned trail point and reports shared', async () => {
    mocks.db.serviceRequest.findFirst.mockResolvedValue({
      id: 'req-1',
      assignedDoctorId: 'doctor-1',
      assignedTechnicianId: null,
    });
    const result = await postLocation(
      'user-1',
      { lat: 23.81, lng: 90.41, serviceRequestId: 'req-1', accuracyM: 8 },
      new Date(now.getTime() + 31_000)
    );
    expect(result).toMatchObject({ ok: true, data: { shared: true } });
    expect(mocks.db.providerLocationPoint.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ serviceRequestId: 'req-1', accuracyM: 8 }),
      })
    );
  });

  it('allows only own active booking and reports missing, stale and success states', async () => {
    mocks.db.serviceRequest.findFirst.mockResolvedValue({
      id: 'req-1',
      status: 'IN_PROGRESS',
      deliveryMode: 'HOME_VISIT',
      serviceLat: 23.9,
      serviceLng: 90.5,
    });
    expect(await liveLocationForCustomer('customer-1', 'req-1', now)).toMatchObject({
      ok: false,
      code: 'NO_LOCATION',
    });
    expect(mocks.poll).toHaveBeenCalledWith('missing');
    mocks.db.providerLocationPoint.findFirst.mockResolvedValue({
      lat: 23.81,
      lng: 90.41,
      recordedAt: new Date(now.getTime() - 121_000),
    });
    expect(await liveLocationForCustomer('customer-1', 'req-1', now)).toMatchObject({
      ok: true,
      data: { status: 'IN_PROGRESS', ageSec: 121 },
    });
    expect(mocks.poll).toHaveBeenCalledWith('stale');
    mocks.db.providerLocationPoint.findFirst.mockResolvedValue({
      lat: 23.81,
      lng: 90.41,
      recordedAt: now,
    });
    expect(await liveLocationForCustomer('customer-1', 'req-1', now)).toMatchObject({
      ok: true,
      data: { distanceKm: 13.6 },
    });
    expect(mocks.poll).toHaveBeenCalledWith('success');
  });

  it('denies terminal or non-onsite reads', async () => {
    mocks.db.serviceRequest.findFirst.mockResolvedValue({
      id: 'req-1',
      status: 'COMPLETED',
      deliveryMode: 'HOME_VISIT',
    });
    expect(await liveLocationForCustomer('customer-1', 'req-1', now)).toMatchObject({
      ok: false,
      code: 'NOT_LIVE',
    });
    expect(mocks.poll).toHaveBeenCalledWith('denied');
  });
});
