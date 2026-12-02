import { describe, expect, it } from 'vitest';
import { buildBatchChart, buildGroupFormula, roundShares } from './group-mix.js';
import type { FormulationResult, IngredientClass, RationLine } from './types.js';

const line = (code: string, klass: IngredientClass, asFedKg: number): RationLine => ({
  code, nameBn: code, klass, dmKg: asFedKg * 0.9, asFedKg, costTk: 0, marketValueTk: 0, source: 'PURCHASED', percentDm: 0,
});
const res = (lines: RationLine[]): FormulationResult => ({
  status: 'OPTIMAL' as FormulationResult['status'], lines,
  totals: { dmKg: 0, asFedKg: 0, costTk: 0, marketValueTk: 0, costPerKgDmTk: 0 },
  purchases: [], nutrients: [], shortfalls: [], roughagePercentDm: 0, warnings: [],
});

describe('roundShares', () => {
  it('adds up to exactly 100', () => {
    for (const raw of [[33.333, 33.333, 33.334], [50, 30, 20], [12.34, 45.67, 41.99], [100]]) {
      const r = roundShares(raw);
      expect(Math.round(r.reduce((a, b) => a + b, 0) * 1000) / 1000).toBe(100);
    }
  });
});

describe('buildGroupFormula', () => {
  const a1 = res([line('GRASS', 'GREEN_FODDER', 20), line('STRAW', 'DRY_ROUGHAGE', 4), line('BRAN', 'BYPRODUCT', 3), line('KHOLI', 'PROTEIN_CONCENTRATE', 1)]);
  const a2 = res([line('GRASS', 'GREEN_FODDER', 30), line('STRAW', 'DRY_ROUGHAGE', 6), line('BRAN', 'BYPRODUCT', 6), line('KHOLI', 'PROTEIN_CONCENTRATE', 2)]);

  it('shares the concentrate and keeps roughage per animal', () => {
    const f = buildGroupFormula([{ animalId: 'a1', label: 'A1', result: a1 }, { animalId: 'a2', label: 'A2', result: a2 }])!;
    expect(f.headCount).toBe(2);
    expect(f.mixKgPerDay).toBe(12);
    expect(f.mix.map((m) => [m.code, m.sharePercent])).toEqual([['BRAN', 75], ['KHOLI', 25]]);
    expect(f.animals[0]!.mixKgPerDay).toBe(4);
    expect(f.animals[1]!.mixKgPerDay).toBe(8);
    expect(f.animals[1]!.roughage.find((r) => r.code === 'GRASS')!.asFedKg).toBe(30);
    expect(f.roughageTotals.find((r) => r.code === 'GRASS')!.asFedKg).toBe(50);
    expect(f.animals.every((a) => a.deviationPercent === 0)).toBe(true);
    expect(f.warningsBn).toEqual([]);
  });

  it('flags an animal whose own mix is far from the section mix', () => {
    const odd = res([line('GRASS', 'GREEN_FODDER', 10), line('MAIZE', 'ENERGY_CONCENTRATE', 4)]);
    const f = buildGroupFormula([{ animalId: 'a1', label: 'A1', result: a1 }, { animalId: 'a2', label: 'A2', result: a2 }, { animalId: 'x', label: 'X', result: odd }])!;
    expect(f.animals.find((a) => a.animalId === 'x')!.deviationPercent).toBeGreaterThan(20);
    expect(f.warningsBn.length).toBe(1);
  });

  it('skips animals without a ration and returns null for none', () => {
    const f = buildGroupFormula([{ animalId: 'a1', label: 'A1', result: a1 }, { animalId: 'n', label: 'N', result: res([]) }])!;
    expect(f.headCount).toBe(1);
    expect(f.warningsBn.length).toBe(1);
    expect(buildGroupFormula([{ animalId: 'n', label: 'N', result: res([]) }])).toBeNull();
  });
});

describe('buildBatchChart', () => {
  const a = res([line('BRAN', 'BYPRODUCT', 3), line('KHOLI', 'PROTEIN_CONCENTRATE', 1)]);
  const b = res([line('BRAN', 'BYPRODUCT', 6), line('KHOLI', 'PROTEIN_CONCENTRATE', 2)]);
  const f = buildGroupFormula([{ animalId: 'a', label: 'A', result: a }, { animalId: 'b', label: 'B', result: b }])!;

  it('by kg', () => {
    const c = buildBatchChart(f, { totalKg: 120 })!;
    expect(c.days).toBe(10);
    expect(c.lines.map((l) => l.kg)).toEqual([90, 30]);
    expect(c.perAnimalKgPerDay.map((p) => p.kgForBatch)).toEqual([40, 80]);
  });
  it('by days', () => {
    const c = buildBatchChart(f, { days: 7 })!;
    expect(c.totalKg).toBe(84);
    expect(c.lines.reduce((s, l) => s + l.kg, 0)).toBeCloseTo(84, 5);
  });
  it('rejects nonsense', () => {
    expect(buildBatchChart(f, { totalKg: 0 })).toBeNull();
    expect(buildBatchChart(f, { days: -1 })).toBeNull();
  });
});
