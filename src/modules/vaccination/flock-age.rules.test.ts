import { describe, expect, it } from 'vitest';

import {
  addDays,
  computeFlockTiming,
  dayNumber,
  diffDays,
  keyFromDbDate,
  todayKey,
  validateFlockInput,
} from './flock-age.rules.js';

describe('date keys', () => {
  it('rejects impossible dates', () => {
    expect(dayNumber('2026-02-30')).toBeNull();
    expect(dayNumber('2026-13-01')).toBeNull();
    expect(dayNumber('26-11-01')).toBeNull();
    expect(dayNumber('2026-11-01')).not.toBeNull();
  });
  it('adds and diffs across month and leap boundaries', () => {
    expect(addDays('2026-11-01', -5)).toBe('2026-10-27');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2027-02-28', 1)).toBe('2027-03-01');
    expect(diffDays('2026-11-01', '2026-11-30')).toBe(29);
    expect(diffDays('2026-11-30', '2026-11-01')).toBe(-29);
  });
  it('uses the Dhaka calendar for "today"', () => {
    expect(todayKey(new Date('2026-11-08T17:59:00Z'))).toBe('2026-11-08');
    expect(todayKey(new Date('2026-11-08T18:00:00Z'))).toBe('2026-11-09');
  });
  it('reads @db.Date values as the UTC calendar date', () => {
    expect(keyFromDbDate(new Date('2026-11-09T00:00:00.000Z'))).toBe('2026-11-09');
  });
});

describe('computeFlockTiming', () => {
  it('chick age on placement day is the flock age that day', () => {
    const t = computeFlockTiming({ placementKey: '2026-11-01', ageAtPlacementDays: 3 }, '2026-11-01');
    expect(t).toMatchObject({ ageDays: 3, daysSincePlacement: 0, hatchKey: '2026-10-29' });
  });
  it('age grows one day per calendar day', () => {
    const t = computeFlockTiming({ placementKey: '2026-11-01', ageAtPlacementDays: 3 }, '2026-11-10');
    expect(t?.ageDays).toBe(12);
  });
  it('supports a day-old chick (age 0)', () => {
    const t = computeFlockTiming({ placementKey: '2026-11-01', ageAtPlacementDays: 0 }, '2026-11-02');
    expect(t).toMatchObject({ ageDays: 1, hatchKey: '2026-11-01' });
  });
  it('returns null before placement or for bad input', () => {
    expect(computeFlockTiming({ placementKey: '2026-11-05', ageAtPlacementDays: 3 }, '2026-11-04')).toBeNull();
    expect(computeFlockTiming({ placementKey: 'bad', ageAtPlacementDays: 3 }, '2026-11-04')).toBeNull();
    expect(computeFlockTiming({ placementKey: '2026-11-01', ageAtPlacementDays: -1 }, '2026-11-04')).toBeNull();
  });
});

describe('validateFlockInput', () => {
  const today = '2026-11-09';
  it('accepts a normal flock', () => {
    const r = validateFlockInput({ quantity: 500, placementDate: '2026-11-01', ageAtPlacementDays: 1 }, today);
    expect(r).toEqual({ ok: true, quantity: 500, placementKey: '2026-11-01', ageAtPlacementDays: 1 });
  });
  it('flags every bad field at once', () => {
    const r = validateFlockInput({ quantity: 0, placementDate: '2026-12-01', ageAtPlacementDays: -2 }, today);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.issues.map((i) => i.code).sort()).toEqual(['AGE_INVALID', 'PLACEMENT_DATE_FUTURE', 'QUANTITY_INVALID']);
  });
  it('rejects non-numbers and bad dates', () => {
    const r = validateFlockInput({ quantity: '500', placementDate: '2026-02-30', ageAtPlacementDays: 1.5 }, today);
    expect(r.ok).toBe(false);
  });
  it('allows placement today', () => {
    expect(validateFlockInput({ quantity: 1, placementDate: today, ageAtPlacementDays: 0 }, today).ok).toBe(true);
  });
});
