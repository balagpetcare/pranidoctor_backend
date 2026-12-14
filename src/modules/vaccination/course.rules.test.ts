import { describe, expect, it } from 'vitest';

import { projectCourse, type CourseRule } from './course.rules.js';

const fmd: CourseRule = { doses: [{ doseNo: 1, offsetDays: null, graceDays: 0 }, { doseNo: 2, offsetDays: 28, graceDays: 7 }], recurringIntervalDays: 180, recurringGraceDays: 14 };
const hs: CourseRule = { doses: [{ doseNo: 1, offsetDays: null, graceDays: 0 }], recurringIntervalDays: 365, recurringGraceDays: 30 };
const today = '2026-11-16';

describe('projectCourse', () => {
  it('after dose 1: dose 2, then the booster counted from dose 2, then repeat interval', () => {
    const c = projectCourse(fmd, { doseNo: 1, source: 'SCHEDULE', plannedOnKey: '2026-11-16' }, 300, today);
    expect(c.steps.map((s) => [s.kind, s.doseNo, s.dueOnKey])).toEqual([['DOSE', 2, '2026-12-14'], ['REPEAT', 3, '2027-06-12']]);
    expect(c.steps[0]?.windowEndKey).toBe('2026-12-21');
    expect(c.steps[1]?.windowEndKey).toBe('2027-06-26');
    expect(c.repeatEveryDays).toBe(180);
    expect(c.isRepeating).toBe(false);
  });
  it('gives the animal age on each due date', () => {
    const c = projectCourse(fmd, { doseNo: 1, source: 'SCHEDULE', plannedOnKey: '2026-11-16' }, 300, today);
    expect(c.steps[0]?.ageAtDueDays).toBe(328);
  });
  it('a single-dose vaccine goes straight to the booster', () => {
    const c = projectCourse(hs, { doseNo: 1, source: 'SCHEDULE', plannedOnKey: '2026-11-16' }, 400, today);
    expect(c.steps.map((s) => [s.kind, s.dueOnKey])).toEqual([['REPEAT', '2027-11-16']]);
  });
  it('when the item is already dose 2, only the booster follows', () => {
    const c = projectCourse(fmd, { doseNo: 2, source: 'SCHEDULE', plannedOnKey: '2026-12-14' }, 300, today);
    expect(c.steps.map((s) => [s.kind, s.doseNo])).toEqual([['REPEAT', 3]]);
  });
  it('when the item is a booster, the next booster is projected', () => {
    const c = projectCourse(fmd, { doseNo: 3, source: 'BOOSTER', plannedOnKey: '2027-06-12' }, 300, today);
    expect(c.isRepeating).toBe(true);
    expect(c.steps.map((s) => [s.kind, s.doseNo, s.dueOnKey])).toEqual([['REPEAT', 4, '2027-12-09']]);
  });
  it('no recurring interval: nothing after the last dose', () => {
    const c = projectCourse({ doses: hs.doses, recurringIntervalDays: null, recurringGraceDays: null }, { doseNo: 1, source: 'SCHEDULE', plannedOnKey: today }, 200, today);
    expect(c.steps).toEqual([]);
    expect(c.repeatEveryDays).toBeNull();
  });
  it('unknown age gives no age', () => {
    expect(projectCourse(hs, { doseNo: 1, source: 'SCHEDULE', plannedOnKey: today }, null, today).steps[0]?.ageAtDueDays).toBeNull();
  });
});
