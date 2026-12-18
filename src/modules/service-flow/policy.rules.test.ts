import { describe, expect, it } from 'vitest';

import {
  canTreat, checkPolicy, confirmMinutesFor, DEFAULT_POLICY, policyFromStored, prepayPlan, prepayRuleFor, speciesGroup, splitFees,
} from './policy.rules.js';

describe('policy defaults', () => {
  it('groups species', () => {
    expect(speciesGroup('cat')).toBe('pet');
    expect(speciesGroup('cow')).toBe('livestock');
    expect(speciesGroup('hen')).toBe('livestock');
  });
  it('matches the agreed prepay matrix', () => {
    const p = policyFromStored(null);
    expect(prepayRuleFor(p, 'ONLINE_CONSULTATION', 'cow')).toEqual({ type: 'FULL' });
    expect(prepayRuleFor(p, 'EMERGENCY_CALL', 'goat')).toEqual({ type: 'FULL' });
    expect(prepayRuleFor(p, 'HOME_VISIT', 'dog')).toEqual({ type: 'FULL' });
    expect(prepayRuleFor(p, 'HOME_VISIT', 'cow')).toEqual({ type: 'OPTIONAL' });
    expect(prepayRuleFor(p, 'EMERGENCY_HOME', 'cat')).toEqual({ type: 'PERCENT', percent: 50 });
    expect(prepayRuleFor(p, 'EMERGENCY_HOME', 'hen')).toEqual({ type: 'NONE' });
  });
});

describe('prepayPlan', () => {
  it('full / percent / optional / none', () => {
    expect(prepayPlan({ type: 'FULL' }, 800)).toEqual({ prepayBdt: 800, cashBdt: 0, cashChoiceAllowed: false, mustPayFirst: true });
    expect(prepayPlan({ type: 'PERCENT', percent: 50 }, 1001)).toEqual({ prepayBdt: 500.5, cashBdt: 500.5, cashChoiceAllowed: false, mustPayFirst: true });
    expect(prepayPlan({ type: 'OPTIONAL' }, 600, 'CASH')).toEqual({ prepayBdt: 0, cashBdt: 600, cashChoiceAllowed: true, mustPayFirst: false });
    expect(prepayPlan({ type: 'OPTIONAL' }, 600, 'ONLINE').prepayBdt).toBe(600);
    expect(prepayPlan({ type: 'NONE' }, 600)).toEqual({ prepayBdt: 0, cashBdt: 600, cashChoiceAllowed: false, mustPayFirst: false });
  });
  it('free service never needs payment', () => {
    expect(prepayPlan({ type: 'FULL' }, 0).mustPayFirst).toBe(false);
  });
});

describe('fees', () => {
  it('5% + 20% from provider share', () => {
    const f = splitFees(1000, DEFAULT_POLICY);
    expect(f.processingFeeBdt).toBe(50);
    expect(f.platformFeeBdt).toBe(200);
    expect(f.providerNetBdt).toBe(750);
  });
  it('rounds to paisa and always adds up', () => {
    const f = splitFees(333.33, DEFAULT_POLICY);
    expect(Math.round((f.processingFeeBdt + f.platformFeeBdt + f.providerNetBdt) * 100) / 100).toBe(333.33);
  });
  it('negative / NaN amounts become zero', () => {
    expect(splitFees(-5, DEFAULT_POLICY).providerNetBdt).toBe(0);
    expect(splitFees(NaN, DEFAULT_POLICY).amountBdt).toBe(0);
  });
});

describe('checkPolicy', () => {
  it('fees editable separately but capped in total', () => {
    const ok = checkPolicy({ processingPct: 3, platformPct: 15 });
    expect(ok.ok).toBe(true);
    const bad = checkPolicy({ processingPct: 10, platformPct: 20 });
    expect(bad.ok).toBe(false);
    const raisedCap = checkPolicy({ processingPct: 10, platformPct: 20, totalCapPct: 30 });
    expect(raisedCap.ok).toBe(true);
  });
  it('online consultation and emergency call must stay fully prepaid', () => {
    expect(checkPolicy({ prepay: { ONLINE_CONSULTATION: { pet: { type: 'NONE' } } } }).ok).toBe(false);
    expect(checkPolicy({ prepay: { EMERGENCY_CALL: { livestock: { type: 'PERCENT', percent: 50 } } } }).ok).toBe(false);
  });
  it('admin can require full prepay for emergency livestock home visits', () => {
    const r = checkPolicy({ prepay: { EMERGENCY_HOME: { livestock: { type: 'FULL' } } } });
    expect(r.ok).toBe(true);
    if (r.ok) expect(prepayRuleFor(r.policy, 'EMERGENCY_HOME', 'cow')).toEqual({ type: 'FULL' });
  });
  it('percent must be between 0 and 100', () => {
    expect(checkPolicy({ prepay: { EMERGENCY_HOME: { pet: { type: 'PERCENT', percent: 100 } } } }).ok).toBe(false);
    expect(checkPolicy({ prepay: { EMERGENCY_HOME: { pet: { type: 'PERCENT', percent: 0 } } } }).ok).toBe(false);
  });
  it('confirm timers are capped by the max', () => {
    expect(checkPolicy({ confirmMinutes: { emergency: 20 } }).ok).toBe(false);
    expect(checkPolicy({ maxConfirmMinutes: 25, confirmMinutes: { emergency: 20 } }).ok).toBe(true);
    expect(confirmMinutesFor(DEFAULT_POLICY, 'EMERGENCY')).toBe(10);
    expect(confirmMinutesFor(DEFAULT_POLICY, 'INSTANT')).toBe(15);
  });
  it('garbage falls back to defaults', () => {
    expect(policyFromStored('x').processingPct).toBe(5);
    expect(policyFromStored({ processingPct: 99 }).processingPct).toBe(5);
  });
});

describe('competency', () => {
  it('pet sub-species need pet track and the species', () => {
    expect(canTreat(['pet', 'cat'], 'cat')).toBe(true);
    expect(canTreat(['pet', 'cat'], 'dog')).toBe(false);
    expect(canTreat(['pet', 'rabbit'], 'rabbit')).toBe(true);
    expect(canTreat(['pet', 'other_pet'], 'rabbit')).toBe(false);
    expect(canTreat(['cattle_goat'], 'cow')).toBe(true);
    expect(canTreat(['cattle_goat'], 'hen')).toBe(false);
    expect(canTreat(['poultry_duck'], 'duck')).toBe(true);
    expect(canTreat(['pet', 'cat', 'dog', 'bird', 'other_pet', 'cattle_goat'], 'unicorn')).toBe(false);
  });
});

import { offeringCoversSpecies } from './policy.rules.js';
describe('offeringCoversSpecies', () => {
  it('group key required; pet subs restrict', () => {
    expect(offeringCoversSpecies(['cattle_goat'], 'cow')).toBe(true);
    expect(offeringCoversSpecies(['cattle_goat'], 'hen')).toBe(false);
    expect(offeringCoversSpecies(['pet'], 'dog')).toBe(true);
    expect(offeringCoversSpecies(['pet', 'cat'], 'cat')).toBe(true);
    expect(offeringCoversSpecies(['pet', 'cat'], 'dog')).toBe(false);
    expect(offeringCoversSpecies(['cattle_goat', 'poultry_duck'], 'duck')).toBe(true);
  });
});
