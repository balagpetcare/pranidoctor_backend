import { describe, expect, it } from 'vitest';

import { applyMinCell, dimensionsAllowed, isRateLimited, safeTotal } from './aggregate-privacy.js';

describe('aggregate privacy', () => {
  it('suppresses cells below 5', () => {
    const r = applyMinCell([{ key: 'a', count: 12 }, { key: 'b', count: 4 }, { key: 'c', count: 3 }]);
    expect(r.find((c) => c.key === 'b')?.count).toBeNull();
    expect(r.find((c) => c.key === 'a')?.count).toBe(12);
  });

  it('hides the smallest sibling when exactly one cell is suppressed (complementary suppression)', () => {
    const r = applyMinCell([{ key: 'a', count: 20 }, { key: 'b', count: 7 }, { key: 'c', count: 2 }]);
    expect(r.filter((c) => c.suppressed).map((c) => c.key).sort()).toEqual(['b', 'c']);
  });

  it('keeps everything when nothing is small', () => {
    const r = applyMinCell([{ key: 'a', count: 9 }, { key: 'b', count: 5 }]);
    expect(r.every((c) => !c.suppressed)).toBe(true);
  });

  it('does not publish a total that exposes a hidden cell', () => {
    expect(safeTotal([{ key: 'a', count: 30 }, { key: 'b', count: 2 }])).toBeNull();
    expect(safeTotal([{ key: 'a', count: 30 }, { key: 'b', count: 6 }])).toBe(36);
    expect(safeTotal([{ key: 'a', count: 3 }])).toBeNull();
  });

  it('limits dimensions and rates', () => {
    expect(dimensionsAllowed(['upazila', 'month'])).toBe(true);
    expect(dimensionsAllowed(['upazila', 'month', 'brand'])).toBe(false);
    expect(isRateLimited('EXPORT', 10)).toBe(true);
    expect(isRateLimited('EXPORT', 9)).toBe(false);
    expect(isRateLimited('VIEW', 120)).toBe(true);
  });
});
