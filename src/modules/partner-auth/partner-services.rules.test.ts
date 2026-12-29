import { describe, expect, it } from 'vitest';

import {
  allowedSpeciesFor,
  catalogUsable,
  checkFees,
  checkPrice,
  customSpeciesAllowed,
  groupMembersSpecies,
  isGroupCode,
  splitSpeciesProposal,
} from './partner-services.rules.js';

const petItem = {
  providerKinds: ['DOCTOR'],
  species: ['pet'],
  minPriceBdt: 1000,
  maxPriceBdt: 5000,
  isActive: true,
};
const fieldItem = {
  providerKinds: ['DOCTOR', 'AI_TECHNICIAN', 'HEALTH_WORKER'],
  species: ['cattle_goat', 'poultry_duck'],
  minPriceBdt: null,
  maxPriceBdt: null,
  isActive: true,
};

describe('partner services rules', () => {
  it('doctors follow approved tracks only', () => {
    const doc = allowedSpeciesFor('DOCTOR', ['cattle_goat']);
    expect(catalogUsable(petItem, 'DOCTOR', doc)).toBe(false);
    expect(catalogUsable(petItem, 'DOCTOR', allowedSpeciesFor('DOCTOR', ['cattle_goat', 'pet']))).toBe(true);
    expect(catalogUsable(fieldItem, 'DOCTOR', doc)).toBe(true);
  });
  it('lower roles only get what their role covers', () => {
    expect(catalogUsable(petItem, 'AI_TECHNICIAN', allowedSpeciesFor('AI_TECHNICIAN', []))).toBe(false);
    expect(catalogUsable(fieldItem, 'HEALTH_WORKER', allowedSpeciesFor('HEALTH_WORKER', []))).toBe(true);
    expect(catalogUsable({ ...fieldItem, isActive: false }, 'DOCTOR', ['cattle_goat'])).toBe(false);
  });
  it('checks price bounds and custom species', () => {
    expect(checkPrice(petItem, 999).ok).toBe(false);
    expect(checkPrice(petItem, 3000).ok).toBe(true);
    expect(checkPrice(petItem, 5001).ok).toBe(false);
    expect(customSpeciesAllowed(['pet'], ['cattle_goat']).ok).toBe(false);
    expect(customSpeciesAllowed([], ['pet']).ok).toBe(false);
    expect(customSpeciesAllowed(['pet'], ['pet']).ok).toBe(true);
  });
  it('checks price bounds but never requires a profile fee for a channel', () => {
    // Fees live on offerings only; enabling a channel never requires a profile fee.
    expect(checkFees({}, { acceptsOnlineConsultation: true }).ok).toBe(true);
    expect(checkFees({}, { acceptsOnlineConsultation: true, onlineFeeBdt: 300 }).ok).toBe(true);
    expect(checkFees({}, { acceptsEmergency: true }).ok).toBe(true);
    expect(checkFees({ onlineFeeBdt: 300, acceptsOnlineConsultation: true }, { onlineFeeBdt: 0 }).ok).toBe(true);
    expect(checkFees({}, { visitFeeBdt: 999999 }).ok).toBe(false);
  });
});

describe('pet services aimed at specific pet species', () => {
  const catItem = { ...petItem, species: ['pet', 'cat'] };
  const catDogItem = { ...petItem, species: ['pet', 'cat', 'dog'] };
  it('needs the doctor approved for every targeted pet species', () => {
    const catDoctor = allowedSpeciesFor('DOCTOR', ['pet', 'cat']);
    const dogDoctor = allowedSpeciesFor('DOCTOR', ['pet', 'dog']);
    expect(catalogUsable(catItem, 'DOCTOR', catDoctor)).toBe(true);
    expect(catalogUsable(catItem, 'DOCTOR', dogDoctor)).toBe(false);
    expect(catalogUsable(catDogItem, 'DOCTOR', catDoctor)).toBe(false);
    expect(catalogUsable(catDogItem, 'DOCTOR', allowedSpeciesFor('DOCTOR', ['pet', 'cat', 'dog']))).toBe(true);
  });
  it('keeps general pet services (no species) usable by any pet-track doctor', () => {
    expect(catalogUsable(petItem, 'DOCTOR', allowedSpeciesFor('DOCTOR', ['pet', 'bird']))).toBe(true);
  });
});

describe('group-code offering species split', () => {
  it('recognises legacy group codes and expands their members', () => {
    expect(isGroupCode('cattle_goat')).toBe(true);
    expect(isGroupCode('poultry_duck')).toBe(true);
    expect(isGroupCode('pet')).toBe(true);
    expect(isGroupCode('cow')).toBe(false);
    expect(isGroupCode('hen')).toBe(false);
    expect(groupMembersSpecies('cattle_goat')).toEqual(['cow', 'goat']);
    expect(groupMembersSpecies('poultry_duck')).toEqual(['hen', 'duck']);
    expect(groupMembersSpecies('pet')).toContain('cat');
    expect(groupMembersSpecies('pet')).toContain('dog');
    expect(groupMembersSpecies('pet')).toContain('bird');
  });
  it('proposes only the intersection of group members with approved species (no guessing)', () => {
    expect(splitSpeciesProposal('cattle_goat', [])).toEqual([]);
    expect(splitSpeciesProposal('cattle_goat', ['cow'])).toEqual(['cow']);
    expect(splitSpeciesProposal('cattle_goat', ['goat', 'cow', 'hen'])).toEqual(['cow', 'goat']);
    expect(splitSpeciesProposal('cattle_goat', ['hen', 'duck'])).toEqual([]);
    expect(splitSpeciesProposal('pet', ['cat'])).toEqual(['cat']);
    expect(splitSpeciesProposal('pet', ['cat', 'dog', 'cow'])).toEqual(['cat', 'dog']);
    expect(splitSpeciesProposal('pet', ['cow', 'goat'])).toEqual([]);
  });
});
