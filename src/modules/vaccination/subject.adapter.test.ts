import { describe, expect, it } from 'vitest';

import { fromAnimalProfile, fromFlock, fromLivestock, normalizeSex } from './subject.adapter.js';

const NOW = new Date('2026-11-09T06:00:00Z'); // 2026-11-09 Dhaka

const livestock = (over: Record<string, unknown> = {}) => ({
  id: 'l1',
  customerId: 'c1',
  species: 'COW',
  gender: 'FEMALE',
  purpose: 'DAIRY',
  dateOfBirth: new Date('2024-11-09T00:00:00Z'),
  purchaseDate: null,
  pregnancyStatus: 'NOT_PREGNANT',
  ...over,
});

describe('normalizeSex', () => {
  it('maps known values and never guesses', () => {
    expect(normalizeSex('MALE')).toBe('MALE');
    expect(normalizeSex(null, 'female')).toBe('FEMALE');
    expect(normalizeSex('UNKNOWN')).toBe('UNKNOWN');
    expect(normalizeSex('OTHER')).toBe('UNKNOWN');
    expect(normalizeSex(undefined, '')).toBe('UNKNOWN');
  });
});

describe('fromLivestock', () => {
  it('resolves dairy cattle and computes age in days', () => {
    const s = fromLivestock(livestock(), NOW);
    expect(s).toMatchObject({ speciesCode: 'CATTLE', groupCode: 'CATTLE_DAIRY', groupResolution: 'RESOLVED', ageDays: 730, sex: 'FEMALE' });
  });
  it('maps meat purpose to beef/fattening', () => {
    expect(fromLivestock(livestock({ purpose: 'MEAT' }), NOW).groupCode).toBe('CATTLE_BEEF_FATTENING');
  });
  it('never auto-picks a group for ambiguous purpose, and never auto-picks qurbani', () => {
    for (const purpose of ['MIXED', 'BREEDING', null, 'OTHER']) {
      const s = fromLivestock(livestock({ purpose }), NOW);
      expect(s).toMatchObject({ groupCode: null, groupResolution: 'NEEDS_SELECTION' });
    }
  });
  it('unknown DOB stays unknown (not 0) and records the purchase day', () => {
    const s = fromLivestock(livestock({ dateOfBirth: null, purchaseDate: new Date('2026-10-01T00:00:00Z') }), NOW);
    expect(s.ageDays).toBeNull();
    expect(s.ageSource).toBe('UNKNOWN');
    expect(s.trackingStartKey).toBe('2026-10-01');
    expect(s.issues).toContain('DOB_MISSING');
  });
  it('future DOB is flagged, not used', () => {
    const s = fromLivestock(livestock({ dateOfBirth: new Date('2027-01-01T00:00:00Z') }), NOW);
    expect(s.ageDays).toBeNull();
    expect(s.issues).toContain('DOB_IN_FUTURE');
  });
  it('species with no configured group are schedule-unavailable', () => {
    expect(fromLivestock(livestock({ species: 'HORSE' }), NOW)).toMatchObject({ groupResolution: 'SCHEDULE_UNAVAILABLE', groupCode: null });
    expect(fromLivestock(livestock({ species: 'CUSTOM' }), NOW).issues).toContain('SPECIES_UNSUPPORTED');
  });
  it('goat and sheep resolve directly to their own groups', () => {
    expect(fromLivestock(livestock({ species: 'GOAT' }), NOW)).toMatchObject({ speciesCode: 'GOAT', groupCode: 'GOAT', groupResolution: 'RESOLVED' });
    expect(fromLivestock(livestock({ species: 'SHEEP' }), NOW)).toMatchObject({ speciesCode: 'SHEEP', groupCode: 'SHEEP', groupResolution: 'RESOLVED' });
  });
  it('poultry/ducks as single animals need a flock group', () => {
    expect(fromLivestock(livestock({ species: 'CHICKEN' }), NOW).groupResolution).toBe('NEEDS_SELECTION');
  });
  it('unknown pregnancy stays unknown', () => {
    expect(fromLivestock(livestock({ pregnancyStatus: null }), NOW).reproductiveState).toBe('UNKNOWN');
  });
});

describe('fromAnimalProfile', () => {
  const base = { id: 'a1', customerId: 'c1', animalType: 'DOG', gender: 'MALE', sex: null, dateOfBirth: new Date('2026-08-09T03:00:00Z'), pregnancyStatus: null };
  it('resolves dog and cat directly', () => {
    expect(fromAnimalProfile(base, NOW)).toMatchObject({ speciesCode: 'DOG', groupCode: 'DOG', ageDays: 92, sex: 'MALE' });
    expect(fromAnimalProfile({ ...base, animalType: 'CAT' }, NOW).groupCode).toBe('CAT');
  });
  it('cattle without purpose needs selection; poultry needs selection; OTHER unsupported', () => {
    expect(fromAnimalProfile({ ...base, animalType: 'CATTLE' }, NOW)).toMatchObject({ groupCode: null, groupResolution: 'NEEDS_SELECTION' });
    expect(fromAnimalProfile({ ...base, animalType: 'POULTRY' }, NOW).groupResolution).toBe('NEEDS_SELECTION');
    expect(fromAnimalProfile({ ...base, animalType: 'OTHER' }, NOW).groupResolution).toBe('SCHEDULE_UNAVAILABLE');
  });
  it('uses the Dhaka calendar day for instant dates', () => {
    // 2026-08-08T20:00Z is already 2026-08-09 in Dhaka
    expect(fromAnimalProfile({ ...base, dateOfBirth: new Date('2026-08-08T20:00:00Z') }, NOW).ageDays).toBe(92);
  });
});

describe('fromFlock', () => {
  it('chick age at placement + days since placement', () => {
    const s = fromFlock({ id: 'f1', customerId: 'c1', groupCode: 'CHICKEN_LAYER', speciesCode: 'CHICKEN', placementDate: new Date('2026-11-01T00:00:00Z'), ageAtPlacementDays: 3 }, NOW);
    expect(s).toMatchObject({ unit: 'FLOCK', groupResolution: 'RESOLVED', ageDays: 11, ageSource: 'FLOCK_PLACEMENT', trackingStartKey: '2026-11-01', sex: 'UNKNOWN' });
  });
  it('placement after today → unknown age + flag', () => {
    const s = fromFlock({ id: 'f1', customerId: 'c1', groupCode: 'DUCK_MEAT', speciesCode: 'DUCK', placementDate: new Date('2026-11-20T00:00:00Z'), ageAtPlacementDays: 3 }, NOW);
    expect(s.ageDays).toBeNull();
    expect(s.issues).toContain('PLACEMENT_AFTER_TODAY');
  });
});
