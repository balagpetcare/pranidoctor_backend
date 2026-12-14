import { describe, expect, it } from 'vitest';

import { describeChange, type SponsorSnapshot } from './deworm.sponsor.history.js';

const S = (ids: string[], over: Partial<SponsorSnapshot> = {}): SponsorSnapshot => ({
  isActive: true, effectiveFromKey: null, effectiveUntilKey: null, noteInternal: null,
  brands: ids.map((id) => ({ productId: id, brandNameEn: id.toUpperCase() })), ...over,
});

describe('describeChange', () => {
  it('creation and deletion', () => {
    expect(describeChange(null, S(['a', 'b']))).toEqual(['তালিকা তৈরি: 1. A › 2. B']);
    expect(describeChange(S(['a']), null)).toEqual(['তালিকা মুছে ফেলা হয়েছে (ছিল: 1. A)']);
    expect(describeChange(null, null)).toEqual([]);
  });
  it('added, removed and reordered', () => {
    expect(describeChange(S(['a', 'b']), S(['a', 'b', 'c']))).toEqual(['যোগ: C']);
    expect(describeChange(S(['a', 'b', 'c']), S(['a', 'c']))).toEqual(['সরানো: B']);
    expect(describeChange(S(['a', 'b']), S(['b', 'a']))).toEqual(['ক্রম বদলেছে: 1. B › 2. A']);
  });
  it('removal does not count as reorder', () => {
    expect(describeChange(S(['a', 'b', 'c']), S(['a', 'c']))).not.toContain('ক্রম');
  });
  it('active flag, dates and note', () => {
    const r = describeChange(S(['a']), S(['a'], { isActive: false, effectiveFromKey: '2026-12-01', noteInternal: 'x' }));
    expect(r).toEqual(['তালিকা নিষ্ক্রিয় করা হয়েছে', 'শুরুর তারিখ: নেই → 2026-12-01', 'নোট বদলেছে']);
  });
  it('no change = empty', () => expect(describeChange(S(['a']), S(['a']))).toEqual([]));
});
