import { describe, expect, it } from 'vitest';
import { DEFAULT_RATION_POLICY, DRAFT_COEFFICIENTS, completeCoefficients, completeRationPolicy, computeRequirement, validateCoefficients, validateRationPolicy } from './requirement.js';
import { buildRationSet, concentrateKgGuide } from './rations.js';

const animal = { purpose: 'DAIRY', breedGroup: 'CROSSBRED', bodyWeightKg: 380, milkKgPerDay: 8, milkFatPercent: 4 } as never;

describe('ration policy in the requirement set', () => {
  it('default set is valid and an old set without a policy is filled from the default', () => {
    expect(validateCoefficients(DRAFT_COEFFICIENTS)).toEqual([]);
    const { rationPolicy: _drop, ...old } = DRAFT_COEFFICIENTS;
    const filled = completeCoefficients(old as never);
    expect(filled.rationPolicy).toEqual(DEFAULT_RATION_POLICY);
  });
  it('partial policy keeps given numbers and fills the rest', () => {
    const p = completeRationPolicy({ tierMargin: { ECONOMY: 1, BALANCED: 1.1 } as never });
    expect(p.tierMargin.BALANCED).toBe(1.1);
    expect(p.tierMargin.HIGH).toBe(DEFAULT_RATION_POLICY.tierMargin.HIGH);
  });
  it('rejects nonsense', () => {
    const bad = { ...DEFAULT_RATION_POLICY, tierMargin: { ECONOMY: 1.2, BALANCED: 1.1, HIGH: 1.0 }, preferredDiscount: 0 };
    const problems = validateRationPolicy(bad);
    expect(problems.some((x) => x.includes('tierMargin'))).toBe(true);
    expect(problems.some((x) => x.includes('preferredDiscount'))).toBe(true);
    expect(validateCoefficients({ ...DRAFT_COEFFICIENTS, rationPolicy: bad })).not.toEqual([]);
  });
  it('the requirement carries the set policy and the kg guide follows it', () => {
    const c = { ...DRAFT_COEFFICIENTS, rationPolicy: { ...DEFAULT_RATION_POLICY, dairyConcentrate: { base: 2, perKgMilk: { ECONOMY: 0.3, BALANCED: 0.4, HIGH: 0.5 } } } };
    const r = computeRequirement(animal, c).requirement;
    expect(r.policy?.dairyConcentrate.base).toBe(2);
    expect(concentrateKgGuide('ECONOMY', 'DAIRY', r)).toBeCloseTo(2 + 0.3 * 8, 6);
    const d = computeRequirement(animal, DRAFT_COEFFICIENTS).requirement;
    expect(concentrateKgGuide('HIGH', 'DAIRY', d)).toBeCloseTo(1 + 0.65 * 8, 6);
  });
  it('tier margins come from the set', () => {
    const c = { ...DRAFT_COEFFICIENTS, rationPolicy: { ...DEFAULT_RATION_POLICY, tierMargin: { ECONOMY: 1.0, BALANCED: 1.05, HIGH: 1.1 } } };
    expect(computeRequirement(animal, c).requirement.policy?.tierMargin.HIGH).toBe(1.1);
    expect(typeof buildRationSet).toBe('function');
  });
});
