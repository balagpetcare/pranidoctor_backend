import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeRows, parseBreedMix } from './normalize-bulls.mjs';

describe('breeding bull normalizer', () => {
  it('parses explicit percentages and leaves unspecified genotypes unknown', () => {
    expect(parseBreedMix('75% HF-25% L').mix).toEqual([{ breedCode: 'HF', percentage: 75 }, { breedCode: 'L', percentage: 25 }]);
    expect(parseBreedMix('87.5% SL-12.5% L').mix).toEqual([{ breedCode: 'SL', percentage: 87.5 }, { breedCode: 'L', percentage: 12.5 }]);
    expect(parseBreedMix('HF Cross').mix).toBeNull();
    expect(parseBreedMix('nonsense').mix).toBeNull();
  });

  it('preserves provider keys and provenance distinctions from source files', () => {
    const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
    const adl = JSON.parse(fs.readFileSync(path.join(root, 'data/breeding/adl-bull-records.json'), 'utf8'));
    const bull = { ...adl.bulls[0], providerKey: adl.providerKey, _fileSource: adl.source, _fileEvidence: adl.sourceEvidence };
    const normalized = normalizeRows([bull]).bulls[0];
    expect(normalized.providerKey).toBe('adl');
    expect(normalized.provenance[0]).toMatchObject({ sourceUrl: adl.source, sourceBatch: adl.sourceEvidence });
    expect(normalized.certificationDate).toBeNull();
    const page = normalizeRows([{ providerKey: 'lal-teer', bullId: 'X', dateOfBirth: '2021-01-01', sourceUrl: 'P7', _source: 'bull-records.json' }]).bulls[0];
    expect(page.providerKey).toBe('lal-teer');
    expect(page.provenance[0]).toMatchObject({ sourceUrl: null, sourcePage: 'P7' });
  });

  it('enforces per-provider raw and normalized counts for current data', () => {
    const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
    const all = [];
    for (const file of ['bull-records.json', 'adl-bull-records.json', 'ntrc-dls-bull-records.json']) {
      const doc = JSON.parse(fs.readFileSync(path.join(root, 'data/breeding', file), 'utf8'));
      for (const row of doc.bulls ?? []) all.push({ ...row, providerKey: row.providerKey ?? doc.providerKey, _fileSource: doc.source, _fileEvidence: doc.sourceEvidence, _source: file });
    }
    const result = normalizeRows(all);
    for (const key of new Set(all.map(x => x.providerKey.toLowerCase()))) {
      expect(result.bulls.filter(x => x.providerKey === key)).toHaveLength(all.filter(x => x.providerKey.toLowerCase() === key).length);
    }
  });

  it('merges strong identity matches and keeps partial parent matches for review', () => {
    const base = { providerKey: 'aci', dateOfBirth: '2021-01-01', bullId: 'A1', nationalRegistrationNo: 'N1', sireId: 'S', damId: 'D' };
    const result = normalizeRows([base, { ...base, _source: 'second' }, { ...base, nationalRegistrationNo: 'N2', bullId: 'A2', sireId: 'different', _source: 'uncertain' }]);
    expect(result.duplicateRowsMerged).toBe(1);
    expect(result.needsHumanReview).toHaveLength(1);
  });
});
