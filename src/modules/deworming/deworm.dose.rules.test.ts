import { describe, expect, it } from 'vitest';
import { coerceDoseEntries, coerceDoseSpec, computeDose, pickDoseSpec, validateDoseEntries, type DoseSpecEntry, computeDoses, formatUnits, roundToGrid, validateDoseSpec, type DoseSpec } from './deworm.dose.rules.js';

const bolus = (over: Partial<DoseSpec> = {}): DoseSpec => ({
  basis: 'PER_KG', unitKind: 'WHOLE_HALF', unitLabelBn: 'বোলাস',
  ingredients: [{ name: 'Albendazole', mgPerKg: 7.5, mgPerUnit: 600 }], ...over,
});

describe('roundToGrid', () => {
  it('rounds to the nearest half; exact ties go down', () => {
    expect(roundToGrid(1.3, 'WHOLE_HALF')).toBe(1.5);
    expect(roundToGrid(1.2, 'WHOLE_HALF')).toBe(1);
    expect(roundToGrid(3.75, 'WHOLE_HALF')).toBe(3.5);
    expect(roundToGrid(2.5, 'WHOLE_HALF')).toBe(2.5);
    expect(roundToGrid(0.1 + 0.2, 'VOLUME')).toBe(0.3);
    expect(roundToGrid(2.5, 'WHOLE')).toBe(2);
  });
});

describe('formatUnits', () => {
  it('uses ½ and Bangla digits, never other fractions', () => {
    expect(formatUnits(1.5, 'WHOLE_HALF')).toBe('১½');
    expect(formatUnits(0.5, 'WHOLE_HALF')).toBe('½');
    expect(formatUnits(2, 'WHOLE_HALF')).toBe('২');
    expect(formatUnits(2.5, 'VOLUME')).toBe('২.৫');
  });
});

describe('computeDose — single ingredient bolus', () => {
  it('280 kg x 7.5 mg/kg / 600 mg = 3.5 bolus', () => {
    const r = computeDose(bolus(), 280);
    expect(r).toMatchObject({ ok: true, units: 3.5, amountBn: '৩½ বোলাস' });
  });
  it('rounds within tolerance (300 kg -> 3.75 -> 3.5, 6.7% under)', () => {
    expect(computeDose(bolus(), 300)).toMatchObject({ ok: true, units: 3.5 });
  });
  it('refuses when the half-unit grid is more than 10% away', () => {
    expect(computeDose(bolus(), 100)).toMatchObject({ ok: false, reason: 'ROUNDING_TOO_FAR' });
    expect(computeDose(bolus(), 90)).toMatchObject({ ok: false, reason: 'ROUNDING_TOO_FAR' });
  });
  it('refuses below half a unit', () => {
    expect(computeDose(bolus(), 8)).toMatchObject({ ok: false, reason: 'BELOW_MIN_UNIT' });
  });
  it('exact half is fine', () => {
    expect(computeDose(bolus(), 40)).toMatchObject({ ok: true, units: 0.5 });
  });
  it('never shows anything other than whole/half units, and stays within 10%, for every weight 1..1500 kg', () => {
    let shown = 0;
    for (let w = 1; w <= 1500; w += 0.5) {
      const r = computeDose(bolus(), w);
      if (!r.ok) continue;
      shown++;
      expect((r.units * 2) % 1).toBe(0);
      expect(Math.abs(r.units - r.exactUnits) / r.exactUnits).toBeLessThanOrEqual(0.1 + 1e-9);
    }
    expect(shown).toBeGreaterThan(500);
  });
});

