import { describe, expect, it } from 'vitest';

import { asksReproductiveQuestions, fromAnimal, fromFlock, normalizeSex } from './subject.adapter.js';

const NOW = new Date('2026-11-09T06:00:00Z'); // 2026-11-09 Dhaka

const animal = (over: Record<string, unknown> = {}) => ({
  id: 'a1',
  customerId: 'c1',
  speciesCode: 'COW',
  farmSubType: 'CATTLE_DAIRY',
  sex: 'FEMALE',
  dateOfBirth: new Date('2024-11-09T00:00:00Z'),
  createdAt: new Date('2026-10-01T00:00:00Z'),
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

describe('fromAnimal', () => {
  it('resolves dairy cattle from the farm sub type and computes age in days', () => {
    const s = fromAnimal(animal(), NOW);
    expect(s).toMatchObject({ kind: 'ANIMAL', speciesCode: 'CATTLE', groupCode: 'CATTLE_DAIRY', ageDays: 730, sex: 'FEMALE' });
  });
  it('maps a fattening farm to beef/fattening', () => {
    expect(fromAnimal(animal({ farmSubType: 'CATTLE_FATTENING' }), NOW).groupCode).toBe('CATTLE_BEEF_FATTENING');
  });
  it('cattle without a known purpose needs selection', () => {
    expect(fromAnimal(animal({ farmSubType: null }), NOW)).toMatchObject({ groupCode: null, groupResolution: 'NEEDS_SELECTION' });
  });
  it('unknown DOB stays unknown (not 0) and tracking starts at registration', () => {
    const s = fromAnimal(animal({ dateOfBirth: null }), NOW);
    expect(s.ageDays).toBeNull();
    expect(s.trackingStartKey).toBe('2026-10-01');
  });
  it('future DOB is flagged, not used', () => {
    const s = fromAnimal(animal({ dateOfBirth: new Date('2027-01-01T00:00:00Z') }), NOW);
    expect(s.ageDays).toBeNull();
    expect(s.issues.length).toBeGreaterThan(0);
  });
  it('goat, sheep, dog and cat resolve directly', () => {
    expect(fromAnimal(animal({ speciesCode: 'GOAT', farmSubType: 'GOAT_FARM' }), NOW)).toMatchObject({ speciesCode: 'GOAT', groupCode: 'GOAT', groupResolution: 'RESOLVED' });
    expect(fromAnimal(animal({ speciesCode: 'DOG', farmSubType: null }), NOW).groupCode).toBe('DOG');
    expect(fromAnimal(animal({ speciesCode: 'CAT', farmSubType: null }), NOW).groupCode).toBe('CAT');
  });
  it('species without a schedule are unsupported', () => {
    const s = fromAnimal(animal({ speciesCode: 'RABBIT', farmSubType: null }), NOW);
    expect(s).toMatchObject({ groupResolution: 'SCHEDULE_UNAVAILABLE', groupCode: null });
    expect(s.issues).toContain('SPECIES_UNSUPPORTED');
  });
  it('unknown pregnancy stays unknown', () => {
    expect(fromAnimal(animal(), NOW).reproductiveState).toBe('UNKNOWN');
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

describe('asksReproductiveQuestions', () => {
  it('never asks for a male', () => {
    expect(asksReproductiveQuestions({ unit: 'ANIMAL', sex: 'MALE', ageDays: 900 })).toBe(false);
  });
  it('never asks for a female too young to breed', () => {
    expect(asksReproductiveQuestions({ unit: 'ANIMAL', sex: 'FEMALE', ageDays: 120 })).toBe(false);
  });
  it('asks for an adult female, and when age is unknown', () => {
    expect(asksReproductiveQuestions({ unit: 'ANIMAL', sex: 'FEMALE', ageDays: 700 })).toBe(true);
    expect(asksReproductiveQuestions({ unit: 'ANIMAL', sex: 'FEMALE', ageDays: null })).toBe(true);
  });
  it('does not ask for a flock', () => {
    expect(asksReproductiveQuestions({ unit: 'FLOCK', sex: 'UNKNOWN', ageDays: 300 })).toBe(false);
  });
});
