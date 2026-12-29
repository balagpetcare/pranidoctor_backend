import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  events: [] as Array<Record<string, any>>,
  doctorAreas: ['d1'], techAreas: ['u1'], notifications: [] as unknown[],
}));
vi.mock('../../shared/database/prisma.js', () => {
  const areas = [
    { id: 'd1', type: 'DISTRICT', parentId: null, isActive: true },
    { id: 'd2', type: 'DISTRICT', parentId: null, isActive: true },
    { id: 'u1', type: 'UPAZILA', parentId: 'd1', isActive: true },
    { id: 'un1', type: 'UNION', parentId: 'u1', isActive: true },
  ];
  const db = {
    $queryRaw: vi.fn(),
    $transaction: async (fn: (tx: unknown) => unknown) => fn(db),
    doctorProfile: { findUnique: async () => ({ id: 'doctor', userId: 'user', providerStatus: 'ACTIVE' }) },
    aiTechnicianProfile: { findUnique: async () => ({ id: 'tech', userId: 'user', providerStatus: 'ACTIVE' }) },
    healthWorkerProfile: { findUnique: async () => null },
    doctorProfileArea: {
      findMany: async () => state.doctorAreas.map(areaId => ({ areaId })),
      deleteMany: async () => { state.doctorAreas = []; },
      createMany: async ({ data }: { data: Array<{ areaId: string }> }) => { state.doctorAreas = data.map(x => x.areaId); },
    },
    aiTechnicianProfileArea: {
      findMany: async () => state.techAreas.map(areaId => ({ areaId })),
      deleteMany: async () => { state.techAreas = []; },
      createMany: async ({ data }: { data: Array<{ areaId: string }> }) => { state.techAreas = data.map(x => x.areaId); },
    },
    area: { findMany: async ({ where }: { where: { id: { in: string[] } } }) => areas.filter(a => where.id.in.includes(a.id)) },
    adminAuditEvent: {
      findFirst: async ({ where }: { where: Record<string, any> }) => [...state.events].reverse().find(e =>
        e.targetType === where.targetType && e.targetId === where.targetId &&
        (typeof where.action === 'string' ? e.action === where.action : where.action.in.includes(e.action)) &&
        (!where.afterJson || e.afterJson?.requestId === where.afterJson.equals)) ?? null,
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const event = { ...data, id: 'event' + state.events.length, createdAt: new Date() };
        state.events.push(event); return event;
      },
    },
    setting: { findUnique: async () => null },
    user: { findMany: async () => [{ id: 'admin' }] },
    notification: { createMany: async ({ data }: { data: unknown[] }) => state.notifications.push(...data),
      create: async ({ data }: { data: unknown }) => state.notifications.push(data) },
  };
  return { getPrisma: () => db };
});
import { adminSetCoverage, decideCoverage, pendingCoverage, submitCoverage } from './partner-coverage.service.js';
import { getPrisma } from '../../shared/database/prisma.js';

beforeEach(() => { state.events.length = 0; state.doctorAreas = ['d1']; state.techAreas = ['u1']; state.notifications.length = 0; });

describe('role coverage review', () => {
  it('keeps approved coverage until a matching request is approved', async () => {
    expect(await submitCoverage('user', 'DOCTOR', ['d2'])).toEqual({ ok: true, data: { pending: true } });
    expect(state.doctorAreas).toEqual(['d1']);
    const pending = await pendingCoverage(getPrisma(), 'DOCTOR', 'doctor');
    expect(pending?.areaIds).toEqual(['d2']);
    expect((await decideCoverage('DOCTOR', 'doctor', 'stale', 'admin', 'ADMIN', 'approve')).ok).toBe(false);
    expect((await decideCoverage('DOCTOR', 'doctor', pending!.id, 'admin', 'ADMIN', 'approve')).ok).toBe(true);
    expect(state.doctorAreas).toEqual(['d2']);
    expect(state.techAreas).toEqual(['u1']);
    expect(await pendingCoverage(getPrisma(), 'DOCTOR', 'doctor')).toBeNull();
  });
  it('rejects invalid role areas and requires a rejection reason', async () => {
    expect((await submitCoverage('user', 'DOCTOR', ['u1'])).ok).toBe(false);
    await submitCoverage('user', 'AI_TECHNICIAN', ['un1']);
    const pending = await pendingCoverage(getPrisma(), 'AI_TECHNICIAN', 'tech');
    expect((await decideCoverage('AI_TECHNICIAN', 'tech', pending!.id, 'admin', 'ADMIN', 'reject')).ok).toBe(false);
    expect((await decideCoverage('AI_TECHNICIAN', 'tech', pending!.id, 'admin', 'ADMIN', 'reject', 'Incorrect area')).ok).toBe(true);
    expect(state.techAreas).toEqual(['u1']);
  });
  it('invalidates a pending request after a direct admin edit', async () => {
    await submitCoverage('user', 'DOCTOR', ['d2']);
    const pending = await pendingCoverage(getPrisma(), 'DOCTOR', 'doctor');
    expect((await adminSetCoverage('DOCTOR', 'doctor', ['d2'], 'admin', 'ADMIN')).ok).toBe(true);
    expect((await decideCoverage('DOCTOR', 'doctor', pending!.id, 'admin', 'ADMIN', 'approve')).ok).toBe(false);
  });
});

