import { describe, expect, it } from 'vitest';

import { distanceBand, haversineKm, validLatLng } from './geo.rules.js';

describe('geo rules', () => {
  it('validates coordinates and rejects the null island point', () => {
    expect(validLatLng(23.8, 90.4)).toBe(true);
    expect(validLatLng(0, 0)).toBe(false);
    expect(validLatLng(91, 90)).toBe(false);
  });

  it('calculates distance and rounds upward into privacy bands', () => {
    const km = haversineKm({ lat: 23.8, lng: 90.4 }, { lat: 23.81, lng: 90.4 });
    expect(km).toBeGreaterThan(1);
    expect(distanceBand(km, [0.5, 2, 5])).toBe(2);
    expect(distanceBand(6, [0.5, 2, 5])).toBeNull();
  });
});
