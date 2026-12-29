import { describe, expect, it } from 'vitest';
import { heatCycleUsable, validateHeatCycleSetting } from './heat-cycle.rules.js';

describe('heat cycle settings', () => {
  it('hides pending and incomplete settings from farmer use', () => {
    expect(heatCycleUsable({ speciesCode: 'CATTLE', breedFamilyCode: null, status: 'PENDING_REVIEW', avgCycleLengthDays: null, symptomChecklist: [] })).toBe(false);
    expect(heatCycleUsable({ speciesCode: 'CATTLE', breedFamilyCode: null, status: 'VERIFIED', avgCycleLengthDays: null, symptomChecklist: [{ code: 'x' }] })).toBe(false);
  });
  it('requires cycle length and checklist before verification', () => {
    expect(validateHeatCycleSetting({ status: 'VERIFIED', avgCycleLengthDays: null, symptomChecklist: [] })).toBe('VERIFIED_SETTING_INCOMPLETE');
    expect(validateHeatCycleSetting({ status: 'VERIFIED', avgCycleLengthDays: 21, symptomChecklist: [{ code: 'x' }] })).toBeNull();
  });
});
