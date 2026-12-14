import { describe, expect, it } from 'vitest';
import { ageDaysFromBirth, computePreWeaning, DRAFT_COEFFICIENTS, estimateCalfWeightKg, isMilkCalf, MILK_CALF_UNDER_KG } from './index.js';

describe('milk calf rule', () => {
  it('under 3 months is a milk calf, whatever the weight', () => {
    expect(isMilkCalf({ ageDays: 60, weightKg: 90 })).toBe(true);
    expect(isMilkCalf({ ageDays: 89, weightKg: null })).toBe(true);
  });
  it('a light calf is a milk calf whatever its age', () => {
    expect(isMilkCalf({ ageDays: 200, weightKg: MILK_CALF_UNDER_KG - 1 })).toBe(true);
    expect(isMilkCalf({ ageDays: null, weightKg: 60 })).toBe(true);
  });
  it('a 3-month calf of 75 kg or more goes to the dry-feed group', () => {
    expect(isMilkCalf({ ageDays: 100, weightKg: 80 })).toBe(false);
    expect(isMilkCalf({ ageDays: 130, weightKg: 130 })).toBe(false);
  });
  it('nothing known → not decided as a milk calf', () => {
    expect(isMilkCalf({ ageDays: null, weightKg: null })).toBe(false);
    expect(isMilkCalf({ ageDays: 200, weightKg: null })).toBe(false);
  });
  it('age from birth date', () => {
    const now = new Date('2026-12-03T00:00:00Z');
    expect(ageDaysFromBirth(new Date('2026-09-04T00:00:00Z'), now)).toBe(90);
    expect(ageDaysFromBirth(null, now)).toBeNull();
    expect(ageDaysFromBirth(new Date('2027-01-01T00:00:00Z'), now)).toBe(0);
  });
  it('weight estimate stays inside what the milk plan accepts', () => {
    expect(estimateCalfWeightKg(0)).toBe(25);
    expect(estimateCalfWeightKg(60)).toBe(49);
    expect(estimateCalfWeightKg(5000)).toBe(150);
  });
  it('the milk plan accepts a milk calf and gives milk, starter and a weaning day', () => {
    const p = computePreWeaning({ ageDays: 60, bodyWeightKg: estimateCalfWeightKg(60) }, DRAFT_COEFFICIENTS);
    expect(p.milk.litersPerDay).toBeGreaterThan(0);
    expect(p.starter.asFedKgPerDay).toBeGreaterThan(0);
    expect(p.weaning.usualDay).toBeGreaterThan(p.weaning.earliestDay - 1);
  });
});
