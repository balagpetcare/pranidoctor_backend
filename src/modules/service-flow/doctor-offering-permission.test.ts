import { describe, expect, it } from 'vitest';
import { offeringScopeApproved } from './doctor-offering-permission.js';

describe('doctor offering permission', () => {
  it('requires all explicitly targeted species to remain approved', () => {
    expect(offeringScopeApproved(['pet', 'cat'], ['pet', 'cat'])).toBe(true);
    expect(offeringScopeApproved(['pet', 'cat', 'dog'], ['pet', 'cat'])).toBe(false);
    expect(offeringScopeApproved(['pet'], ['pet', 'cat'])).toBe(false);
    // A single-species gig is complete on its own once the doctor holds that exact species.
    expect(offeringScopeApproved(['cat'], ['pet', 'cat'])).toBe(true);
    expect(offeringScopeApproved(['cat'], ['cat'])).toBe(false);
    expect(offeringScopeApproved(['dog'], ['pet', 'cat'])).toBe(false);
    expect(offeringScopeApproved(['bird_scarlet_macaw'], ['pet', 'bird_scarlet_macaw'])).toBe(true);
    expect(offeringScopeApproved(['bird_scarlet_macaw'], ['pet', 'bird_cockatiel'])).toBe(false);
    expect(offeringScopeApproved(['cow'], ['cattle_goat'])).toBe(true);
    expect(offeringScopeApproved(['cow'], ['poultry_duck'])).toBe(false);
    expect(offeringScopeApproved([], ['cattle_goat'])).toBe(false);
  });
  it('allows only approved known farm tracks', () => {
    expect(offeringScopeApproved(['cattle_goat'], ['cattle_goat'])).toBe(true);
    expect(offeringScopeApproved(['unknown'], ['unknown'])).toBe(false);
  });
});
