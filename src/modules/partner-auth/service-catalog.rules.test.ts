import { describe, expect, it } from 'vitest';

import {
  checkCategoryMove,
  checkVideoDuration,
  decodePlaybackToken,
  effectiveContent,
  encodePlaybackToken,
  serviceVideoMaxSeconds,
  speciesFromCategories,
} from './service-catalog.rules.js';

const nodes = [
  { id: 'a', parentId: null, speciesTrack: 'pet' },
  { id: 'b', parentId: 'a', speciesTrack: null },
  { id: 'c', parentId: 'b', speciesTrack: null },
  { id: 'r2', parentId: null, speciesTrack: 'cattle_goat' },
];

describe('category tree', () => {
  it('blocks cycles and depth > 3', () => {
    expect(checkCategoryMove('a', 'c', nodes)).toMatchObject({ ok: false, code: 'CYCLE' });
    expect(checkCategoryMove(null, 'c', nodes)).toMatchObject({ ok: false, code: 'TOO_DEEP' });
    expect(checkCategoryMove('a', 'r2', nodes)).toMatchObject({ ok: false, code: 'TOO_DEEP' });
    expect(checkCategoryMove('c', 'r2', nodes)).toEqual({ ok: true });
    expect(checkCategoryMove(null, null, nodes)).toEqual({ ok: true });
  });
  it('derives species tracks from root ancestors', () => {
    expect(speciesFromCategories(['c', 'r2'], nodes).sort()).toEqual(['cattle_goat', 'pet']);
  });
});

describe('video duration', () => {
  it('rejects clips over the limit and unreadable ones', () => {
    expect(checkVideoDuration(120, 180)).toBeNull();
    expect(checkVideoDuration(181, 180)).toBeNull(); // 1 s tolerance
    expect(checkVideoDuration(190, 180)).toBe('VIDEO_TOO_LONG');
    expect(checkVideoDuration(0, 180)).toBe('VIDEO_UNREADABLE');
    expect(checkVideoDuration(Number.NaN, 180)).toBe('VIDEO_UNREADABLE');
  });
  it('reads the env override within bounds', () => {
    expect(serviceVideoMaxSeconds({})).toBe(180);
    expect(serviceVideoMaxSeconds({ SERVICE_VIDEO_MAX_SECONDS: '120' })).toBe(120);
    expect(serviceVideoMaxSeconds({ SERVICE_VIDEO_MAX_SECONDS: '5' })).toBe(180);
  });
});

describe('defaults inheritance', () => {
  const def = { description: 'D', includes: ['x'], images: ['i1'], video: { assetId: 'v', durationSec: 60, ready: true } };
  it('uses defaults for empty fields only', () => {
    const e = effectiveContent({ description: null, includes: [], images: [], video: null }, def);
    expect(e).toMatchObject({ description: 'D', includes: ['x'], images: ['i1'], video: def.video });
    const own = effectiveContent({ description: 'mine', includes: ['y'], images: ['m1'], video: { assetId: 'w', durationSec: 30, ready: true } }, def);
    expect(own.description).toBe('mine');
    expect(own.images).toEqual(['m1']);
    expect(own.inherits).toEqual({ description: false, includes: false, images: false, video: false });
  });
  it('works without a catalog item', () => {
    expect(effectiveContent({ description: null, includes: [], images: [], video: null }, null).images).toEqual([]);
  });
});

describe('playback token', () => {
  const sign = (p: string) => `sig_${p.length}`;
  const eq = (a: string, b: string) => a === b;
  it('round-trips and rejects expiry/tamper', () => {
    const t = encodePlaybackToken({ a: 'asset1', exp: 2000 }, sign);
    expect(decodePlaybackToken(t, sign, 1000, eq)).toEqual({ a: 'asset1', exp: 2000 });
    expect(decodePlaybackToken(t, sign, 3000, eq)).toBeNull();
    expect(decodePlaybackToken(`${t}x`, sign, 1000, eq)).toBeNull();
    expect(decodePlaybackToken('garbage', sign, 1000, eq)).toBeNull();
  });
});