describe('computeDose — guards', () => {
  it('unknown / invalid weight', () => {
    expect(computeDose(bolus(), null)).toMatchObject({ ok: false, reason: 'NO_WEIGHT' });
    expect(computeDose(bolus(), 0)).toMatchObject({ ok: false, reason: 'WEIGHT_INVALID' });
    expect(computeDose(bolus(), Number.NaN)).toMatchObject({ ok: false, reason: 'WEIGHT_INVALID' });
    expect(computeDose(bolus(), 99999)).toMatchObject({ ok: false, reason: 'WEIGHT_INVALID' });
  });
  it('no spec or invalid spec', () => {
    expect(computeDose(null, 280)).toMatchObject({ ok: false, reason: 'SPEC_INVALID' });
    expect(computeDose(bolus({ ingredients: [] }), 280)).toMatchObject({ ok: false, reason: 'SPEC_INVALID' });
  });
  it('label weight limits and max units', () => {
    expect(computeDose(bolus({ minWeightKg: 50 }), 30)).toMatchObject({ ok: false, reason: 'WEIGHT_OUT_OF_RANGE' });
    expect(computeDose(bolus({ maxWeightKg: 400 }), 450)).toMatchObject({ ok: false, reason: 'WEIGHT_OUT_OF_RANGE' });
    expect(computeDose(bolus({ maxUnits: 3 }), 280)).toMatchObject({ ok: false, reason: 'OVER_MAX' });
  });
});

describe('computeDose — combination products', () => {
  const combo: DoseSpec = {
    basis: 'PER_KG', unitKind: 'WHOLE_HALF', unitLabelBn: 'বোলাস',
    ingredients: [
      { name: 'Triclabendazole', mgPerKg: 12, mgPerUnit: 900 },
      { name: 'Levamisole', mgPerKg: 8, mgPerUnit: 600 },
    ],
  };
  it('picks one amount that keeps every ingredient within tolerance', () => {
    const r = computeDose(combo, 280);
    expect(r).toMatchObject({ ok: true, units: 3.5 });
  });
  it('refuses when the ingredients cannot be matched together', () => {
    const bad: DoseSpec = { ...combo, ingredients: [{ name: 'A', mgPerKg: 10, mgPerUnit: 1000 }, { name: 'B', mgPerKg: 20, mgPerUnit: 1500 }] };
    expect(computeDose(bad, 300)).toMatchObject({ ok: false, reason: 'INGREDIENT_MISMATCH' });
  });
});

describe('computeDose — volume, fixed, bands', () => {
  it('ml per kg', () => {
    const s: DoseSpec = { basis: 'PER_KG', unitKind: 'VOLUME', unitLabelBn: 'মি.লি.', unitsPerKg: 0.1 };
    expect(computeDose(s, 280)).toMatchObject({ ok: true, units: 28, amountBn: '২৮ মি.লি.' });
    expect(computeDose(s, 283)).toMatchObject({ ok: true, units: 28.3 });
    expect(computeDose(s, 0.4)).toMatchObject({ ok: false, reason: 'BELOW_MIN_UNIT' });
  });
  it('fixed dose ignores weight but still needs one', () => {
    const s: DoseSpec = { basis: 'FIXED', unitKind: 'WHOLE_HALF', unitLabelBn: 'ট্যাবলেট', fixedUnits: 1 };
    expect(computeDose(s, 20)).toMatchObject({ ok: true, units: 1 });
    expect(computeDose(s, null)).toMatchObject({ ok: false, reason: 'NO_WEIGHT' });
  });
  it('weight bands', () => {
    const s: DoseSpec = { basis: 'WEIGHT_BANDS', unitKind: 'WHOLE_HALF', unitLabelBn: 'বোলাস', bands: [{ fromKg: 0, toKg: 150, units: 1 }, { fromKg: 150, toKg: 300, units: 2 }, { fromKg: 300, toKg: null, units: 3 }] };
    expect(computeDose(s, 149.9)).toMatchObject({ ok: true, units: 1 });
    expect(computeDose(s, 150)).toMatchObject({ ok: true, units: 2 });
    expect(computeDose(s, 500)).toMatchObject({ ok: true, units: 3 });
  });
});

