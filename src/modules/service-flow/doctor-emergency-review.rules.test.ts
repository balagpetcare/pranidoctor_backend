import { describe, expect, it } from 'vitest';
import { emergencyCoverage, validEmergencyScopes } from './doctor-emergency-review.rules.js';

const practice = ['cattle_goat', 'poultry_duck', 'cat', 'dog', 'rabbit', 'bird', 'reptile', 'other_pet'];
const review = { status: 'APPROVED', approvedScopes: practice.slice(0, 6) };

describe('emergency coverage', () => {
  it('requires separate approval, minimum breadth and the requested species', () => {
    expect(emergencyCoverage(practice, null, 6, 'cat').eligible).toBe(false);
    expect(emergencyCoverage(practice, review, 6, 'cat')).toMatchObject({ eligible: true, count: 6, total: 8 });
    expect(emergencyCoverage(practice, review, 6, 'reptile').eligible).toBe(false);
    expect(emergencyCoverage(practice, review, 7, 'cat').eligible).toBe(false);
    expect(emergencyCoverage(practice, { ...review, status: 'REJECTED' }, 6, 'cat').eligible).toBe(false);
  });
  it('drops revoked practice scopes and never expands other pets into named species', () => {
    expect(emergencyCoverage(practice.filter(s => s !== 'cat'), review, 6, 'cat'))
      .toMatchObject({ eligible: false, count: 5 });
    expect(emergencyCoverage(['other_pet'], { status: 'APPROVED', approvedScopes: ['other_pet'] }, 1, 'rabbit').eligible).toBe(false);
    expect(validEmergencyScopes(['cat', 'cat', 'unknown'])).toEqual(['cat']);
  });
});
