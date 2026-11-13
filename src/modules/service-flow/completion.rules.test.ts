import { describe, expect, it } from 'vitest';

import { assessLocation, canDecide, completionRoute, generateOtp, hashOtp, otpMatches, proofSufficient } from './completion.rules.js';

describe('otp', () => {
  it('is 6 digits and verifies only the right code for the right request', () => {
    const otp = generateOtp();
    expect(/^\d{6}$/.test(otp)).toBe(true);
    const h = hashOtp(otp, 'req1', 's3cret');
    expect(otpMatches(otp, 'req1', 's3cret', h)).toBe(true);
    expect(otpMatches(otp, 'req2', 's3cret', h)).toBe(false);
    expect(otpMatches(otp === '000000' ? '111111' : '000000', 'req1', 's3cret', h)).toBe(false);
    expect(otpMatches('12', 'req1', 's3cret', h)).toBe(false);
    expect(otpMatches(otp, 'req1', 's3cret', null)).toBe(false);
  });
});

describe('assessLocation', () => {
  const pin = { lat: 23.8, lng: 90.4 };
  const t = new Date();
  it('match when any point is near', () => {
    const v = assessLocation(pin, [{ lat: 23.9, lng: 90.5, recordedAt: t }, { lat: 23.8005, lng: 90.4003, recordedAt: t }]);
    expect(v.verdict).toBe('MATCH');
    expect(v.pointsNear).toBe(1);
  });
  it('no match when always far', () => {
    expect(assessLocation(pin, [{ lat: 23.9, lng: 90.5, recordedAt: t }]).verdict).toBe('NO_MATCH');
  });
  it('no data without pin or trail', () => {
    expect(assessLocation(null, [{ lat: 1, lng: 1, recordedAt: t }]).verdict).toBe('NO_DATA');
    expect(assessLocation(pin, []).verdict).toBe('NO_DATA');
  });
});

describe('proof and decisions', () => {
  it('needs place and animal photos', () => {
    expect(proofSufficient(['HOME_PHOTO'])).toBe(false);
    expect(proofSufficient(['HOME_PHOTO', 'ANIMAL_PHOTO'])).toBe(true);
  });
  it('release needs proof, refund does not', () => {
    expect(canDecide('RELEASE_TO_PROVIDER', []).ok).toBe(false);
    expect(canDecide('RELEASE_TO_PROVIDER', ['HOME_PHOTO', 'ANIMAL_PHOTO']).ok).toBe(true);
    expect(canDecide('REFUND_TO_CUSTOMER', []).ok).toBe(true);
  });
  it('routes', () => {
    const base = { otpEntered: false, customerWaived: false, providerClaimsDone: false, customerClaimsNotDone: false };
    expect(completionRoute({ ...base, otpEntered: true }).route).toBe('WAIT_FOR_OTP');
    expect(completionRoute({ ...base, customerWaived: true, customerClaimsNotDone: true }).route).toBe('CUSTOMER_WAIVED');
    expect(completionRoute({ ...base, providerClaimsDone: true, customerClaimsNotDone: true }).route).toBe('DISPUTE');
    expect(completionRoute({ ...base, providerClaimsDone: true }).route).toBe('ADMIN_REVIEW');
  });
});

import { deriveOtp } from './completion.rules.js';
describe('deriveOtp', () => {
  it('is stable for the same issue time and changes when re-issued', () => {
    expect(deriveOtp('r1', 1000, 's')).toBe(deriveOtp('r1', 1000, 's'));
    expect(/^\d{6}$/.test(deriveOtp('r1', 1000, 's'))).toBe(true);
    expect(deriveOtp('r1', 1000, 's') === deriveOtp('r1', 2000, 's')).toBe(false);
    expect(deriveOtp('r1', 1000, 's') === deriveOtp('r2', 1000, 's')).toBe(false);
  });
  it('verifies through the hash path', () => {
    const otp = deriveOtp('r9', 5, 'k');
    expect(otpMatches(otp, 'r9', 'k', hashOtp(otp, 'r9', 'k'))).toBe(true);
  });
});
