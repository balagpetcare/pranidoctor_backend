import { describe, expect, it } from 'vitest';

import {
  CONSULTATION_STATUSES,
  InvalidConsultationTransitionError,
  assertConsultationTransition,
  canTransitionConsultation,
  isSettlementEligible,
  isTerminalConsultation,
} from './consultation-state.js';

describe('consultation state machine', () => {
  it('allows the instant happy path', () => {
    expect(canTransitionConsultation('PENDING_PAYMENT', 'AWAITING_DOCTOR')).toBe(true);
    expect(canTransitionConsultation('AWAITING_DOCTOR', 'IN_PROGRESS')).toBe(true);
    expect(canTransitionConsultation('IN_PROGRESS', 'COMPLETED')).toBe(true);
  });

  it('routes an expired instant request to refund, never to settlement', () => {
    expect(canTransitionConsultation('AWAITING_DOCTOR', 'EXPIRED')).toBe(true);
    expect(canTransitionConsultation('EXPIRED', 'REFUND_PENDING')).toBe(true);
    expect(canTransitionConsultation('EXPIRED', 'SETTLEMENT_ELIGIBLE')).toBe(false);
  });

  it('rejects skipping payment verification', () => {
    expect(() => assertConsultationTransition('PENDING_PAYMENT', 'IN_PROGRESS')).toThrow(InvalidConsultationTransitionError);
  });

  it('treats settled and refunded as terminal', () => {
    expect(isTerminalConsultation('SETTLED')).toBe(true);
    expect(isTerminalConsultation('REFUNDED')).toBe(true);
    expect(isTerminalConsultation('IN_PROGRESS')).toBe(false);
  });

  it('every status is reachable from PENDING_PAYMENT or is the start', () => {
    const reachable = new Set<string>(['PENDING_PAYMENT']);
    let grew = true;
    while (grew) {
      grew = false;
      for (const from of [...reachable]) {
        for (const to of CONSULTATION_STATUSES) {
          if (canTransitionConsultation(from as never, to) && !reachable.has(to)) {
            reachable.add(to);
            grew = true;
          }
        }
      }
    }
    expect(reachable.size).toBe(CONSULTATION_STATUSES.length);
  });
});

describe('settlement eligibility', () => {
  const ends = new Date('2026-12-10T00:00:00Z');
  it('requires dispute window to be over and no open dispute', () => {
    const base = { status: 'COMPLETED' as const, hasOpenDispute: false, disputeWindowEndsAt: ends };
    expect(isSettlementEligible({ ...base, now: new Date('2026-12-09T00:00:00Z') })).toBe(false);
    expect(isSettlementEligible({ ...base, now: new Date('2026-12-11T00:00:00Z') })).toBe(true);
    expect(isSettlementEligible({ ...base, hasOpenDispute: true, now: new Date('2026-12-11T00:00:00Z') })).toBe(false);
  });

  it('never makes an expired or declined request eligible', () => {
    expect(
      isSettlementEligible({
        status: 'EXPIRED',
        hasOpenDispute: false,
        disputeWindowEndsAt: ends,
        now: new Date('2026-12-20T00:00:00Z'),
      }),
    ).toBe(false);
  });
});
