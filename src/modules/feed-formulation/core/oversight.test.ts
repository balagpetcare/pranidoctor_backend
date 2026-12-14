import { describe, expect, it } from 'vitest';
import { csvCell, diffLines, evaluateHealth, linesOf, oversightCan, releaseActive, releaseInfo, releaseUntil, type PlanFacts } from './oversight.js';

const L = (code: string, asFedKg: number) => ({ code, nameBn: code, asFedKg });

describe('release state', () => {
  const now = new Date('2026-12-11T10:00:00Z');
  it('no release → not active', () => {
    expect(releaseActive(null, now)).toBe(false);
    expect(releaseActive({}, now)).toBe(false);
  });
  it('an older release without an end date stays active', () => {
    const meta = { lockReleased: { byUserId: 'u1', noteBn: 'পশু অসুস্থ', at: '2026-12-01T00:00:00Z' } };
    expect(releaseActive(meta, now)).toBe(true);
    expect(releaseInfo(meta)?.until).toBeNull();
  });
  it('a release with an end date expires', () => {
    const open = { lockReleased: { noteBn: 'x', until: '2026-12-12T00:00:00Z' } };
    const over = { lockReleased: { noteBn: 'x', until: '2026-12-10T00:00:00Z' } };
    expect(releaseActive(open, now)).toBe(true);
    expect(releaseActive(over, now)).toBe(false);
  });
  it('releaseUntil is clamped to 1 hour .. 15 days', () => {
    expect(releaseUntil(now, 0).getTime() - now.getTime()).toBe(3_600_000);
    expect(releaseUntil(now, 99999).getTime() - now.getTime()).toBe(24 * 15 * 3_600_000);
    expect(releaseUntil(now).getTime() - now.getTime()).toBe(72 * 3_600_000);
  });
});

describe('diffLines', () => {
  it('finds added, removed and changed feeds and ignores tiny differences', () => {
    const d = diffLines([L('A', 2), L('B', 1), L('C', 0.5)], [L('A', 2.001), L('B', 1.5), L('D', 0.3)]);
    expect(d.map((x) => [x.code, x.kind])).toEqual([['D', 'ADDED'], ['B', 'CHANGED'], ['C', 'REMOVED']]);
    expect(d.find((x) => x.code === 'B')).toMatchObject({ beforeKg: 1, afterKg: 1.5 });
  });
  it('identical rations give no change', () => {
    expect(diffLines([L('A', 1)], [L('A', 1)])).toEqual([]);
  });
});

describe('linesOf', () => {
  it('reads lines from a stored ration and skips bad rows', () => {
    expect(linesOf({ lines: [{ code: 'A', nameBn: 'এ', asFedKg: 2, klass: 'GRAIN' }, { nameBn: 'x' }, { code: 'B' }] })).toEqual([
      { code: 'A', nameBn: 'এ', asFedKg: 2, klass: 'GRAIN' },
      { code: 'B', nameBn: 'B', asFedKg: 0 },
    ]);
    expect(linesOf(null)).toEqual([]);
  });
});

describe('permissions', () => {
  it('admins act, support only views, others nothing', () => {
    expect(oversightCan('SUPER_ADMIN', 'ACT')).toBe(true);
    expect(oversightCan('ADMIN', 'ACT')).toBe(true);
    expect(oversightCan('SUPPORT', 'VIEW')).toBe(true);
    expect(oversightCan('SUPPORT', 'ACT')).toBe(false);
    expect(oversightCan('CUSTOMER', 'VIEW')).toBe(false);
    expect(oversightCan(undefined, 'VIEW')).toBe(false);
  });
});

describe('evaluateHealth', () => {
  const plan = (o: Partial<PlanFacts>): PlanFacts => ({
    planId: 'p', animalId: 'a', animalName: 'গরু', ownerName: 'মালিক', customerId: 'c', validFrom: '2026-12-01T00:00:00Z',
    concentrateLines: 2, costBdtPerDay: 100, locked: false, released: false, releaseNoteBn: '', releaseHasEnd: true, ...o,
  });
  it('all clear when nothing is wrong', () => {
    const r = evaluateHealth({ plans: [plan({})], emergencies30d: [] });
    expect(r.every((c) => c.severity === 'OK')).toBe(true);
  });
  it('flags a release without a reason as an error, and the other problems as warnings', () => {
    const r = evaluateHealth({
      plans: [plan({ released: true, releaseNoteBn: '', releaseHasEnd: false }), plan({ planId: 'q', animalId: 'b', concentrateLines: 0, costBdtPerDay: 0 })],
      emergencies30d: [{ customerId: 'c', ownerName: 'মালিক', count: 3 }, { customerId: 'd', ownerName: 'অন্য', count: 2 }],
    });
    const by = Object.fromEntries(r.map((c) => [c.code, c]));
    expect(by.RELEASE_WITHOUT_REASON).toMatchObject({ severity: 'ERROR', count: 1 });
    expect(by.RELEASE_WITHOUT_END).toMatchObject({ severity: 'WARN', count: 1 });
    expect(by.NO_CONCENTRATE).toMatchObject({ severity: 'WARN', count: 1 });
    expect(by.ZERO_COST).toMatchObject({ severity: 'WARN', count: 1 });
    expect(by.REPEAT_EMERGENCY).toMatchObject({ severity: 'WARN', count: 1 });
  });
});

describe('csvCell', () => {
  it('quotes and neutralises formulas', () => {
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('=1+1')).toBe("'=1+1");
    expect(csvCell(null)).toBe('');
    expect(csvCell(5)).toBe('5');
  });
});
