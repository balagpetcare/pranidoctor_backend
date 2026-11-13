import { describe, expect, it } from 'vitest';

import { canMoveSet, checkPriceProposal, pickRegionalPrices } from './feed-workflow.rules.js';

describe('requirement set workflow', () => {
  it('follows draft → review → active → superseded', () => {
    expect(canMoveSet('DRAFT', 'IN_REVIEW')).toBe(true);
    expect(canMoveSet('IN_REVIEW', 'ACTIVE')).toBe(true);
    expect(canMoveSet('ACTIVE', 'SUPERSEDED')).toBe(true);
  });
  it('never skips review or revives old sets', () => {
    expect(canMoveSet('DRAFT', 'ACTIVE')).toBe(false);
    expect(canMoveSet('ACTIVE', 'DRAFT')).toBe(false);
    expect(canMoveSet('SUPERSEDED', 'ACTIVE')).toBe(false);
    expect(canMoveSet('WITHDRAWN', 'DRAFT')).toBe(false);
  });
});

describe('checkPriceProposal', () => {
  it('rejects non-positive and absurd prices', () => {
    expect(checkPriceProposal(0, null)).not.toBeNull();
    expect(checkPriceProposal(Number.NaN, null)).not.toBeNull();
    expect(checkPriceProposal(200_000, null)).not.toBeNull();
  });
  it('flags a jump of more than 5x either way', () => {
    expect(checkPriceProposal(60, 10)).not.toBeNull();
    expect(checkPriceProposal(1, 10)).not.toBeNull();
    expect(checkPriceProposal(12, 10)).toBeNull();
    expect(checkPriceProposal(12, null)).toBeNull();
  });
});

describe('pickRegionalPrices', () => {
  const rows = [
    { ingredientCode: 'A', regionKey: '', p: 10 },
    { ingredientCode: 'A', regionKey: 'dhaka', p: 12 },
    { ingredientCode: 'B', regionKey: '', p: 5 },
    { ingredientCode: 'C', regionKey: 'sylhet', p: 9 },
  ];
  it('prefers the regional row and ignores other regions', () => {
    const r = pickRegionalPrices(rows, 'dhaka');
    expect(r.find((x) => x.ingredientCode === 'A')!.p).toBe(12);
    expect(r.find((x) => x.ingredientCode === 'B')!.p).toBe(5);
    expect(r.find((x) => x.ingredientCode === 'C')).toBeUndefined();
  });
  it('falls back to nationwide when no region is given', () => {
    expect(pickRegionalPrices(rows, '').find((x) => x.ingredientCode === 'A')!.p).toBe(10);
  });
});
