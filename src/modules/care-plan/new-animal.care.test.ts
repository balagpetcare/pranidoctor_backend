import { describe, expect, it } from 'vitest';

import { buildNewAnimalCareTimeline } from './new-animal.care.js';
import { DEFAULT_NEW_ANIMAL_POLICY } from './new-animal.rules.js';

const policy = { ...DEFAULT_NEW_ANIMAL_POLICY };

const codes = (steps: { code: string; state: string }[]) => steps.map((s) => `${s.code}:${s.state}`);

describe('buildNewAnimalCareTimeline', () => {
  it('holds the dewormer until the wait has passed', () => {
    const t = buildNewAnimalCareTimeline({
      today: '2026-12-23',
      registrationKey: '2026-12-23',
      lastDewormKey: null,
      policy,
    });
    expect(t.dewormEarliestKey).toBe('2026-12-26');
    expect(codes(t.steps)).toEqual([
      'REGISTER:DONE',
      'WAIT_DEWORM:WAIT',
      'DEWORM:BLOCKED',
      'WAIT_VACCINE:BLOCKED',
      'VACCINE:BLOCKED',
    ]);
  });

  it('opens the dewormer on the wait day', () => {
    const t = buildNewAnimalCareTimeline({
      today: '2026-12-26',
      registrationKey: '2026-12-23',
      lastDewormKey: null,
      policy,
    });
    expect(codes(t.steps)[2]).toBe('DEWORM:DUE');
  });

  it('opens vaccination the policy gap after the dewormer', () => {
    const t = buildNewAnimalCareTimeline({
      today: '2026-12-27',
      registrationKey: '2026-12-23',
      lastDewormKey: '2026-12-26',
      policy,
    });
    expect(t.vaccineEarliestKey).toBe('2026-12-30');
    expect(codes(t.steps)).toEqual([
      'REGISTER:DONE',
      'WAIT_DEWORM:DONE',
      'DEWORM:DONE',
      'WAIT_VACCINE:WAIT',
      'VACCINE:BLOCKED',
    ]);
  });

  it('releases vaccination once the gap has passed', () => {
    const t = buildNewAnimalCareTimeline({
      today: '2026-12-30',
      registrationKey: '2026-12-23',
      lastDewormKey: '2026-12-26',
      policy,
    });
    expect(codes(t.steps).at(-1)).toBe('VACCINE:DUE');
  });

  it('never holds vaccination past maxHoldDays without a dewormer', () => {
    const t = buildNewAnimalCareTimeline({
      today: '2027-01-07',
      registrationKey: '2026-12-23',
      lastDewormKey: null,
      policy,
    });
    expect(codes(t.steps).at(-1)).toBe('VACCINE:DUE');
  });

  it('blocks everything when the rule is switched off', () => {
    const t = buildNewAnimalCareTimeline({
      today: '2026-12-27',
      registrationKey: '2026-12-23',
      lastDewormKey: null,
      policy: { ...policy, enabled: false },
    });
    expect(codes(t.steps)).toEqual([
      'REGISTER:DONE',
      'WAIT_DEWORM:BLOCKED',
      'DEWORM:BLOCKED',
      'WAIT_VACCINE:BLOCKED',
      'VACCINE:BLOCKED',
    ]);
  });

  it('handles an unknown registration date without inventing one', () => {
    const t = buildNewAnimalCareTimeline({
      today: '2026-12-27',
      registrationKey: null,
      lastDewormKey: null,
      policy,
    });
    expect(t.registrationKey).toBeNull();
    expect(t.dewormEarliestKey).toBeNull();
    expect(codes(t.steps)[0]).toBe('REGISTER:WAIT');
  });
});
