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
    expect(discoverableDoctorOffering('cow', ['cattle_goat'], ['cattle_goat'])).toBe(false);
    expect(discoverableDoctorOffering('hen', ['poultry_duck'], ['cattle_goat'])).toBe(false);
  });
  it('rejects legacy group rows but keeps fine-grained mixed rows', () => {
    // Pure group codes: always rejected.
    expect(discoverableDoctorOffering('cow', ['cattle_goat'], ['cattle_goat'])).toBe(false);
    expect(discoverableDoctorOffering('hen', ['poultry_duck'], ['poultry_duck'])).toBe(false);
    expect(discoverableDoctorOffering('cat', ['pet'], ['pet', 'cat'])).toBe(false);
    // Generic bird placeholder without a fine-grained member: rejected too.
    expect(discoverableDoctorOffering('cat', ['pet', 'bird'], ['pet', 'cat'])).toBe(false);
    // Fine-grained rows keep their group key and stay discoverable.
    expect(discoverableDoctorOffering('cat', ['pet', 'cat'], ['pet', 'cat'])).toBe(true);
    expect(discoverableDoctorOffering('dog', ['pet', 'cat'], ['pet', 'cat'])).toBe(false);
  });
});
