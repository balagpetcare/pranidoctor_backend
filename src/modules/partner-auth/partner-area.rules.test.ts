import { describe, expect, it } from 'vitest';

import { areaLimitsFor, checkAreaSelection, checkProfile, DEFAULT_UNION_LIMITS, type AreaPick } from './partner-area.rules.js';
import { parseUnionLimits } from './partner-coverage-settings.service.js';

const area = (id: string, type: string, parentId: string | null = null): AreaPick => ({ id, type, parentId, isActive: true });
const unions = (count: number, parentId = 'upazila1') =>
  Array.from({ length: count }, (_, i) => area(`${parentId}-un${i}`, 'UNION', parentId));
const ids = (areas: AreaPick[]) => areas.map((a) => a.id);
const tech = areaLimitsFor('AI_TECHNICIAN', { AI_TECHNICIAN: 3, HEALTH_WORKER: 2 });

describe('field role coverage', () => {
  it('accepts unions of one upazila up to the limit and dedupes', () => {
    const picks = unions(3);
    expect(checkAreaSelection([...ids(picks), picks[0]!.id], picks, tech, 'AI_TECHNICIAN')).toEqual({ ok: true, ids: ids(picks) });
  });
  it('rejects one union more than the limit', () => {
    const picks = unions(4);
    expect(checkAreaSelection(ids(picks), picks, tech, 'AI_TECHNICIAN').ok).toBe(false);
  });
  it('rejects unions from two upazilas', () => {
    const picks = [...unions(1, 'upazila1'), ...unions(1, 'upazila2')];
    expect(checkAreaSelection(ids(picks), picks, tech, 'AI_TECHNICIAN').ok).toBe(false);
  });
  it('rejects a whole district, a whole upazila and a village', () => {
    for (const type of ['DISTRICT', 'UPAZILA', 'VILLAGE']) {
      expect(checkAreaSelection(['x'], [area('x', type)], tech, 'HEALTH_WORKER').ok).toBe(false);
    }
  });
  it('rejects unknown and inactive areas', () => {
    expect(checkAreaSelection(['zz'], [], tech, 'AI_TECHNICIAN').ok).toBe(false);
    const inactive = { ...unions(1)[0]!, isActive: false };
    expect(checkAreaSelection([inactive.id], [inactive], tech, 'AI_TECHNICIAN').ok).toBe(false);
  });
  it('allows clearing the coverage', () => {
    expect(checkAreaSelection([], [], tech, 'AI_TECHNICIAN')).toEqual({ ok: true, ids: [] });
  });
  it('tells older apps the union limit through `upazilas`, and that districts are closed', () => {
    expect(tech).toEqual({ districts: 0, upazilas: 3, unions: 3 });
  });
});

describe('doctor coverage', () => {
  const limits = areaLimitsFor('DOCTOR');
  it('accepts districts only', () => {
    expect(checkAreaSelection(['d1'], [area('d1', 'DISTRICT')], limits, 'DOCTOR').ok).toBe(true);
    expect(checkAreaSelection(['u1'], [area('u1', 'UPAZILA', 'd1')], limits, 'DOCTOR').ok).toBe(false);
  });
  it('rejects too many districts', () => {
    const picks = Array.from({ length: limits.districts + 1 }, (_, i) => area(`d${i}`, 'DISTRICT'));
    expect(checkAreaSelection(ids(picks), picks, limits, 'DOCTOR').ok).toBe(false);
  });
});

describe('union limit setting', () => {
  it('falls back to the default for a missing or impossible value', () => {
    expect(parseUnionLimits(null)).toEqual(DEFAULT_UNION_LIMITS);
    expect(parseUnionLimits({ AI_TECHNICIAN: 0, HEALTH_WORKER: 2.5 })).toEqual(DEFAULT_UNION_LIMITS);
    expect(parseUnionLimits({ AI_TECHNICIAN: 9 })).toEqual({ ...DEFAULT_UNION_LIMITS, AI_TECHNICIAN: 9 });
  });
});

describe('profile', () => {
  it('validates profile fields', () => {
    expect(checkProfile({ displayName: 'ড', bio: null }).ok).toBe(false);
    expect(checkProfile({ displayName: 'ডা. করিম', experienceYears: 8 }).ok).toBe(true);
    expect(checkProfile({ experienceYears: -1 }).ok).toBe(false);
    expect(checkProfile({ experienceYears: 2.5 }).ok).toBe(false);
  });
});