describe('validateDoseSpec', () => {
  it('flags fractions that the unit cannot do and overlapping bands', () => {
    expect(validateDoseSpec({ basis: 'FIXED', unitKind: 'WHOLE_HALF', unitLabelBn: 'বোলাস', fixedUnits: 1.3 }).length).toBeGreaterThan(0);
    expect(validateDoseSpec({ basis: 'WEIGHT_BANDS', unitKind: 'WHOLE_HALF', unitLabelBn: 'বোলাস', bands: [{ fromKg: 0, toKg: 200, units: 1 }, { fromKg: 100, toKg: null, units: 2 }] }).length).toBeGreaterThan(0);
  });
  it('accepts a good spec', () => {
    expect(validateDoseSpec(bolus())).toEqual([]);
  });
});

describe('computeDoses', () => {
  it('maps a list in one pass', () => {
    const out = computeDoses([{ doseSpec: bolus() }, { doseSpec: null }], 280);
    expect(out[0]!.dose.ok).toBe(true);
    expect(out[1]!.dose).toMatchObject({ ok: false, reason: 'SPEC_INVALID' });
  });
});

describe('coerceDoseSpec', () => {
  it('accepts a stored spec and rejects junk without throwing', () => {
    expect(coerceDoseSpec(JSON.parse(JSON.stringify(bolus())))).toEqual(bolus());
    for (const junk of [null, undefined, 5, 'x', [], {}, { basis: 'PER_KG' }, { basis: 'PER_KG', unitKind: 'WHOLE_HALF', unitLabelBn: 'x', ingredients: 'no' }, { basis: 'WEIGHT_BANDS', unitKind: 'WHOLE', unitLabelBn: 'x', bands: [null] }]) {
      expect(coerceDoseSpec(junk)).toBeNull();
    }
  });
});

describe('per species / per target entries', () => {
  const cattle = bolus();
  const fluke = bolus({ ingredients: [{ name: 'Albendazole', mgPerKg: 10, mgPerUnit: 600 }] });
  const sheep = bolus({ ingredients: [{ name: 'Albendazole', mgPerKg: 5, mgPerUnit: 600 }] });
  const entries: DoseSpecEntry[] = [
    { speciesFamilies: ['CATTLE'], spec: cattle },
    { speciesFamilies: ['CATTLE'], targetCodes: ['LIVER_FLUKE'], spec: fluke },
    { speciesFamilies: ['SMALL_RUMINANT'], spec: sheep },
  ];
  it('picks the most specific entry', () => {
    expect(pickDoseSpec(entries, 'CATTLE', 'ROUNDWORM')).toBe(cattle);
    expect(pickDoseSpec(entries, 'CATTLE', 'LIVER_FLUKE')).toBe(fluke);
    expect(pickDoseSpec(entries, 'SMALL_RUMINANT', 'LIVER_FLUKE')).toBe(sheep);
  });
  it('no match -> null (label text only)', () => {
    expect(pickDoseSpec(entries, 'POULTRY', 'ROUNDWORM')).toBeNull();
    expect(pickDoseSpec(null, 'CATTLE', 'X')).toBeNull();
    expect(pickDoseSpec(entries, null, 'X')).toBeNull();
  });
  it('rejects ambiguous or empty entries', () => {
    expect(validateDoseEntries([{ speciesFamilies: ['CATTLE'], spec: cattle }, { speciesFamilies: ['CATTLE'], spec: fluke }]).length).toBeGreaterThan(0);
    expect(validateDoseEntries([{ speciesFamilies: [], spec: cattle }]).length).toBeGreaterThan(0);
    expect(validateDoseEntries(entries)).toEqual([]);
  });
  it('coerce round-trips and never throws', () => {
    expect(coerceDoseEntries(JSON.parse(JSON.stringify(entries)))).toEqual(entries);
    for (const junk of [null, 5, {}, [null], [{ speciesFamilies: ['CATTLE'] }], [{ speciesFamilies: ['CATTLE'], spec: { basis: 'X' } }]]) expect(coerceDoseEntries(junk)).toEqual([]);
  });
});
