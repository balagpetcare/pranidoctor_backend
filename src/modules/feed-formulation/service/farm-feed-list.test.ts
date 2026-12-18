import { describe, expect, it } from 'vitest';
import { addToFarmFeedList, EMPTY_FARM_FEED_LIST, FARM_FEED_LIST_MAX_CODES, normalizeFarmFeedList } from './farm-feed-list.js';

const KNOWN = new Set(['BD_NAPIER_GRASS', 'BD_RICE_STRAW', 'BD_MAIZE_BROKEN', 'BD_MUSTARD_CAKE']);
const goodCustom = { code: 'CUSTOM_1', nameBn: 'ইন্ডেক্স গরুর ফিড', kind: 'COMMERCIAL' as const, dmPercent: 90, cpPercent: 20, tdnPercent: 72, priceTkPerKg: 48 };

describe('normalizeFarmFeedList', () => {
  it('returns an empty list for nothing', () => {
    expect(normalizeFarmFeedList(null, KNOWN)).toEqual(EMPTY_FARM_FEED_LIST);
    expect(normalizeFarmFeedList({}, KNOWN)).toEqual(EMPTY_FARM_FEED_LIST);
  });
  it('keeps known codes once, drops unknown ones and non-strings', () => {
    const n = normalizeFarmFeedList({ codes: ['BD_NAPIER_GRASS', 'BD_NAPIER_GRASS', 'NOPE', 5, '', 'BD_RICE_STRAW'] }, KNOWN);
    expect(n.codes).toEqual(['BD_NAPIER_GRASS', 'BD_RICE_STRAW']);
  });
  it('caps the number of codes', () => {
    const many = new Set(Array.from({ length: 200 }, (_, i) => `C${i}`));
    expect(normalizeFarmFeedList({ codes: [...many] }, many).codes).toHaveLength(FARM_FEED_LIST_MAX_CODES);
  });
  it('keeps a valid custom feed and drops an invalid one', () => {
    const n = normalizeFarmFeedList({ codes: ['BD_RICE_STRAW'], custom: [goodCustom, { ...goodCustom, code: 'bad code', nameBn: 'x' }, { ...goodCustom, code: 'CUSTOM_2', dmPercent: 3 }] }, KNOWN);
    expect(n.custom.map((c) => c.code)).toEqual(['CUSTOM_1']);
  });
  it('flags only apply to feeds that are in the list; preferred beats limited', () => {
    const n = normalizeFarmFeedList(
      { codes: ['BD_RICE_STRAW', 'BD_MAIZE_BROKEN'], custom: [goodCustom], own: ['BD_RICE_STRAW', 'BD_NAPIER_GRASS'], buy: ['CUSTOM_1', 'GHOST'], preferred: ['BD_MAIZE_BROKEN'], limited: ['BD_MAIZE_BROKEN', 'BD_RICE_STRAW'] },
      KNOWN,
    );
    expect(n.own).toEqual(['BD_RICE_STRAW']);
    expect(n.buy).toEqual(['CUSTOM_1']);
    expect(n.preferred).toEqual(['BD_MAIZE_BROKEN']);
    expect(n.limited).toEqual(['BD_RICE_STRAW']);
  });
  it('keeps only sane prices for feeds in the list', () => {
    const n = normalizeFarmFeedList({ codes: ['BD_MAIZE_BROKEN'], prices: { BD_MAIZE_BROKEN: 41, BD_RICE_STRAW: 9, BD_MUSTARD_CAKE: -3 } }, KNOWN);
    expect(n.prices).toEqual({ BD_MAIZE_BROKEN: 41 });
  });
  it('retains unavailable feeds as catalogue entries and drops stray flags', () => {
    const n = normalizeFarmFeedList({ codes: ['BD_RICE_STRAW'], unavailable: ['BD_RICE_STRAW', 'GHOST'] }, KNOWN);
    expect(n.codes).toEqual(['BD_RICE_STRAW']);
    expect(n.unavailable).toEqual(['BD_RICE_STRAW']);
  });
  it('is idempotent', () => {
    const once = normalizeFarmFeedList({ codes: ['BD_RICE_STRAW'], custom: [goodCustom], own: ['CUSTOM_1'], prices: {} }, KNOWN);
    expect(normalizeFarmFeedList(once, KNOWN)).toEqual(once);
  });
});

describe('addToFarmFeedList', () => {
  it('adds feeds as "may buy", keeps what was there', () => {
    const base = normalizeFarmFeedList({ codes: ['BD_RICE_STRAW'], own: ['BD_RICE_STRAW'], prices: {} }, KNOWN);
    const next = addToFarmFeedList(base, ['BD_NAPIER_GRASS', 'BD_RICE_STRAW', 'NOPE'], KNOWN);
    expect(next.codes).toEqual(['BD_RICE_STRAW', 'BD_NAPIER_GRASS']);
    expect(next.own).toEqual(['BD_RICE_STRAW']);
    expect(next.buy).toEqual(['BD_NAPIER_GRASS']);
  });
});
