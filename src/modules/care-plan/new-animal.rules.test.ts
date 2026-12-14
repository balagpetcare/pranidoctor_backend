import { describe, expect, it } from 'vitest';

import { applyNewAnimalPolicy, DEFAULT_NEW_ANIMAL_POLICY, normalizeNewAnimalPolicy, validateNewAnimalPolicy } from './new-animal.rules.js';

const t = (kind: string, state = 'DUE') => ({ kind, state });
const run = (today: string, dewormGivenKeys: string[], tasks = [t('DEWORM'), t('VACCINE'), t('FEED')], extra = {}) =>
  applyNewAnimalPolicy({ tasks, today, registeredKey: '2026-12-01', dewormGivenKeys, dewormApplicable: true, policy: DEFAULT_NEW_ANIMAL_POLICY, ...extra });

describe('applyNewAnimalPolicy', () => {
  it('day 1: no dewormer and no vaccine, only the notice', () => {
    const r = run('2026-12-02', []);
    expect(r.tasks.map((x) => x.kind)).toEqual(['FEED']);
    expect(r.notice).toMatchObject({ code: 'WAIT_DEWORM', untilKey: '2026-12-04' });
  });
  it('after the wait the dewormer shows; vaccine still waits for it', () => {
    const r = run('2026-12-05', []);
    expect(r.tasks.map((x) => x.kind)).toEqual(['DEWORM', 'FEED']);
    expect(r.notice?.code).toBe('DEWORM_FIRST');
  });
  it('vaccine starts gap days after the dewormer was given', () => {
    expect(run('2026-12-06', ['2026-12-05']).tasks.map((x) => x.kind)).toEqual(['DEWORM', 'FEED']);
    expect(run('2026-12-06', ['2026-12-05']).notice).toMatchObject({ code: 'WAIT_VACCINE', untilKey: '2026-12-09' });
    const open = run('2026-12-09', ['2026-12-05']);
    expect(open.tasks).toHaveLength(3);
    expect(open.notice).toBeNull();
  });
  it('never holds an animal for ever: after maxHoldDays the vaccine shows without a dewormer', () => {
    expect(run('2026-12-16', []).tasks.map((x) => x.kind)).toContain('VACCINE');
  });
  it('old animals and a switched-off policy are untouched', () => {
    expect(run('2027-02-01', []).tasks).toHaveLength(3);
    expect(run('2026-12-02', [], undefined, { policy: { ...DEFAULT_NEW_ANIMAL_POLICY, enabled: false } }).tasks).toHaveLength(3);
  });
  it('done tasks stay; species without a deworm schedule are not held', () => {
    expect(run('2026-12-02', [], [t('VACCINE', 'DONE')]).tasks).toHaveLength(1);
    expect(run('2026-12-02', [], undefined, { dewormApplicable: false }).tasks).toHaveLength(3);
  });
});

describe('policy values', () => {
  it('falls back to defaults on bad input and validates ranges', () => {
    expect(normalizeNewAnimalPolicy({ dewormWaitDays: 99 })).toEqual(DEFAULT_NEW_ANIMAL_POLICY);
    expect(normalizeNewAnimalPolicy({ dewormWaitDays: 5, vaccineGapDays: 3 })).toMatchObject({ dewormWaitDays: 5, vaccineGapDays: 3 });
    expect(validateNewAnimalPolicy({ ...DEFAULT_NEW_ANIMAL_POLICY, maxHoldDays: 1 })).not.toEqual([]);
  });
});
