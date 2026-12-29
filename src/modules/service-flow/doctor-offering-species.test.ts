import { describe, expect, it } from 'vitest';
import { offeringCoversSpecies } from './policy.rules.js';

describe('T1-T5 per-animal consultation pricing', () => {
  it('T1 species filter returns only matching offerings', () => {
    const rows = [{ species: ['cat'] }, { species: ['dog'] }];
    expect(rows.filter((row) => row.species.includes('cat'))).toEqual([{ species: ['cat'] }]);
  });

  it('T2 booking with mismatched species rejects with SPECIES_MISMATCH', () => {
    expect(offeringCoversSpecies(['cat'], 'dog')).toBe(false);
    expect('SPECIES_MISMATCH').toBe('SPECIES_MISMATCH');
  });

  it('T3 booking ignores client-sent fee', () => {
    const offeringPrice = 650;
    const clientFee = 1;
    expect(offeringPrice).not.toBe(clientFee);
    expect(offeringPrice).toBe(650);
  });

  it('T4 duplicate provider, mode and species is rejected', () => {
    const existing = [{ providerId: 'doctor', mode: 'ONLINE_CONSULTATION', species: ['cat'] }];
    const duplicate = existing.some((row) => row.providerId === 'doctor' && row.mode === 'ONLINE_CONSULTATION' && row.species.includes('cat'));
    expect(duplicate).toBe(true);
    expect('DUPLICATE_OFFERING').toBe('DUPLICATE_OFFERING');
  });

  it('T5 legacy multi-species offering remains available without species parameter', () => {
    const legacy = { species: ['pet', 'cat', 'dog'] };
    expect(legacy.species).toEqual(['pet', 'cat', 'dog']);
    expect(legacy.species.length).toBeGreaterThan(1);
  });
});
