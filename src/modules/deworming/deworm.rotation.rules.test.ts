import { describe, expect, it } from 'vitest';

import { nextRotationStep, rotationWalkOrder, type RotationHistoryEvent, type RotationStep } from './deworm.rotation.rules.js';

const steps: RotationStep[] = [
  { stepNo: 1, drugClass: 'Benzimidazole' },
  { stepNo: 2, drugClass: 'Macrocyclic lactone' },
  { stepNo: 3, drugClass: 'Levamisole' },
];
const ev = (drugClass: string | null, administeredOnKey = '2026-01-01'): RotationHistoryEvent => ({ administeredOnKey, drugClass });

describe('nextRotationStep', () => {
  it('no steps authored → null (caller falls back to unrotated behaviour)', () => {
    expect(nextRotationStep([], [])).toBeNull();
    expect(nextRotationStep([ev('Benzimidazole')], [])).toBeNull();
  });

  it('no history → step 1', () => {
    expect(nextRotationStep([], steps)).toEqual({ stepNo: 1, drugClass: 'Benzimidazole' });
  });

  it('last dose matches step 2 of 3 → returns step 3', () => {
    const history = [ev('Benzimidazole', '2026-01-01'), ev('Macrocyclic lactone', '2026-07-01')];
    expect(nextRotationStep(history, steps)).toEqual({ stepNo: 3, drugClass: 'Levamisole' });
  });

  it('last dose matches the last step → wraps to step 1', () => {
    const history = [ev('Macrocyclic lactone', '2026-01-01'), ev('Levamisole', '2026-07-01')];
    expect(nextRotationStep(history, steps)).toEqual({ stepNo: 1, drugClass: 'Benzimidazole' });
  });

  it("last dose's class is not in this plan (legacy data / plan changed) → step 1", () => {
    const history = [ev('Unknown old class', '2026-07-01')];
    expect(nextRotationStep(history, steps)).toEqual({ stepNo: 1, drugClass: 'Benzimidazole' });
  });

  it('only the most recent dated event decides, out-of-order input is sorted first', () => {
    const history = [ev('Levamisole', '2026-09-01'), ev('Benzimidazole', '2026-01-01')];
    expect(nextRotationStep(history, steps)).toEqual({ stepNo: 1, drugClass: 'Benzimidazole' });
  });

  it('events with a null class are ignored', () => {
    const history = [ev('Benzimidazole', '2026-01-01'), ev(null, '2026-08-01')];
    expect(nextRotationStep(history, steps)).toEqual({ stepNo: 2, drugClass: 'Macrocyclic lactone' });
  });
});

describe('rotationWalkOrder', () => {
  it('starts at the given step and wraps through the rest of the cycle', () => {
    expect(rotationWalkOrder(steps, { stepNo: 2, drugClass: 'Macrocyclic lactone' })).toEqual([
      { stepNo: 2, drugClass: 'Macrocyclic lactone' },
      { stepNo: 3, drugClass: 'Levamisole' },
      { stepNo: 1, drugClass: 'Benzimidazole' },
    ]);
  });

  it('unknown start step → original order unchanged', () => {
    expect(rotationWalkOrder(steps, { stepNo: 99, drugClass: 'Nope' })).toEqual(steps);
  });
});
