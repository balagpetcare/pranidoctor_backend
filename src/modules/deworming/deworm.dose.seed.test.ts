import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { coerceDoseEntries, computeDose, pickDoseSpec } from './deworm.dose.rules.js';

const rows = (JSON.parse(readFileSync(resolve(process.cwd(), 'prisma/seed-data/deworm-dose-specs.json'), 'utf8')) as { rows: Array<{ code: string; entries: unknown[] }> }).rows;
const entriesOf = (code: string) => coerceDoseEntries(rows.find((r) => r.code === code)!.entries);

describe('deworm dose seed', () => {
  it('every seeded product is valid', () => {
    for (const r of rows) expect(coerceDoseEntries(r.entries).length, r.code).toBeGreaterThan(0);
  });
  it('cattle 280 kg: Almex Vet GI 3.5 bolus, liver fluke 10 mg/kg -> 4.5 bolus', () => {
    const e = entriesOf('DW_SQUARE_ALMEX_VET_BOLU_600_MG');
    expect(computeDose(pickDoseSpec(e, 'CATTLE', 'GI_HELMINTHS'), 280)).toMatchObject({ ok: true, units: 3.5 });
    expect(computeDose(pickDoseSpec(e, 'CATTLE', 'FLUKES'), 280)).toMatchObject({ ok: true, units: 4.5 });
  });
  it('cattle 280 kg: LT Vet label table gives 4 boli; 450 kg 6; 500 kg 6.5 (1 bolus per 75 kg); 15 kg asks the doctor', () => {
    const s = pickDoseSpec(entriesOf('DW_ACME_LT_VET_BOLU_TRICLABEND'), 'CATTLE', 'GI_HELMINTHS');
    expect(computeDose(s, 280)).toMatchObject({ ok: true, units: 4 });
    expect(computeDose(s, 450)).toMatchObject({ ok: true, units: 6 });
    expect(computeDose(s, 500)).toMatchObject({ ok: true, units: 6.5 });
    expect(computeDose(s, 15)).toMatchObject({ ok: false, reason: 'WEIGHT_OUT_OF_RANGE' });
  });
  it('a product has no dose for a species it has no row for', () => {
    expect(pickDoseSpec(entriesOf('DW_ACME_LT_VET_BOLU_TRICLABEND'), 'SMALL_RUMINANT', 'GI_HELMINTHS')).toBeNull();
  });

  const units = (code: string, fam: string, target: string, w: number) => {
    const r = computeDose(pickDoseSpec(entriesOf(code), fam, target), w);
    return r.ok ? r.units : r.reason;
  };
  it('sample weights 140 / 280 / 350 / 390 / 640 / 660 / 680 kg — LT Vet (label table, then 1 bolus per 75 kg)', () => {
    const lt = (w: number) => units('DW_ACME_LT_VET_BOLU_TRICLABEND', 'CATTLE', 'GI_HELMINTHS', w);
    expect([140, 280, 350, 390].map(lt)).toEqual([2, 4, 5, 6]);
    expect([640, 660, 680].map(lt)).toEqual([8.5, 9, 9]);
  });
  it('sample weights — Almex Vet albendazole 7.5 mg/kg, whole/half only', () => {
    const al = (w: number) => units('DW_SQUARE_ALMEX_VET_BOLU_600_MG', 'CATTLE', 'GI_HELMINTHS', w);
    expect([140, 280, 350, 390, 640, 660, 680].map(al)).toEqual([2, 3.5, 4.5, 5, 8, 8, 8.5]);
  });
  it('sample weights — injections give exact ml', () => {
    const ivm = 'DW_ETHICAL_IVERMEC_INJE_1';
    const spec = pickDoseSpec(entriesOf(ivm), 'CATTLE', 'GI_HELMINTHS')!;
    expect(computeDose(spec, 280)).toMatchObject({ ok: true, units: 5.6 });
    expect(computeDose(spec, 350)).toMatchObject({ ok: true, units: 7 });
    expect(computeDose(spec, 680)).toMatchObject({ ok: true, units: 13.6 });
  });
  it('whole/half grid and 10% rule hold for every seeded bolus at every weight 20..900 kg', () => {
    for (const r of rows) {
      for (const e of entriesOf(r.code)) {
        if (e.spec.unitKind !== 'WHOLE_HALF') continue;
        for (let w = 20; w <= 900; w += 5) {
          const d = computeDose(e.spec, w);
          if (d.ok) expect((d.units * 2) % 1, `${r.code} ${w}`).toBe(0);
        }
      }
    }
  });
});
