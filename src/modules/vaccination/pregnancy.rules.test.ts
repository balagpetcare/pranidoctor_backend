import { describe, expect, it } from 'vitest';

import { PREGNANCY_ANSWER_FRESH_DAYS, freshPregnancy } from './pregnancy.rules.js';

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

describe('freshPregnancy', () => {
  const now = day('2026-11-15');
  it('unanswered is unknown, never "not pregnant"', () => {
    expect(freshPregnancy(null, now)).toBeNull();
    expect(freshPregnancy({ pregnancyState: null, pregnancyAnsweredOn: null }, now)).toBeNull();
    expect(freshPregnancy({ pregnancyState: 'PREGNANT', pregnancyAnsweredOn: null }, now)).toBeNull();
  });
  it('a recent answer is used as given', () => {
    expect(freshPregnancy({ pregnancyState: 'PREGNANT', pregnancyAnsweredOn: day('2026-11-01') }, now)).toBe('PREGNANT');
    expect(freshPregnancy({ pregnancyState: 'NOT_PREGNANT', pregnancyAnsweredOn: day('2026-11-15') }, now)).toBe('NOT_PREGNANT');
  });
  it('an old answer (either way) goes back to unknown', () => {
    const old = new Date(now.getTime() - (PREGNANCY_ANSWER_FRESH_DAYS + 1) * 86_400_000);
    expect(freshPregnancy({ pregnancyState: 'NOT_PREGNANT', pregnancyAnsweredOn: old }, now)).toBeNull();
    expect(freshPregnancy({ pregnancyState: 'PREGNANT', pregnancyAnsweredOn: old }, now)).toBeNull();
  });
  it('ignores unexpected stored values', () => {
    expect(freshPregnancy({ pregnancyState: 'MAYBE', pregnancyAnsweredOn: day('2026-11-15') }, now)).toBeNull();
  });
});
