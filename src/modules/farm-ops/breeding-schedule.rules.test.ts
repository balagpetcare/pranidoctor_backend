import { describe, expect, it } from 'vitest';
import { breedingDates, CALVING_SOON_DAYS, ruleFor } from './breeding-schedule.rules.js';

const base = { breedCode: 'RED_CHITTAGONG', ageMonths: 20, pregnant: null, conceptionDate: null, lastInseminationDate: null } as const;

describe('breedingDates', () => {
  it('works out calving and dry-off only from a recorded conception date', () => {
    const d = breedingDates({ ...base, pregnant: true, conceptionDate: '2026-01-01' }, '2026-09-01');
    expect(d.expectedCalvingDate).toBe('2026-10-08'); // +280 days
    expect(d.dryOffDate).toBe('2026-08-09');
    expect(d.daysToCalving).toBe(37);
    expect(d.rulesStatus).toBe('DRAFT');
    expect(breedingDates({ ...base, pregnant: true, conceptionDate: null }, '2026-09-01').expectedCalvingDate).toBeNull();
  });
  it('asks for a pregnancy check 60 days after an insemination until pregnancy is confirmed', () => {
    const f = { ...base, lastInseminationDate: '2026-01-01' };
    expect(breedingDates(f, '2026-03-01').pregnancyCheckDue).toBe(false);
    expect(breedingDates(f, '2026-03-02').pregnancyCheckDue).toBe(true);
    expect(breedingDates({ ...f, pregnant: true, conceptionDate: '2026-01-01' }, '2026-03-02').pregnancyCheckDue).toBe(false);
  });
  it('says nothing about breeding age when the breed has no figure', () => {
    expect(breedingDates({ ...base, breedCode: 'HOLSTEIN_CROSS', ageMonths: 40 }, '2026-01-01').breedingAgeReached).toBeNull();
    expect(breedingDates({ ...base, breedCode: null, ageMonths: 40 }, '2026-01-01').breedingAgeReached).toBeNull();
  });
  it('flags a heifer old enough for the breed, but not one that is pregnant or has calved', () => {
    expect(breedingDates({ ...base, ageMonths: 33 }, '2026-01-01').breedingAgeReached).toBe(true);
    expect(breedingDates({ ...base, ageMonths: 20 }, '2026-01-01').breedingAgeReached).toBe(false);
    expect(breedingDates({ ...base, ageMonths: 40, hasCalved: true }, '2026-01-01').breedingAgeReached).toBeNull();
  });
  it('keeps the sources with every rule', () => {
    expect(ruleFor('RED_CHITTAGONG').source).toContain('BLRI');
    expect(CALVING_SOON_DAYS).toBe(30);
  });
});
