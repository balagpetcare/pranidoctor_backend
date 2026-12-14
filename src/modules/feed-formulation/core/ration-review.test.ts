import { describe, expect, it } from 'vitest';
import { FEED_ENGINE_REV, reviewSavedRation } from './ration-review.js';

const req = { roughageMinPercentDm: 40, concentrateMaxPercentDm: 60 };

describe('reviewSavedRation', () => {
  it('a current ration inside the limits needs nothing', () => {
    const r = reviewSavedRation({ engineRev: FEED_ENGINE_REV, safety: { roughagePercentDm: 55, concentratePercentDm: 45 } }, req);
    expect(r).toMatchObject({ stale: false, severity: 'NONE', reasonsBn: [] });
  });
  it('a ration saved before the revision is a soft suggestion', () => {
    const r = reviewSavedRation({ safety: { roughagePercentDm: 55, concentratePercentDm: 45 } }, req);
    expect(r.severity).toBe('SOFT');
    expect(r.stale).toBe(true);
    expect(r.engineRev).toBeNull();
  });
  it('too little fibre is a hard reason, with the numbers', () => {
    const r = reviewSavedRation({ safety: { roughagePercentDm: 26.4, concentratePercentDm: 73.6 } }, req);
    expect(r.severity).toBe('HARD');
    expect(r.reasonsBn.join(' ')).toContain('26');
    expect(r.reasonsBn.length).toBe(2);
  });
  it('survives junk', () => {
    expect(reviewSavedRation(null, undefined).severity).toBe('SOFT');
    expect(reviewSavedRation('x', 5).stale).toBe(true);
  });
});
