/** Video/audio call lifecycle (doc 04 §8). Pure transition table. */

export const CALL_STATUSES = ['RINGING', 'ACCEPTED', 'ACTIVE', 'ENDED', 'REJECTED', 'CANCELLED', 'MISSED', 'FAILED'] as const;
export type CallStatus = (typeof CALL_STATUSES)[number];

const TRANSITIONS: Readonly<Record<CallStatus, readonly CallStatus[]>> = {
  RINGING: ['ACCEPTED', 'REJECTED', 'CANCELLED', 'MISSED'],
  // A participant may end an accepted call before both sides join (duration stays 0).
  ACCEPTED: ['ACTIVE', 'ENDED', 'FAILED'],
  ACTIVE: ['ENDED', 'FAILED'],
  ENDED: [],
  REJECTED: [],
  CANCELLED: [],
  MISSED: [],
  FAILED: [],
};

export class InvalidCallTransitionError extends Error {
  constructor(public readonly from: CallStatus, public readonly to: CallStatus) {
    super(`Invalid call transition ${from} -> ${to}`);
    this.name = 'InvalidCallTransitionError';
  }
}

export function canTransitionCall(from: CallStatus, to: CallStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

export function assertCallTransition(from: CallStatus, to: CallStatus): void {
  if (!canTransitionCall(from, to)) throw new InvalidCallTransitionError(from, to);
}

/** Duration counts only from the moment both sides were connected (ACTIVE) to the end. Server timestamps only. */
export function callDurationSeconds(activeAt: Date | null, endedAt: Date | null): number {
  if (!activeAt || !endedAt) return 0;
  return Math.max(0, Math.floor((endedAt.getTime() - activeAt.getTime()) / 1000));
}
