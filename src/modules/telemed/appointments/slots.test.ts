import { describe, expect, it } from 'vitest';
import { appointmentSlots } from './slots.js';

describe('20-minute Dhaka appointments', () => {
  it('uses the local weekday across the UTC date boundary', () => {
    // Saturday 01:00 in Dhaka.
    const now = new Date('2026-12-18T19:00:00Z');
    const slots = appointmentSlots([{ weekday: 6, startMinute: 60, endMinute: 140 }], now, 1);
    expect(slots.map(s => s.toISOString())).toEqual([
      '2026-12-18T19:20:00.000Z',
      '2026-12-18T19:40:00.000Z',
      '2026-12-18T20:00:00.000Z',
    ]);
  });
  it('excludes past starts and incomplete ranges and deduplicates overlaps', () => {
    const range = { weekday: 0, startMinute: 540, endMinute: 595 };
    const slots = appointmentSlots([range, range], new Date('2026-12-20T03:10:00Z'), 1);
    expect(slots.map(s => s.toISOString())).toEqual(['2026-12-20T03:20:00.000Z']);
  });
  it('uses a rolling seven-day booking window by default', () => {
    const ranges = Array.from({ length: 7 }, (_, weekday) => ({ weekday, startMinute: 540, endMinute: 560 }));
    expect(appointmentSlots(ranges, new Date('2026-12-20T00:00:00Z'))).toHaveLength(7);
    expect(appointmentSlots([], new Date())).toEqual([]);
  });
  it('includes next week on the same weekday when still inside the window', () => {
    const slots = appointmentSlots([{ weekday: 0, startMinute: 540, endMinute: 560 }],
      new Date('2026-12-20T06:00:00Z'));
    expect(slots.map(s => s.toISOString())).toEqual(['2026-12-27T03:00:00.000Z']);
  });
});
