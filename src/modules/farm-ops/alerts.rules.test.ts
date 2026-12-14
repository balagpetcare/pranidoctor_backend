import { describe, expect, it } from 'vitest';
import { buildAlerts, dhakaHour, type AlertFacts } from './alerts.rules.js';

const base: AlertFacts = { role: 'OWNER', hour: 9, overdueTasks: 0, pendingRequests: 0, hasMilkingAnimals: true, milkLoggedToday: true, healthReportsToday: 0, dayClosed: true, unpaidLastMonth: 0 };

describe('buildAlerts', () => {
  it('is quiet when all is well', () => expect(buildAlerts(base)).toEqual([]));
  it('reminds about milk only after the reminder hour and only with milking animals', () => {
    expect(buildAlerts({ ...base, milkLoggedToday: false, hour: 9 })).toEqual([]);
    expect(buildAlerts({ ...base, milkLoggedToday: false, hour: 12 }).map((a) => a.code)).toEqual(['MILK_MISSING']);
    expect(buildAlerts({ ...base, milkLoggedToday: false, hour: 12, hasMilkingAnimals: false })).toEqual([]);
  });
  it('shows approvals and money items to the right roles only', () => {
    expect(buildAlerts({ ...base, pendingRequests: 2 }).map((a) => a.code)).toContain('PENDING_REQUESTS');
    expect(buildAlerts({ ...base, role: 'MANAGER', pendingRequests: 2 })).toEqual([]);
    expect(buildAlerts({ ...base, role: 'WORKER', unpaidLastMonth: 3, dayClosed: false, hour: 21 })).toEqual([]);
    expect(buildAlerts({ ...base, role: 'MANAGER', unpaidLastMonth: 3 }).map((a) => a.code)).toEqual(['SALARY_DUE']);
  });
  it('asks to close the day in the evening', () => {
    expect(buildAlerts({ ...base, dayClosed: false, hour: 21 }).map((a) => a.code)).toEqual(['DAY_NOT_CLOSED']);
  });
  it('computes the Dhaka hour', () => expect(dhakaHour(new Date('2026-12-01T20:30:00Z'))).toBe(2));
});
