import { describe, expect, it } from 'vitest';

import { isEngineUsableIngredient } from './feed-workflow.rules.js';

describe('isEngineUsableIngredient', () => {
  it('blocks ingredients marked EVIDENCE:UNVERIFIED', () => {
    expect(isEngineUsableIngredient(['EVIDENCE:UNVERIFIED', 'Commercial-BD-Standards'])).toBe(false);
  });
  it('allows verified / proxy ingredients', () => {
    expect(isEngineUsableIngredient(['EVIDENCE:VERIFIED', 'Feedipedia node 1'])).toBe(true);
    expect(isEngineUsableIngredient(['EVIDENCE:PROXY'])).toBe(true);
  });
  it('allows rows without attributions (not marked)', () => {
    expect(isEngineUsableIngredient(null)).toBe(true);
  });
});
