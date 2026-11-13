import { describe, expect, it } from 'vitest';

import { DEFAULT_AI_FEE_SETTINGS } from './partner-fee-policy.js';
import {
  checkCompleteInput,
  checkPrescription,
  computeEarnings,
  customerContactVisible,
  statusesForTab,
  transitionFor,
} from './partner-jobs.rules.js';

describe('transitionFor', () => {
  it('follows the happy path', () => {
    expect(transitionFor('accept', 'ASSIGNED')).toBe('ACCEPTED');
    expect(transitionFor('start', 'ACCEPTED')).toBe('IN_PROGRESS');
    expect(transitionFor('complete', 'IN_PROGRESS')).toBe('COMPLETED');
  });
  it('blocks invalid moves', () => {
    expect(transitionFor('start', 'ASSIGNED')).toBeNull();
    expect(transitionFor('accept', 'ACCEPTED')).toBeNull();
    expect(transitionFor('reject', 'IN_PROGRESS')).toBeNull();
    expect(transitionFor('complete', 'COMPLETED')).toBeNull();
  });
});

describe('tabs and contact', () => {
  it('maps tabs', () => {
    expect(statusesForTab('new')).toEqual(['ASSIGNED']);
    expect(statusesForTab('done')).toContain('COMPLETED');
  });
  it('hides phone before accept', () => {
    expect(customerContactVisible('ASSIGNED')).toBe(false);
    expect(customerContactVisible('ACCEPTED')).toBe(true);
    expect(customerContactVisible('REJECTED')).toBe(false);
  });
});

describe('computeEarnings', () => {
  const base = { travelCost: 100, medicineCost: 200, discount: 0, commissionRate: 0.1, ai: DEFAULT_AI_FEE_SETTINGS };
  it('takes percentage commission on service fee only for non-AI', () => {
    const e = computeEarnings({ ...base, isAiService: false, serviceFee: 1000 });
    expect(e).toEqual({ subtotal: 1300, totalCollected: 1300, platformCommission: 100, providerPayout: 1200 });
  });
  it('charges fixed per-service fee for AI', () => {
    const e = computeEarnings({ ...base, isAiService: true, serviceFee: 800, travelCost: 0, medicineCost: 0 });
    expect(e.platformCommission).toBe(50);
    expect(e.providerPayout).toBe(750);
  });
  it('supports percent mode for AI', () => {
    const ai = { ...DEFAULT_AI_FEE_SETTINGS, perServiceFeePercent: 5 };
    const e = computeEarnings({ ...base, ai, isAiService: true, serviceFee: 1000, travelCost: 0, medicineCost: 0 });
    expect(e.platformCommission).toBe(50);
  });
  it('never takes more than collected and subtracts discount', () => {
    const e = computeEarnings({ ...base, isAiService: true, serviceFee: 40, travelCost: 0, medicineCost: 0, discount: 30 });
    expect(e.totalCollected).toBe(10);
    expect(e.platformCommission).toBe(10);
    expect(e.providerPayout).toBe(0);
  });
});

describe('input checks', () => {
  it('validates completion amounts', () => {
    expect(checkCompleteInput({ serviceFee: 500, travelCost: 0, medicineCost: 0, discount: 0 })).toBeNull();
    expect(checkCompleteInput({ serviceFee: 0, travelCost: 0, medicineCost: 0, discount: 0 })).not.toBeNull();
    expect(checkCompleteInput({ serviceFee: 100, travelCost: 0, medicineCost: 0, discount: 500 })).not.toBeNull();
    expect(checkCompleteInput({ serviceFee: -1, travelCost: 0, medicineCost: 0, discount: 0 })).not.toBeNull();
  });
  it('validates prescriptions', () => {
    expect(checkPrescription([], '')).not.toBeNull();
    expect(checkPrescription([{ medicineName: 'ক' }])).not.toBeNull();
    expect(checkPrescription([{ medicineName: 'প্যারাসিটামল' }])).toBeNull();
    expect(checkPrescription([], 'বিশ্রাম দিন')).toBeNull();
  });
});
