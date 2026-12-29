import { describe, expect, it } from 'vitest';
import {
  checkModeForType,
  isEmergencyMode,
  isRemoteMode,
  needsServiceArea,
  normalizeMode,
  normalizePetSpecies,
  petServiceAllowed,
  petSpeciesFromCategories,
  petSpeciesFromCategoryKey,
} from './service-modes.rules.js';

describe('checkModeForType', () => {
  it('lets only consultations be online or emergency calls', () => {
    expect(checkModeForType('CONSULTATION', 'ONLINE_CONSULTATION').ok).toBe(true);
    expect(checkModeForType('CONSULTATION', 'EMERGENCY_CALL').ok).toBe(true);
    for (const t of ['SURGERY', 'TREATMENT', 'VACCINATION', 'FIELD']) {
      expect(checkModeForType(t, 'ONLINE_CONSULTATION')).toMatchObject({ ok: false, code: 'MODE_NOT_ALLOWED' });
      expect(checkModeForType(t, 'EMERGENCY_CALL')).toMatchObject({ ok: false, code: 'MODE_NOT_ALLOWED' });
    }
  });
  it('allows home visits and never makes surgery an emergency home call', () => {
    for (const t of ['CONSULTATION', 'SURGERY', 'TREATMENT', 'VACCINATION']) {
      expect(checkModeForType(t, 'HOME_VISIT').ok).toBe(true);
      expect(checkModeForType(t, 'EMERGENCY_HOME').ok).toBe(t !== 'SURGERY');
    }
  });
  it('lets every on-site service happen at the clinic', () => {
    for (const t of ['CONSULTATION', 'SURGERY', 'TREATMENT', 'VACCINATION', 'DEWORMING']) {
      expect(checkModeForType(t, 'CLINIC_VISIT').ok).toBe(true);
    }
    expect(needsServiceArea('CLINIC_VISIT')).toBe(false);
    expect(isRemoteMode('CLINIC_VISIT')).toBe(false);
  });
  it('rejects retired modes for new services', () => {
    expect(checkModeForType('CONSULTATION', 'EMERGENCY')).toMatchObject({ ok: false, code: 'MODE_RETIRED' });
  });
  it('keeps field service for field-type services', () => {
    expect(checkModeForType('FIELD', 'FIELD_SERVICE').ok).toBe(true);
    expect(checkModeForType('SURGERY', 'FIELD_SERVICE').ok).toBe(false);
  });
});

describe('mode helpers', () => {
  it('maps legacy EMERGENCY to an emergency home call', () => {
    expect(normalizeMode('EMERGENCY')).toBe('EMERGENCY_HOME');
    expect(needsServiceArea('EMERGENCY')).toBe(true);
  });
  it('classifies remote and on-site modes', () => {
    expect(isRemoteMode('ONLINE_CONSULTATION')).toBe(true);
    expect(isRemoteMode('EMERGENCY_CALL')).toBe(true);
    expect(needsServiceArea('HOME_VISIT')).toBe(true);
    expect(needsServiceArea('ONLINE_CONSULTATION')).toBe(false);
    expect(isEmergencyMode('EMERGENCY_HOME')).toBe(true);
    expect(isEmergencyMode('HOME_VISIT')).toBe(false);
  });
});

describe('pet species', () => {
  it('normalizes, de-duplicates and drops unknown values', () => {
    expect(normalizePetSpecies(['dog', 'cat', 'dog', 'horse', 3])).toEqual(['cat', 'dog']);
    expect(normalizePetSpecies(null)).toEqual([]);
  });
  it('reads the pet species from a category key', () => {
    expect(petSpeciesFromCategoryKey('pet_cat')).toBe('cat');
    expect(petSpeciesFromCategoryKey('pet_rabbit')).toBe('rabbit');
    expect(petSpeciesFromCategoryKey('pet')).toBeNull();
    expect(petSpeciesFromCategoryKey('cattle')).toBeNull();
  });
  it('requires the doctor to be approved for every targeted pet species', () => {
    expect(petServiceAllowed(['cat'], ['cat', 'dog'])).toBe(true);
    expect(petServiceAllowed(['cat', 'bird'], ['cat', 'dog'])).toBe(false);
    expect(petServiceAllowed([], ['dog'])).toBe(true);
    expect(petServiceAllowed([], [])).toBe(false);
  });
});

describe('petSpeciesFromCategories', () => {
  const nodes = [
    { id: 'p', parentId: null, key: 'pet' },
    { id: 'c', parentId: 'p', key: 'pet_cat' },
    { id: 'd', parentId: 'p', key: 'pet_dog' },
    { id: 'c1', parentId: 'c', key: 'cat_kitten' },
    { id: 'k', parentId: null, key: 'cattle' },
  ];
  it('finds species from the node or an ancestor', () => {
    expect(petSpeciesFromCategories(['c', 'd'], nodes)).toEqual(['cat', 'dog']);
    expect(petSpeciesFromCategories(['c1'], nodes)).toEqual(['cat']);
  });
  it('is empty for the pet root or non-pet categories (general pet / other animals)', () => {
    expect(petSpeciesFromCategories(['p'], nodes)).toEqual([]);
    expect(petSpeciesFromCategories(['k'], nodes)).toEqual([]);
  });
});
