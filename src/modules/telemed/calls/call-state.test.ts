import { describe, expect, it } from 'vitest';

import { assertCallTransition, callDurationSeconds, canTransitionCall, InvalidCallTransitionError } from './call-state.js';

describe('call state machine', () => {
  it('supports the normal call', () => {
    expect(canTransitionCall('RINGING', 'ACCEPTED')).toBe(true);
    expect(canTransitionCall('ACCEPTED', 'ACTIVE')).toBe(true);
    expect(canTransitionCall('ACTIVE', 'ENDED')).toBe(true);
  });

  it('blocks ending a call that never became active', () => {
    expect(() => assertCallTransition('RINGING', 'ENDED')).toThrow(InvalidCallTransitionError);
  });

  it('keeps final states final', () => {
    for (const s of ['ENDED', 'REJECTED', 'CANCELLED', 'MISSED', 'FAILED'] as const) {
      expect(canTransitionCall(s, 'ACTIVE')).toBe(false);
    }
  });

  it('computes duration only between active and ended', () => {
    const a = new Date('2026-12-12T10:00:00Z');
    expect(callDurationSeconds(a, new Date('2026-12-12T10:05:30Z'))).toBe(330);
    expect(callDurationSeconds(null, new Date('2026-12-12T10:05:30Z'))).toBe(0);
    expect(callDurationSeconds(a, new Date('2026-12-12T09:00:00Z'))).toBe(0);
  });
});
