import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  doctorProfile: { findUnique: vi.fn() },
  aiTechnicianProfile: { findUnique: vi.fn() },
  healthWorkerProfile: { findUnique: vi.fn() },
  doctorTrack: { findMany: vi.fn() },
  providerPresence: { findUnique: vi.fn() },
  providerServiceOffering: { findFirst: vi.fn(), updateMany: vi.fn() },
}));
vi.mock('../../shared/database/prisma.js', () => ({ getPrisma: () => db }));
import { updateOffering } from './partner-services.service.js';

describe('approved service availability', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    db.doctorProfile.findUnique.mockResolvedValue({ id: 'd1', providerStatus: 'ACTIVE' });
    db.aiTechnicianProfile.findUnique.mockResolvedValue(null);
    db.healthWorkerProfile.findUnique.mockResolvedValue(null);
    db.doctorTrack.findMany.mockResolvedValue([{ kind: 'CATTLE_GOAT', status: 'ACTIVE', petSpecies: [] }]);
    db.providerServiceOffering.findFirst.mockResolvedValue({
      id: 's1', approval: 'APPROVED', adminHidden: false, isActive: false,
      species: ['cattle_goat'], pendingEdit: null,
    });
    db.providerServiceOffering.updateMany.mockResolvedValue({ count: 1 });
  });
  it('allows an approved service to be turned on and off without review', async () => {
    expect(await updateOffering('u1', 's1', { isActive: true })).toEqual({ ok: true, data: null });
    expect(db.providerServiceOffering.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ id: 's1', providerId: 'd1', approval: 'APPROVED', adminHidden: false }),
      data: expect.objectContaining({ isActive: true }),
    }));
    expect(await updateOffering('u1', 's1', { isActive: false })).toEqual({ ok: true, data: null });
  });
  it.each([{ adminHidden: true }, { approval: 'REJECTED' }, { approval: 'PENDING' }])(
    'blocks activation when moderation prevents it: %o', async (override) => {
      db.providerServiceOffering.findFirst.mockResolvedValue({
        approval: 'APPROVED', adminHidden: false, species: ['cattle_goat'], ...override,
      });
      expect(await updateOffering('u1', 's1', { isActive: true })).toMatchObject({ ok: false, code: 'SERVICE_BLOCKED' });
      expect(db.providerServiceOffering.updateMany).not.toHaveBeenCalled();
    });
  it('blocks activation after the practice scope is removed', async () => {
    db.doctorTrack.findMany.mockResolvedValue([]);
    expect(await updateOffering('u1', 's1', { isActive: true })).toMatchObject({ ok: false, code: 'SCOPE_NOT_APPROVED' });
  });
  it('restores a legacy pet offering with only currently approved species', async () => {
    db.providerServiceOffering.findFirst.mockResolvedValue({
      approval: 'APPROVED', adminHidden: false, isActive: false, species: ['pet'], pendingEdit: null,
    });
    db.doctorTrack.findMany.mockResolvedValue([{ kind: 'PET', status: 'ACTIVE', petSpecies: ['cat', 'bird'] }]);
    expect(await updateOffering('u1', 's1', { isActive: true })).toEqual({ ok: true, data: null });
    expect(db.providerServiceOffering.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ isActive: true, species: ['pet', 'cat', 'bird'] }),
    }));
  });
  it('does not replace an explicitly unapproved species with another', async () => {
    db.providerServiceOffering.findFirst.mockResolvedValue({
      approval: 'APPROVED', adminHidden: false, species: ['pet', 'dog'],
    });
    db.doctorTrack.findMany.mockResolvedValue([{ kind: 'PET', status: 'ACTIVE', petSpecies: ['cat'] }]);
    expect(await updateOffering('u1', 's1', { isActive: true })).toMatchObject({ ok: false, code: 'SCOPE_NOT_APPROVED' });
  });
  it('does not activate if an admin blocks the service concurrently', async () => {
    db.providerServiceOffering.updateMany.mockResolvedValue({ count: 0 });
    expect(await updateOffering('u1', 's1', { isActive: true })).toMatchObject({ ok: false, code: 'SERVICE_BLOCKED' });
  });
});

describe('offering booking modes (INSTANT gate)', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    db.doctorProfile.findUnique.mockResolvedValue({ id: 'd1', providerStatus: 'ACTIVE', acceptsEmergency: true });
    db.aiTechnicianProfile.findUnique.mockResolvedValue(null);
    db.healthWorkerProfile.findUnique.mockResolvedValue(null);
    db.doctorTrack.findMany.mockResolvedValue([{ kind: 'PET', status: 'ACTIVE', petSpecies: ['cat'] }]);
    db.providerServiceOffering.findFirst.mockResolvedValue({
      id: 's1', mode: 'ONLINE_CONSULTATION', approval: 'APPROVED', adminHidden: false,
      isActive: false, species: ['cat'], catalogId: null, durationMinutes: null,
      priceBdt: { toString: () => '300' }, pendingEdit: null, pendingEditNote: null,
      includes: [], approvalNote: null,
    });
    db.providerServiceOffering.updateMany.mockResolvedValue({ count: 1 });
    db.providerPresence.findUnique.mockResolvedValue({ instantPermission: true, emergencyEnabled: true });
  });

  it('rejects booking-modes on a non-online service', async () => {
    db.providerServiceOffering.findFirst.mockResolvedValue({
      id: 's1', mode: 'HOME_VISIT', approval: 'APPROVED', adminHidden: false,
      isActive: false, species: ['cattle_goat'], catalogId: null, durationMinutes: null,
      priceBdt: { toString: () => '500' }, pendingEdit: null, pendingEditNote: null,
      includes: [], approvalNote: null,
    });
    expect(await updateOffering('u1', 's1', { bookingModes: ['SCHEDULED'] }))
      .toMatchObject({ ok: false, code: 'BOOKING_MODES_NOT_ALLOWED' });
  });

  it('rejects empty or unknown booking modes', async () => {
    expect(await updateOffering('u1', 's1', { bookingModes: [] }))
      .toMatchObject({ ok: false, code: 'INVALID_BOOKING_MODES' });
    expect(await updateOffering('u1', 's1', { bookingModes: ['NIGHT'] }))
      .toMatchObject({ ok: false, code: 'INVALID_BOOKING_MODES' });
  });

  it('blocks INSTANT without the admin-granted permission', async () => {
    db.providerPresence.findUnique.mockResolvedValue({ instantPermission: false, emergencyEnabled: true });
    expect(await updateOffering('u1', 's1', { bookingModes: ['INSTANT'] }))
      .toMatchObject({ ok: false, code: 'INSTANT_NOT_GRANTED' });
  });

  it('blocks INSTANT when emergency channel is off', async () => {
    db.providerPresence.findUnique.mockResolvedValue({ instantPermission: true, emergencyEnabled: false });
    expect(await updateOffering('u1', 's1', { bookingModes: ['INSTANT'] }))
      .toMatchObject({ ok: false, code: 'INSTANT_NOT_READY' });
  });

  it('persists INSTANT modes once granted', async () => {
    expect(await updateOffering('u1', 's1', { bookingModes: ['SCHEDULED', 'INSTANT'] }))
      .toEqual({ ok: true, data: null });
    expect(db.providerServiceOffering.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ bookingModes: ['SCHEDULED', 'INSTANT'] }),
    }));
  });
});
