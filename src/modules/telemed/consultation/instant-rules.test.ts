import { describe, expect, it } from 'vitest';

import {
  canJoinCall,
  INSTANT_PROBLEM_MAX_LENGTH,
  isResponseOverdue,
  responseDeadline,
  statusAfterPaymentCaptured,
  validateInstantIntake,
  walletCreditKey,
} from './instant-rules.js';

const base = { patientUserId: 'u1', problem: 'গরুর জ্বর', animalId: null, animalOwnerUserId: null };

describe('validateInstantIntake', () => {
  it('accepts a problem without an animal', () => {
    expect(validateInstantIntake(base)).toBeNull();
  });

  it('rejects an empty or whitespace-only problem', () => {
    expect(validateInstantIntake({ ...base, problem: '   ' })).toBe('PROBLEM_REQUIRED');
  });

  it('rejects a problem longer than the limit', () => {
    expect(validateInstantIntake({ ...base, problem: 'a'.repeat(INSTANT_PROBLEM_MAX_LENGTH + 1) })).toBe('PROBLEM_TOO_LONG');
  });

  it('accepts an animal that belongs to the patient', () => {
    expect(validateInstantIntake({ ...base, animalId: 'a1', animalOwnerUserId: 'u1' })).toBeNull();
  });

  it('rejects an animal that belongs to someone else or does not exist', () => {
    expect(validateInstantIntake({ ...base, animalId: 'a1', animalOwnerUserId: 'u2' })).toBe('ANIMAL_NOT_OWNED');
    expect(validateInstantIntake({ ...base, animalId: 'a1', animalOwnerUserId: null })).toBe('ANIMAL_NOT_OWNED');
  });
});

describe('payment and call access', () => {
  it('moves from PENDING_PAYMENT to AWAITING_DOCTOR only', () => {
    expect(statusAfterPaymentCaptured('PENDING_PAYMENT')).toBe('AWAITING_DOCTOR');
    expect(() => statusAfterPaymentCaptured('COMPLETED')).toThrow();
  });

  it('allows calls only while waiting for the doctor or in progress', () => {
    expect(canJoinCall('AWAITING_DOCTOR')).toBe(true);
    expect(canJoinCall('IN_PROGRESS')).toBe(true);
    expect(canJoinCall('PENDING_PAYMENT')).toBe(false);
    expect(canJoinCall('EXPIRED')).toBe(false);
  });
});

describe('response window', () => {
  it('computes the deadline from the paid time and the configured window', () => {
    const paid = new Date('2026-12-12T10:00:00Z');
    expect(responseDeadline(paid, 900).toISOString()).toBe('2026-12-12T10:15:00.000Z');
  });

  it('is overdue at and after the deadline only', () => {
    const by = new Date('2026-12-12T10:15:00Z');
    expect(isResponseOverdue(by, new Date('2026-12-12T10:14:59Z'))).toBe(false);
    expect(isResponseOverdue(by, new Date('2026-12-12T10:15:00Z'))).toBe(true);
  });
});

describe('wallet credit key', () => {
  it('is stable per consultation', () => {
    expect(walletCreditKey('c1')).toBe(walletCreditKey('c1'));
    expect(walletCreditKey('c1')).not.toBe(walletCreditKey('c2'));
  });
});
