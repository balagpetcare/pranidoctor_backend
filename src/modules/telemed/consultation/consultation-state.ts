/** Consultation lifecycle (doc 06 §3). Pure transition table; persistence adds guarded conditional updates. */

export const CONSULTATION_STATUSES = [
  'PENDING_PAYMENT',
  'PAYMENT_FAILED',
  'AWAITING_DOCTOR',
  'DOCTOR_DECLINED',
  'EXPIRED',
  'SCHEDULED',
  'IN_PROGRESS',
  'COMPLETED',
  'CANCELLED_BY_PATIENT',
  'CANCELLED_BY_DOCTOR',
  'NO_SHOW_PATIENT',
  'NO_SHOW_DOCTOR',
  'DISPUTED',
  'REFUND_PENDING',
  'REFUNDED',
  'SETTLEMENT_ELIGIBLE',
  'SETTLED',
] as const;

export type ConsultationStatus = (typeof CONSULTATION_STATUSES)[number];

const TRANSITIONS: Readonly<Record<ConsultationStatus, readonly ConsultationStatus[]>> = {
  PENDING_PAYMENT: ['PAYMENT_FAILED', 'AWAITING_DOCTOR', 'SCHEDULED'],
  PAYMENT_FAILED: [],
  AWAITING_DOCTOR: ['IN_PROGRESS', 'DOCTOR_DECLINED', 'EXPIRED'],
  DOCTOR_DECLINED: ['REFUND_PENDING'],
  EXPIRED: ['REFUND_PENDING'],
  SCHEDULED: ['IN_PROGRESS', 'CANCELLED_BY_PATIENT', 'CANCELLED_BY_DOCTOR', 'NO_SHOW_PATIENT', 'NO_SHOW_DOCTOR'],
  IN_PROGRESS: ['COMPLETED', 'DISPUTED'],
  COMPLETED: ['DISPUTED', 'SETTLEMENT_ELIGIBLE'],
  CANCELLED_BY_PATIENT: ['REFUND_PENDING', 'SETTLEMENT_ELIGIBLE'],
  CANCELLED_BY_DOCTOR: ['REFUND_PENDING'],
  NO_SHOW_PATIENT: ['SETTLEMENT_ELIGIBLE'],
  NO_SHOW_DOCTOR: ['REFUND_PENDING'],
  DISPUTED: ['REFUND_PENDING', 'SETTLEMENT_ELIGIBLE'],
  REFUND_PENDING: ['REFUNDED'],
  REFUNDED: [],
  SETTLEMENT_ELIGIBLE: ['SETTLED'],
  SETTLED: [],
};

export class InvalidConsultationTransitionError extends Error {
  constructor(public readonly from: ConsultationStatus, public readonly to: ConsultationStatus) {
    super(`Invalid consultation transition ${from} -> ${to}`);
    this.name = 'InvalidConsultationTransitionError';
  }
}

export function canTransitionConsultation(from: ConsultationStatus, to: ConsultationStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

export function assertConsultationTransition(from: ConsultationStatus, to: ConsultationStatus): void {
  if (!canTransitionConsultation(from, to)) {
    throw new InvalidConsultationTransitionError(from, to);
  }
}

export function isTerminalConsultation(status: ConsultationStatus): boolean {
  return TRANSITIONS[status].length === 0;
}

/** Earnings may be released only after completion, with no open dispute and the dispute window over. */
export function isSettlementEligible(args: {
  status: ConsultationStatus;
  hasOpenDispute: boolean;
  disputeWindowEndsAt: Date;
  now: Date;
}): boolean {
  return (
    (args.status === 'COMPLETED' || args.status === 'NO_SHOW_PATIENT' || args.status === 'CANCELLED_BY_PATIENT') &&
    !args.hasOpenDispute &&
    args.now.getTime() >= args.disputeWindowEndsAt.getTime()
  );
}
