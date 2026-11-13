import { describe, expect, it } from 'vitest';

import { checkSlot, dhakaParts, generateSlots } from './schedule.rules.js';

// Wednesday 2026-11-11 10:00 Dhaka = 04:00 UTC
const NOW = new Date('2026-11-11T04:00:00Z');
const WED = 3;

describe('dhakaParts', () => {
  it('converts to Dhaka time', () => {
    expect(dhakaParts(NOW)).toEqual({ dateKey: '2026-11-11', weekday: WED, minute: 600 });
    expect(dhakaParts(new Date('2026-11-11T19:00:00Z'))).toEqual({ dateKey: '2026-11-12', weekday: 4, minute: 60 });
  });
});

describe('generateSlots', () => {
  const windows = [{ weekday: WED, startMinute: 14 * 60, endMinute: 16 * 60 }];
  it('splits a window into steps and respects the lead time', () => {
    const s = generateSlots({ windows, now: NOW, days: 1, stepMinutes: 30, lengthMinutes: 30, busy: [], minLeadMinutes: 60 });
    expect(s).toHaveLength(4);
    expect(s[0]!.start).toBe('2026-11-11T08:00:00.000Z'); // 14:00 Dhaka
    expect(s[3]!.end).toBe('2026-11-11T10:00:00.000Z');
  });
  it('drops slots too close to now', () => {
    const late = new Date('2026-11-11T08:10:00Z'); // 14:10 Dhaka
    const s = generateSlots({ windows, now: late, days: 1, stepMinutes: 30, lengthMinutes: 30, busy: [], minLeadMinutes: 60 });
    expect(s).toHaveLength(1); // only 15:30
  });
  it('removes booked time', () => {
    const busy = [{ start: new Date('2026-11-11T08:30:00Z'), end: new Date('2026-11-11T09:00:00Z') }];
    const s = generateSlots({ windows, now: NOW, days: 1, stepMinutes: 30, lengthMinutes: 30, busy, minLeadMinutes: 60 });
    expect(s).toHaveLength(3);
  });
  it('a 60 minute service needs 60 free minutes', () => {
    const s = generateSlots({ windows, now: NOW, days: 1, stepMinutes: 30, lengthMinutes: 60, busy: [], minLeadMinutes: 60 });
    expect(s).toHaveLength(3);
  });
  it('uses the right weekday on following days', () => {
    const s = generateSlots({ windows, now: NOW, days: 8, stepMinutes: 60, lengthMinutes: 60, busy: [], minLeadMinutes: 0 });
    expect(s.map((x) => x.dateKey)).toEqual(['2026-11-11', '2026-11-11', '2026-11-18', '2026-11-18']);
  });
});

describe('checkSlot', () => {
  const windows = [{ weekday: WED, startMinute: 14 * 60, endMinute: 16 * 60 }];
  const base = { windows, now: NOW, stepMinutes: 30, lengthMinutes: 30, busy: [], minLeadMinutes: 60, horizonDays: 14 };
  it('accepts a real slot', () => {
    const r = checkSlot(new Date('2026-11-11T08:30:00Z'), base);
    expect(r.ok).toBe(true);
  });
  it('rejects off-grid, past, taken and outside the schedule', () => {
    expect(checkSlot(new Date('2026-11-11T08:15:00Z'), base).ok).toBe(false);
    expect(checkSlot(new Date('2026-11-11T03:00:00Z'), base)).toMatchObject({ ok: false, code: 'PAST' });
    expect(checkSlot(new Date('2026-11-11T04:30:00Z'), base)).toMatchObject({ ok: false, code: 'TOO_SOON' });
    expect(checkSlot(new Date('2026-12-30T08:00:00Z'), base)).toMatchObject({ ok: false, code: 'TOO_FAR' });
    const taken = { ...base, busy: [{ start: new Date('2026-11-11T08:30:00Z'), end: new Date('2026-11-11T09:00:00Z') }] };
    expect(checkSlot(new Date('2026-11-11T08:30:00Z'), taken)).toMatchObject({ ok: false, code: 'TAKEN' });
    expect(checkSlot(new Date('2026-11-11T11:00:00Z'), base)).toMatchObject({ ok: false, code: 'NOT_IN_SCHEDULE' });
  });
});
