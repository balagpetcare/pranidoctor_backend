import { describe, expect, it } from 'vitest';

import { currentMonth, localDate, monthRange, previousMonth, weekCeil, weekFloor } from './aggregate-builders.js';

describe('aggregate period helpers', () => {
  it('month range is Dhaka-local (UTC+6)', () => {
    const { start, end } = monthRange('2026-12');
    expect(start.toISOString()).toBe('2026-11-30T18:00:00.000Z');
    expect(end.toISOString()).toBe('2026-12-31T18:00:00.000Z');
  });
  it('current and previous month', () => {
    expect(currentMonth(new Date('2026-12-31T19:00:00Z'))).toBe('2027-01');
    expect(previousMonth('2027-01')).toBe('2026-12');
  });
  it('weeks start on Monday in Dhaka time', () => {
    // 2026-12-02 is a Wednesday
    expect(localDate(weekFloor(new Date('2026-12-02T10:00:00Z')))).toBe('2026-11-30');
    expect(localDate(weekCeil(new Date('2026-12-02T10:00:00Z')))).toBe('2026-12-07');
    const monday = weekFloor(new Date('2026-12-02T10:00:00Z'));
    expect(weekCeil(monday).getTime()).toBe(monday.getTime());
  });
});
