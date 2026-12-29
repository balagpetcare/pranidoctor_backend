import { describe, expect, it } from 'vitest';
import { BIRD_SPECIES, BIRD_SPECIES_CODES, birdDiscoveryChoices } from './bird-species.catalog.js';
import { canTreat, competencyKeys, offeringCoversSpecies, speciesGroup } from './policy.rules.js';
import { discoverableDoctorOffering } from './doctor-discovery.rules.js';
import { offeringScopeApproved } from './doctor-offering-permission.js';
import { emergencyCoverage, emergencyScopeCount } from './doctor-emergency-review.rules.js';
import { approvedPetSpecies, decidePetReview, readPetReviews, submitPetReviews } from '../partner-auth/pet-review.rules.js';
import { catalogUsable, offeringSpeciesFromCatalog } from '../partner-auth/partner-services.rules.js';

describe('named bird species', () => {
  it('provides unique stable codes, names and artwork keys', () => {
    expect(new Set(BIRD_SPECIES_CODES).size).toBe(BIRD_SPECIES.length);
    expect(birdDiscoveryChoices.every(b => b.labelBn && b.labelEn && b.scientificName && b.imageKey === b.code)).toBe(true);
    expect(birdDiscoveryChoices.find(b => b.code === 'bird_blue_gold_macaw')?.aliases).toContain('Macaw');
  });

  it('requires the exact approved species even for a general bird service', () => {
    const macaw = 'bird_blue_gold_macaw';
    const pigeon = 'bird_rock_pigeon';
    expect(speciesGroup(macaw)).toBe('pet');
    expect(competencyKeys(macaw)).toEqual(['pet', macaw]);
    expect(canTreat(['pet', 'bird'], macaw)).toBe(false);
    expect(canTreat(['pet', macaw], pigeon)).toBe(false);
    // The generic placeholder ['pet','bird'] is a pre-split row and no longer discoverable.
    expect(discoverableDoctorOffering(macaw, ['pet', 'bird'], ['pet', macaw])).toBe(false);
    expect(discoverableDoctorOffering(macaw, ['pet', 'bird'], ['pet', pigeon])).toBe(false);
    // After the doctor splits it, the fine-grained row matches exactly.
    expect(discoverableDoctorOffering(macaw, [macaw], ['pet', macaw])).toBe(true);
    expect(discoverableDoctorOffering(macaw, ['pet', macaw], ['pet', macaw])).toBe(true);
    expect(offeringCoversSpecies(['pet', 'bird', pigeon], macaw)).toBe(false);
    expect(offeringScopeApproved(['pet', 'bird'], ['pet', macaw])).toBe(true);
    expect(offeringScopeApproved(['pet', pigeon], ['pet', macaw])).toBe(false);
  });

  it('maps general bird catalog services to the doctor’s approved birds', () => {
    const item = { providerKinds: ['DOCTOR'], species: ['pet', 'bird'], isActive: true,
      minPriceBdt: null, maxPriceBdt: null };
    expect(catalogUsable(item, 'DOCTOR', ['pet', 'bird_blue_gold_macaw'])).toBe(true);
    expect(offeringSpeciesFromCatalog(item, ['pet', 'bird_blue_gold_macaw']))
      .toEqual(['pet', 'bird_blue_gold_macaw']);
  });

  it('keeps application decisions separate and does not expand legacy approval', () => {
    const evidence = { practiceName: 'Clinic', practiceType: 'CLINIC', practiceAddress: 'Dhaka',
      practiceLicenseNo: null, yearsPracticing: 2, monthlyCases: 3, experienceSummary: 'Species experience' };
    const first = submitPetReviews({}, ['bird_blue_gold_macaw'], evidence, '2026-12-18T00:00:00Z');
    if (!first.ok) throw new Error(first.message);
    const approved = decidePetReview(first.reviews, 'bird_blue_gold_macaw', 'approve', undefined, '2026-12-18T00:00:00Z');
    if (!approved.ok) throw new Error(approved.message);
    const next = submitPetReviews(approved.reviews, ['bird_rock_pigeon'], evidence, '2026-12-18T00:00:00Z');
    if (!next.ok) throw new Error(next.message);
    expect(approvedPetSpecies(readPetReviews(next.reviews))).toEqual(['bird_blue_gold_macaw']);
    expect(canTreat(['pet', 'bird'], 'bird_blue_gold_macaw')).toBe(false);
  });

  it('requires separate emergency approval while counting birds as one group', () => {
    const practice = ['pet', 'bird_blue_gold_macaw', 'bird_rock_pigeon', 'cat'];
    const review = { status: 'APPROVED', approvedScopes: ['bird_blue_gold_macaw', 'bird_rock_pigeon', 'cat'] };
    expect(emergencyScopeCount(review.approvedScopes)).toBe(2);
    expect(emergencyCoverage(practice, review, 2, 'bird_blue_gold_macaw').eligible).toBe(true);
    expect(emergencyCoverage(practice, { ...review, approvedScopes: ['bird_rock_pigeon', 'cat'] }, 2,
      'bird_blue_gold_macaw').eligible).toBe(false);
  });
});
