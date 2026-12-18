import { describe, expect, it } from 'vitest';
import { withinDoctorRadius } from './doctor-home-coverage.js';
import { haversineKm } from './geo.rules.js';

describe('doctor home radius', () => {
  const base = { latitude: 23.8, longitude: 90.4, radiusKm: 2 };
  it('includes nearby points and excludes distant ones', () => {
    expect(withinDoctorRadius(base, 23.81, 90.4)).toBe(true);
    expect(withinDoctorRadius(base, 23.83, 90.4)).toBe(false);
  });
  it('includes the boundary', () => {
    const radiusKm = haversineKm({ lat: 23.8, lng: 90.4 }, { lat: 23.81, lng: 90.4 });
    expect(withinDoctorRadius({ ...base, radiusKm }, 23.81, 90.4)).toBe(true);
  });
  it('fails closed for invalid coordinates or radius', () => {
    for (const [lat, lng] of [[null, null], [0, 0], [91, 90], [23, 181], [NaN, 90]])
      expect(withinDoctorRadius(base, lat, lng)).toBe(false);
    for (const radiusKm of [0, -1, 101, NaN])
      expect(withinDoctorRadius({ ...base, radiusKm }, 23.8, 90.4)).toBe(false);
  });
  it('handles longitude wraparound', () => {
    expect(withinDoctorRadius({ latitude: 10, longitude: 179.99, radiusKm: 3 }, 10, -179.99)).toBe(true);
  });
});
