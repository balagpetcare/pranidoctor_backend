import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ access: vi.fn(), plan: vi.fn(), find: vi.fn() }));
vi.mock('../../shared/database/prisma.js', () => ({ getPrisma: () => ({ animal: { findMany: mocks.find } }) }));
vi.mock('./farm-ops.service.js', () => ({ resolveAccess: mocks.access }));
vi.mock('../care-plan/care-plan.service.js', () => ({ getAnimalCarePlan: mocks.plan }));
import { farmCareSchedule } from './care-schedule.service.js';

beforeEach(() => { vi.resetAllMocks(); mocks.access.mockResolvedValue({ role: 'VET' }); });
describe('farm care schedule', () => {
  it('does not query animals without section access', async () => {
    mocks.access.mockResolvedValue(null);
    expect((await farmCareSchedule('x', 'farm')).ok).toBe(false);
    expect(mocks.find).not.toHaveBeenCalled();
  });
  it('pages animals and exposes only published health summaries', async () => {
    mocks.find.mockResolvedValue(Array.from({ length: 21 }, (_, i) => ({
      id: 'a' + String(i).padStart(2, '0'), ownerId: 'owner', name: null, tagNumber: null,
    })));
    mocks.plan.mockResolvedValue({ ok: true, data: { setup: [{ engine: 'VACCINE', status: 'WAITING_VET' }],
      buckets: [{ tasks: [
        { kind: 'VACCINE', titleBn: 'v', dueKey: '2026-12-20', state: 'DUE', doseCard: { secret: true } },
        { kind: 'FEED', titleBn: 'f', dueKey: '2026-12-20', state: 'DUE' },
      ] }] } });
    const r = await farmCareSchedule('member', 'farm');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.inspected).toBe(20);
    expect(r.data.nextCursor).toBe('a19');
    expect(r.data.tasks).toHaveLength(20);
    expect(r.data.tasks[0]).not.toHaveProperty('doseCard');
    expect(r.data.unavailable).toBe(20);
  });
});
