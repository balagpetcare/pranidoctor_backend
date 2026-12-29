import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  doctorHomeVisitSlot: { findMany: vi.fn(), findFirst: vi.fn(), deleteMany: vi.fn(), createMany: vi.fn() },
  doctorProfile: { findUnique: vi.fn() },
  area: { findMany: vi.fn() },
  $transaction: vi.fn(),
}));
vi.mock('../../shared/database/prisma.js', () => ({ getPrisma: () => db }));
vi.mock('./provider.service.js', () => ({ customerAreaChain: async ({ areaId }: { areaId: string }) => [areaId, `district-of-${areaId}`] }));
vi.mock('./settings.service.js', () => ({ getPolicy: async () => ({ slotMinutes: 30, minLeadMinutes: 60 }) }));
vi.mock('./booking.service.js', () => ({ busyOf: async () => [{ start: new Date('2026-12-30T04:00:00Z'), end: new Date('2026-12-30T04:30:00Z') }] }));

import { checkHomePlan, planRange } from './home-visit-plan.rules.js';
import { homeWindows, publicHomePlan, saveHomePlan } from './home-visit-plan.service.js';
import { offeringFee } from './offering-price.rules.js';
import { checkSlot, generateSlots } from './schedule.rules.js';

// 2026-12-29 22:00 in Dhaka.
const NOW = new Date('2026-12-29T16:00:00Z');
const entry = (date: string, start = 600, end = 720, areaId = 'kashiani') => ({ date, startMinute: start, endMinute: end, areaId });

beforeEach(() => {
  vi.resetAllMocks();
  db.$transaction.mockImplementation(async (ops: unknown) => ops);
});

describe('home plan rules', () => {
  it('covers today plus 30 days in Dhaka time', () => {
    expect(planRange(NOW)).toEqual({ from: '2026-12-29', to: '2027-01-28' });
    expect(planRange(new Date('2026-12-29T18:30:00Z')).from).toBe('2026-12-30');
  });
  it('sorts valid entries and allows two areas on one day', () => {
    const r = checkHomePlan([entry('2027-01-02'), entry('2026-12-30', 900, 1000, 'tungipara'), entry('2026-12-30')], NOW);
    expect(r.ok && r.entries.map((e) => [e.date, e.startMinute])).toEqual([['2026-12-30', 600], ['2026-12-30', 900], ['2027-01-02', 600]]);
  });
  it.each([
    ['a past day', [entry('2026-12-28')]],
    ['more than a month ahead', [entry('2027-01-29')]],
    ['a date that does not exist', [entry('2027-02-30')]],
    ['an end before the start', [entry('2026-12-30', 700, 600)]],
    ['overlapping areas', [entry('2026-12-30'), entry('2026-12-30', 660, 800, 'tungipara')]],
  ])('rejects %s', (_name, input) => expect(checkHomePlan(input, NOW).ok).toBe(false));
});

describe('dated slots', () => {
  const dated = [{ dateKey: '2027-01-20', startMinute: 600, endMinute: 660 }];
  const base = { windows: [{ weekday: 3, startMinute: 0, endMinute: 1440 }], dated, now: NOW, stepMinutes: 30, lengthMinutes: 30, busy: [], minLeadMinutes: 60 };
  it('uses only the planned day, beyond the usual 14 days', () => {
    expect(generateSlots({ ...base, days: 31 }).map((s) => s.start)).toEqual(['2027-01-20T04:00:00.000Z', '2027-01-20T04:30:00.000Z']);
    expect(checkSlot(new Date('2027-01-20T04:00:00Z'), { ...base, horizonDays: 31 }).ok).toBe(true);
    expect(checkSlot(new Date('2027-01-06T04:00:00Z'), { ...base, horizonDays: 31 })).toMatchObject({ ok: false, code: 'NOT_IN_SCHEDULE' });
  });
});

describe('home plan service', () => {
  it('falls back to weekly hours only for doctors who never planned', async () => {
    db.doctorHomeVisitSlot.findMany.mockResolvedValue([]);
    db.doctorHomeVisitSlot.findFirst.mockResolvedValue(null);
    expect(await homeWindows('d', ['kashiani'], NOW)).toBeNull();
    db.doctorHomeVisitSlot.findFirst.mockResolvedValue({ id: 'old' });
    expect(await homeWindows('d', ['kashiani'], NOW)).toEqual([]);
  });
  it('shows how many times are still free in each window', async () => {
    db.doctorHomeVisitSlot.findMany.mockResolvedValue([{ date: new Date('2026-12-30T00:00:00Z'), startMinute: 600, endMinute: 720,
      area: { id: 'kashiani', name: 'Kashiani', nameBn: 'কাশিয়ানী', type: 'UPAZILA', parent: { name: 'Gopalganj', nameBn: 'গোপালগঞ্জ' } } }]);
    expect(await publicHomePlan({ id: 'd', userId: 'u' }, NOW)).toEqual([expect.objectContaining({ date: '2026-12-30', freeSlots: 3 })]);
  });
  it('saves only areas inside the approved coverage', async () => {
    db.area.findMany.mockResolvedValue([{ id: 'kashiani' }]);
    db.doctorProfile.findUnique.mockResolvedValue({ id: 'd', userId: 'u', doctorProfileAreas: [{ areaId: 'district-of-other' }] });
    expect(await saveHomePlan('u', [entry('2026-12-30')], NOW)).toMatchObject({ ok: false, code: 'AREA_NOT_APPROVED' });
    expect(db.doctorHomeVisitSlot.deleteMany).not.toHaveBeenCalled();
  });
});

describe('offeringFee', () => {
  it('charges the call-now fee only for instant online consultations', () => {
    const off = { mode: 'ONLINE_CONSULTATION', priceBdt: 500, instantPriceBdt: 800 };
    expect(offeringFee(off, 'INSTANT')).toBe(800);
    expect(offeringFee(off, 'SCHEDULED')).toBe(500);
    expect(offeringFee({ ...off, instantPriceBdt: null }, 'INSTANT')).toBe(500);
    expect(offeringFee({ ...off, mode: 'HOME_VISIT' }, 'INSTANT')).toBe(500);
  });
});
