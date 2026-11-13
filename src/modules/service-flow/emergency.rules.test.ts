import { describe, expect, it } from 'vitest';

import { cancellationRefund, rankEmergency, type Candidate } from './emergency.rules.js';
import { distanceBand, haversineKm, validLatLng } from './geo.rules.js';

const R = [0.5, 1.5, 2, 5, 10];
const c = (id: string, o: Partial<Candidate>): Candidate => ({
  providerId: id, active: true, reachable: true, busy: false, distanceKm: 1, covers: true, ...o,
});

describe('geo', () => {
  it('distance ~ 1.11 km per 0.01 degree latitude', () => {
    expect(haversineKm({ lat: 23.8, lng: 90.4 }, { lat: 23.81, lng: 90.4 })).toBeCloseTo(1.11, 1);
  });
  it('bands round up and never reveal exact distance', () => {
    expect(distanceBand(0.3, R)).toBe(0.5);
    expect(distanceBand(1.6, R)).toBe(2);
    expect(distanceBand(11, R)).toBeNull();
  });
  it('validates coordinates', () => {
    expect(validLatLng(23.8, 90.4)).toBe(true);
    expect(validLatLng(0, 0)).toBe(false);
    expect(validLatLng(95, 10)).toBe(false);
    expect(validLatLng(NaN, 10)).toBe(false);
  });
});

describe('rankEmergency', () => {
  it('call: only active, not busy', () => {
    const r = rankEmergency('CALL', [c('a', {}), c('b', { active: false }), c('c', { busy: true }), c('d', { reachable: false, active: false })], R);
    expect(r.map((x) => x.providerId)).toEqual(['a']);
  });
  it('home: active nearest first', () => {
    const r = rankEmergency('HOME', [c('far', { distanceKm: 4 }), c('near', { distanceKm: 0.4 }), c('mid', { distanceKm: 1.2 })], R);
    expect(r.map((x) => x.providerId)).toEqual(['near', 'mid', 'far']);
    expect(r[0]!.band).toBe(0.5);
    expect(r[0]!.label).toBe('ONLINE');
  });
  it('home: falls back to reachable-but-inactive with an offline label', () => {
    const r = rankEmergency('HOME', [c('x', { active: false, distanceKm: 2 }), c('y', { active: false, distanceKm: 1 }), c('z', { reachable: false, active: false })], R);
    expect(r.map((x) => x.providerId)).toEqual(['y', 'x']);
    expect(r.every((x) => x.label === 'OFFLINE')).toBe(true);
  });
  it('home: excludes outside the area or too far', () => {
    const r = rankEmergency('HOME', [c('o', { covers: false }), c('f', { distanceKm: 30 })], R);
    expect(r).toHaveLength(0);
  });
});

describe('cancellationRefund', () => {
  it('system / provider refund everything', () => {
    expect(cancellationRefund({ paidBdt: 500, by: 'SYSTEM' })).toEqual({ refundBdt: 500, outcome: 'EXPIRED_REFUND' });
    expect(cancellationRefund({ paidBdt: 500, by: 'PROVIDER' })).toEqual({ refundBdt: 500, outcome: 'REJECTED_REFUND' });
  });
  it('customer cancelling after paying gets nothing back', () => {
    expect(cancellationRefund({ paidBdt: 500, by: 'CUSTOMER' })).toEqual({ refundBdt: 0, outcome: 'CUSTOMER_CANCELLED_NO_REFUND' });
  });
  it('unpaid cancel is free', () => {
    expect(cancellationRefund({ paidBdt: 0, by: 'CUSTOMER' }).outcome).toBe('CUSTOMER_CANCELLED_UNPAID');
  });
});
