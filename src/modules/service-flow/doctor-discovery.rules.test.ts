import { describe, expect, it } from 'vitest';
import { discoverableDoctorOffering } from './doctor-discovery.rules.js';

describe('doctor discovery eligibility', () => {
  it('requires specific approved pet species and explicit offering scope', () => {
    expect(discoverableDoctorOffering('cat', ['pet', 'cat'], ['pet', 'cat'])).toBe(true);
    expect(discoverableDoctorOffering('dog', ['pet', 'dog'], ['pet', 'cat'])).toBe(false);
    expect(discoverableDoctorOffering('cat', ['pet'], ['pet', 'cat'])).toBe(false);
    expect(discoverableDoctorOffering('cat', ['pet', 'dog'], ['pet', 'cat'])).toBe(false);
  });
  it('maps farm species to their approved practice track', () => {
    expect(discoverableDoctorOffering('cow', ['cattle_goat'], ['cattle_goat'])).toBe(true);
    expect(discoverableDoctorOffering('hen', ['poultry_duck'], ['cattle_goat'])).toBe(false);
  });
});
