import { describe, expect, it } from 'vitest';

import type { PrescriptionData } from './prescription-data.js';
import { enrichPrescription, extractTerms, normalizeTerm } from './prescription-terms.js';

const base = (over: Partial<PrescriptionData> = {}): PrescriptionData => ({
  patient: { ownerName: 'a', animalName: 'b', species: 'cattle', sex: 'FEMALE', ageText: '3y' },
  vitals: {},
  history: { complaint: 'x', vaccination: [], deworming: [] },
  clinicalSigns: [],
  diagnosis: { tentative: ['FMD'], confirmed: ['Mastitis', 'অজানা রোগ'] },
  tests: [],
  medicines: [
    { name: 'Napa Vet', dose: '1', route: 'IM', frequency: 'BD', durationDays: 3 },
    { name: 'Own Mix', dose: '1', route: 'PO', frequency: 'OD', durationDays: 5, catalogMedicineId: 'm9' },
  ],
  ...over,
});

describe('prescription terms', () => {
  it('normalises case, spacing and punctuation', () => {
    expect(normalizeTerm('  Foot  &  Mouth. ')).toBe('foot & mouth');
    expect(normalizeTerm('NAPA Vet')).toBe('napa vet');
  });

  it('splits catalogue ids from free text', () => {
    const t = extractTerms(base());
    expect(t.medicineIds).toEqual(['m9']);
    expect(t.medicineFree).toEqual(['Napa Vet']);
    expect(t.diseaseCodes).toEqual([]);
    expect(t.diseaseFree).toEqual(['FMD', 'Mastitis', 'অজানা রোগ']);
  });

  it('enrich matches known names and keeps the rest as free text', () => {
    const e = enrichPrescription(base(), new Map([['fmd', 'FMD'], ['mastitis', 'MASTITIS']]), new Map([['napa vet', 'm1']]));
    expect(e.diagnosis.items).toEqual([
      { certainty: 'TENTATIVE', text: 'FMD', diseaseCode: 'FMD' },
      { certainty: 'CONFIRMED', text: 'Mastitis', diseaseCode: 'MASTITIS' },
      { certainty: 'CONFIRMED', text: 'অজানা রোগ' },
    ]);
    expect(e.medicines[0]?.catalogMedicineId).toBe('m1');
    expect(e.medicines[1]?.catalogMedicineId).toBe('m9');
    const t = extractTerms(e);
    expect(t.diseaseCodes).toEqual(['FMD', 'MASTITIS']);
    expect(t.diseaseFree).toEqual(['অজানা রোগ']);
  });

  it('keeps the legacy string arrays untouched', () => {
    const e = enrichPrescription(base(), new Map(), new Map());
    expect(e.diagnosis.tentative).toEqual(['FMD']);
    expect(e.diagnosis.confirmed).toEqual(['Mastitis', 'অজানা রোগ']);
  });
});
