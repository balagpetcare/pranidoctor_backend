import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  findMany: vi.fn(),
  createMany: vi.fn(),
  push: vi.fn(),
}));

vi.mock('../../../shared/database/prisma.js', () => ({
  getPrisma: () => ({
    telemedConsultation: { findMany: mocks.findMany },
    notification: { createMany: mocks.createMany },
  }),
}));
vi.mock('../../push/fcm.service.js', () => ({ sendDataPushToUser: mocks.push }));

import { sweepAppointmentAlerts } from './appointment-alerts.js';

describe('appointment alerts', () => {
  const ids = new Set<string>();
  const now = new Date('2026-12-17T06:00:00Z');
  beforeEach(() => {
    vi.resetAllMocks();
    ids.clear();
    mocks.createMany.mockImplementation(async ({ data }: { data: { id: string }[] }) => {
      const id = data[0]!.id;
      if (ids.has(id)) return { count: 0 };
      ids.add(id);
      return { count: 1 };
    });
    mocks.push.mockResolvedValue(1);
  });

  it('alerts the doctor after an instant payment and both participants when scheduled', async () => {
    mocks.findMany.mockImplementation(async ({ where }: { where: { mode: string } }) =>
      where.mode === 'INSTANT'
        ? [{ id: 'instant', doctorUserId: 'doctor', patientUserId: 'patient' }]
        : [{ id: 'scheduled', doctorUserId: 'doctor', patientUserId: 'patient' }]);
    await sweepAppointmentAlerts(now);
    await sweepAppointmentAlerts(now);
    expect(mocks.push).toHaveBeenCalledTimes(3);
    expect(mocks.push).toHaveBeenCalledWith('doctor', expect.objectContaining({
      consultationId: 'instant', alertType: 'instant',
    }), 600);
    for (const user of ['doctor', 'patient']) {
      expect(mocks.push).toHaveBeenCalledWith(user, expect.objectContaining({
        consultationId: 'scheduled', alertType: 'scheduled',
      }), 1200);
    }
    expect(mocks.findMany.mock.calls[0]![0].where).toEqual({
      mode: 'INSTANT', status: 'AWAITING_DOCTOR', respondBy: { gt: now },
    });
    expect(mocks.findMany.mock.calls[1]![0].where).toEqual({
      mode: 'SCHEDULED', status: { in: ['SCHEDULED', 'IN_PROGRESS'] },
      scheduledStart: { lte: now }, scheduledEnd: { gt: now },
    });
  });

  it('continues through all pages of due appointments', async () => {
    const page = Array.from({ length: 200 }, (_, i) => ({
      id: String(i).padStart(3, '0'), doctorUserId: 'doctor', patientUserId: 'patient',
    }));
    mocks.findMany.mockImplementation(async ({ where, cursor }: {
      where: { mode: string }; cursor?: { id: string };
    }) => where.mode === 'SCHEDULED' ? [] : cursor ? [{
      id: '200', doctorUserId: 'doctor', patientUserId: 'patient',
    }] : page);
    await sweepAppointmentAlerts(now);
    expect(mocks.push).toHaveBeenCalledTimes(201);
    expect(mocks.findMany.mock.calls[1]![0].cursor).toEqual({ id: '199' });
  });
});
