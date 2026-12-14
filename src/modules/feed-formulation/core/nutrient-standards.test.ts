import { describe, expect, it } from 'vitest';

import {
  compareWithStandards,
  defaultStandards,
  mergeStandards,
  STANDARD_PURPOSES,
  validateStandards,
} from './nutrient-standards.js';
import type { NutrientReport } from './types.js';

const rep = (nutrient: NutrientReport['nutrient'], achieved: number): NutrientReport => ({ nutrient, achieved, status: 'met', enforced: true });

describe('nutrient standards', () => {
  it('default set is valid, confirmed, and covers every purpose with sources', () => {
    const cfg = defaultStandards();
    expect(validateStandards(cfg)).toEqual([]);
    expect(cfg.status).toBe('CONFIRMED');
    expect(cfg.purposes.map((p) => p.purpose).sort()).toEqual([...STANDARD_PURPOSES].sort());
    for (const p of cfg.purposes) {
      expect(p.rows).toHaveLength(6);
      for (const r of p.rows) expect(r.sourceIds.length).toBeGreaterThan(0);
    }
  });

  it('rejects min > ideal and unknown sources', () => {
    const cfg = defaultStandards();
    cfg.purposes[0]!.rows[0]!.min = 99;
    cfg.purposes[0]!.rows[1]!.sourceIds = ['NOPE'];
    const problems = validateStandards(cfg);
    expect(problems.some((p) => p.includes('ন্যূনতম ≤ আদর্শ ≤ সর্বোচ্চ'))).toBe(true);
    expect(problems.some((p) => p.includes('NOPE'))).toBe(true);
  });

  it('falls back to defaults on unusable stored data', () => {
    expect(mergeStandards(null).version).toBe(defaultStandards().version);
    expect(mergeStandards({ purposes: 'x', sources: [] }).purposes.length).toBe(7);
  });

  it('flags low, ok and high values', () => {
    const cfg = defaultStandards();
    const out = compareWithStandards([rep('cp', 6), rep('tdn', 66), rep('ndf', 70), rep('ca', 0.5), rep('p', 0.27), rep('me', 9.9)], 'FATTENING', cfg)!;
    const by = Object.fromEntries(out.rows.map((r) => [r.nutrient, r.state]));
    expect(by.cp).toBe('LOW');
    expect(by.tdn).toBe('OK');
    expect(by.ndf).toBe('HIGH');
    expect(out.rows.find((r) => r.nutrient === 'cp')!.adviceBn).toContain('প্রোটিন');
    expect(out.sources.length).toBeGreaterThan(0);
  });

  it('returns nothing while the standards are a draft', () => {
    const cfg = { ...defaultStandards(), status: 'DRAFT' as const };
    expect(compareWithStandards([rep('cp', 12)], 'DAIRY', cfg)).toBeNull();
  });
});
