import { describe, expect, it } from 'vitest';
import { nearbyQuerySchema } from './discovery.validator.js';

describe('nearby discovery validator', () => {
  it('coerces bounded coordinates and defaults radius', () => {
    const value = nearbyQuerySchema.parse({ lat: '23.8', lng: '90.4', kind: 'DOCTOR' });
    expect(value.lat).toBe(23.8);
    expect(value.radiusKm).toBe(30);
  });
  it('requires provider kind/category and rejects unsafe bounds', () => {
    expect(nearbyQuerySchema.safeParse({ lat: 23, lng: 90 }).success).toBe(false);
    expect(nearbyQuerySchema.safeParse({ lat: 23, lng: 90, kind: 'DOCTOR', north: 24, south: 23, east: 91, west: 90 }).success).toBe(true);
    expect(nearbyQuerySchema.safeParse({ lat: 23, lng: 90, kind: 'DOCTOR', north: 28, south: 23, east: 91, west: 90 }).success).toBe(false);
    expect(nearbyQuerySchema.safeParse({ lat: 23, lng: 90, kind: 'DOCTOR', radiusKm: 25 }).success).toBe(false);
  });
});
