import { describe, expect, it } from 'vitest';
import { canDecide, summarizeRequest, validateStageChangePayload } from './change-request.rules.js';

describe('change requests', () => {
  it('decides only pending requests', () => {
    expect(canDecide('PENDING')).toBe(true);
    for (const s of ['APPROVED', 'REJECTED', 'CANCELLED']) expect(canDecide(s)).toBe(false);
  });
  it('validates a stage change payload', () => {
    expect(validateStageChangePayload({ stage: 'DRY', note: ' দুধ কমেছে ' })).toEqual({ stage: 'DRY', note: 'দুধ কমেছে' });
    expect(validateStageChangePayload({ stage: 'NOPE' })).toBeNull();
    expect(validateStageChangePayload(null)).toBeNull();
  });
  it('summarizes', () => {
    expect(summarizeRequest('ANIMAL_CREATE', { name: 'লাল' }, null)).toContain('লাল');
    expect(summarizeRequest('STAGE_CHANGE', { stage: 'DRY' }, 'ভজন')).toContain('ভজন');
  });
});
