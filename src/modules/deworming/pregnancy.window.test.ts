import { describe, expect, it } from 'vitest';

import { NEW_ANIMAL_WAIT_DAYS, conceptionFromMonth, pregnancyWindow } from './pregnancy.window.js';

describe('pregnancyWindow', () => {
  it('closes the first 45 days and says when it reopens', () => {
    const w = pregnancyWindow('2026-10-01', 'CATTLE', '2026-11-01');
    expect(w).toMatchObject({ open: false, reason: 'EARLY', resumeOnKey: '2026-11-15' });
  });
  it('opens on day 45 and closes 45 days before the due date (cattle 283 d)', () => {
    expect(pregnancyWindow('2026-01-01', 'CATTLE', '2026-02-15').open).toBe(true); // day 45
    expect(pregnancyWindow('2026-01-01', 'CATTLE', '2026-08-15').open).toBe(true); // day 226
    expect(pregnancyWindow('2026-01-01', 'CATTLE', '2026-08-30')).toMatchObject({ open: false, reason: 'LATE' }); // day 241 ≥ 283-45
  });
  it('is closed when the date is unknown or the species has no gestation length', () => {
    expect(pregnancyWindow(null, 'CATTLE', '2026-11-01')).toMatchObject({ open: false, reason: 'DATE_UNKNOWN' });
    expect(pregnancyWindow('2026-01-01', 'DOG', '2026-03-01')).toMatchObject({ open: false, reason: 'DATE_UNKNOWN' });
  });
  it('stays closed after the due date until the owner updates', () => {
    expect(pregnancyWindow('2026-01-01', 'GOAT', '2026-08-01')).toMatchObject({ open: false, reason: 'PAST_DUE' });
  });
  it('estimates conception from the month of pregnancy', () => {
    expect(conceptionFromMonth(1, '2026-11-30')).toBe('2026-11-15');
    expect(conceptionFromMonth(11, '2026-11-30')).toBeNull();
  });
  it('new animals wait at least 3 days', () => {
    expect(NEW_ANIMAL_WAIT_DAYS).toBe(3);
  });
});
