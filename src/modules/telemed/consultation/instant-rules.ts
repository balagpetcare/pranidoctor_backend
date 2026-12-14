/**
 * Emergency (instant) consultation rules. Pure functions only: no database, no gateway.
 *
 * Business rules (owner decisions, 2026-12-12):
 * - The customer pays first. Call access opens right after the payment is captured.
 * - The doctor must answer within the response window (default 15 min). Otherwise the
 *   consultation expires and the full amount is credited to the customer's wallet.
 * - Refunds never go back through the payment gateway. Wallet credit only.
 * - Animal is optional. If given, it must belong to the customer who books the consultation.
 * - The fee and the response window are read from admin settings by the caller; nothing is hard-coded here.
 */
import { assertConsultationTransition, type ConsultationStatus } from './consultation-state.js';

export const INSTANT_PROBLEM_MAX_LENGTH = 500;

export type InstantIntakeInput = {
  patientUserId: string;
  problem: string;
  animalId: string | null;
  /** Owner of the animal, or null when the animal id was not found. */
  animalOwnerUserId: string | null;
};

export type IntakeError = 'PROBLEM_REQUIRED' | 'PROBLEM_TOO_LONG' | 'ANIMAL_NOT_OWNED';

/** Returns the first intake error, or null when the request is valid. */
export function validateInstantIntake(input: InstantIntakeInput): IntakeError | null {
  const text = input.problem.trim();
  if (text.length === 0) return 'PROBLEM_REQUIRED';
  if (text.length > INSTANT_PROBLEM_MAX_LENGTH) return 'PROBLEM_TOO_LONG';
  if (input.animalId !== null && input.animalOwnerUserId !== input.patientUserId) return 'ANIMAL_NOT_OWNED';
  return null;
}

/** Called when the gateway reports the payment as captured. */
export function statusAfterPaymentCaptured(current: ConsultationStatus): ConsultationStatus {
  assertConsultationTransition(current, 'AWAITING_DOCTOR');
  return 'AWAITING_DOCTOR';
}

/** The customer may place or join a call while the consultation is waiting for the doctor or in progress. */
export function canJoinCall(status: ConsultationStatus): boolean {
  return status === 'AWAITING_DOCTOR' || status === 'IN_PROGRESS';
}

/** Deadline for the doctor to answer. */
export function responseDeadline(acceptedPaymentAt: Date, responseWindowSeconds: number): Date {
  return new Date(acceptedPaymentAt.getTime() + responseWindowSeconds * 1000);
}

/** True when the doctor has not answered and the deadline has passed. */
export function isResponseOverdue(respondBy: Date, now: Date): boolean {
  return now.getTime() >= respondBy.getTime();
}

/** Idempotency key for the wallet credit. A retry can never credit twice. */
export function walletCreditKey(consultationId: string): string {
  return `telemed-consult-credit:${consultationId}`;
}
