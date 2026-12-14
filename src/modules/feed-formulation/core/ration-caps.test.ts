import { describe, expect, it } from 'vitest';
import { DEFAULT_RATION_POLICY, validateRationPolicy } from './requirement.js';

describe('feed kg caps and grass-first pairing in the ration policy', () => {
  it('are part of the default policy and validated', () => {
    expect(DEFAULT_RATION_POLICY.feedKgCapPer100kgBw.molasses).toBeLessThan(DEFAULT_RATION_POLICY.feedKgCapPer100kgBw.energy);
    expect(DEFAULT_RATION_POLICY.roughagePairShare.dryMax).toBeLessThan(0.7);
    expect(validateRationPolicy(DEFAULT_RATION_POLICY)).toEqual([]);
    expect(validateRationPolicy({ ...DEFAULT_RATION_POLICY, roughagePairShare: { dryMin: 0.6, dryMax: 0.4 } }).length).toBeGreaterThan(0);
    expect(validateRationPolicy({ ...DEFAULT_RATION_POLICY, feedKgCapPer100kgBw: { ...DEFAULT_RATION_POLICY.feedKgCapPer100kgBw, energy: 9 } }).length).toBeGreaterThan(0);
  });
});
