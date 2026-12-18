import { describe, expect, it } from 'vitest';
import { offeringScopeApproved } from './doctor-offering-permission.js';

describe('doctor offering permission', () => {
  it('requires all explicitly targeted species to remain approved', () => {
    expect(offeringScopeApproved(['pet', 'cat'], ['pet', 'cat'])).toBe(true);
    expect(offeringScopeApproved(['pet', 'cat', 'dog'], ['pet', 'cat'])).toBe(false);
    expect(offeringScopeApproved(['pet'], ['pet', 'cat'])).toBe(false);
    expect(offeringScopeApproved(['cat'], ['pet', 'cat'])).toBe(false);
    expect(offeringScopeApproved([], ['cattle_goat'])).toBe(false);
  });
  it('allows only approved known farm tracks', () => {
    expect(offeringScopeApproved(['cattle_goat'], ['cattle_goat'])).toBe(true);
    expect(offeringScopeApproved(['unknown'], ['unknown'])).toBe(false);
  });
});
