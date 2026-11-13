import { describe, expect, it } from 'vitest';

import { areaChain, providerCovers } from './coverage.rules.js';

const nodes = new Map([
  ['dhaka', { id: 'dhaka', parentId: null }],
  ['savar', { id: 'savar', parentId: 'dhaka' }],
  ['ashulia', { id: 'ashulia', parentId: 'savar' }],
]);

describe('areaChain', () => {
  it('walks up to the root', () => {
    expect(areaChain('ashulia', nodes)).toEqual(['ashulia', 'savar', 'dhaka']);
    expect(areaChain(null, nodes)).toEqual([]);
    expect(areaChain('nope', nodes)).toEqual([]);
  });
  it('survives a cycle', () => {
    const cyc = new Map([['a', { id: 'a', parentId: 'b' }], ['b', { id: 'b', parentId: 'a' }]]);
    expect(areaChain('a', cyc).length).toBeLessThan(10);
  });
});

describe('providerCovers', () => {
  it('upazila or district choice both cover the customer', () => {
    const chain = areaChain('ashulia', nodes);
    expect(providerCovers({ providerAreaIds: ['savar'], providerVillageIds: [], customerChain: chain })).toBe(true);
    expect(providerCovers({ providerAreaIds: ['dhaka'], providerVillageIds: [], customerChain: chain })).toBe(true);
    expect(providerCovers({ providerAreaIds: ['gazipur'], providerVillageIds: [], customerChain: chain })).toBe(false);
  });
  it('village list works as a fallback', () => {
    expect(providerCovers({ providerAreaIds: [], providerVillageIds: ['v1'], customerChain: [], customerVillageId: 'v1' })).toBe(true);
    expect(providerCovers({ providerAreaIds: [], providerVillageIds: ['v1'], customerChain: [], customerVillageId: 'v2' })).toBe(false);
  });
  it('no location = not covered', () => {
    expect(providerCovers({ providerAreaIds: ['savar'], providerVillageIds: ['v1'], customerChain: [] })).toBe(false);
  });
});
