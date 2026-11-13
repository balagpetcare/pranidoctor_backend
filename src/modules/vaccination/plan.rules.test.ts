import { describe, expect, it } from 'vitest';

import { authorizationBlockers, ownerState, planItemStatusFor, toOwnerItemView, validateOverride, type OwnerItemSource } from './plan.rules.js';
import type { ProductView } from './product.rules.js';

const pv = (id: string): ProductView => ({ id, primaryName: { bn: 'ব', en: 'Brand' }, genericName: { bn: 'জ', en: 'Generic' }, companyNameBn: null });
const src = (over: Partial<OwnerItemSource> = {}): OwnerItemSource => ({
  id: 'i1',
  diseaseCode: 'D',
  diseaseNameBn: 'রোগ',
  doseNo: 1,
  plannedOnKey: '2026-11-10',
  windowEndKey: '2026-11-15',
  status: 'PLANNED',
  visitKey: 'V1',
  vetNoteBn: null,
  instructionsBn: null,
  ...over,
});

describe('planItemStatusFor', () => {
  it('actionable → PLANNED, needs-human → DEFERRED, finished → not persisted', () => {
    expect(planItemStatusFor('DUE')).toBe('PLANNED');
    expect(planItemStatusFor('OVERDUE')).toBe('PLANNED');
    expect(planItemStatusFor('NEEDS_REVIEW')).toBe('DEFERRED');
    expect(planItemStatusFor('BLOCKED')).toBe('DEFERRED');
    expect(planItemStatusFor('COMPLETE')).toBeNull();
    expect(planItemStatusFor('SKIPPED')).toBeNull();
  });
});

describe('authorizationBlockers', () => {
  it('blocks on undeclared history and rule conflicts, ignores removed items', () => {
    expect(authorizationBlockers([{ engineStatus: 'NEEDS_HISTORY', status: 'DEFERRED' }, { engineStatus: 'CONFLICT', status: 'DEFERRED' }]).sort()).toEqual(['CONFLICTING_RULES', 'HISTORY_NOT_DECLARED']);
    expect(authorizationBlockers([{ engineStatus: 'NEEDS_HISTORY', status: 'REMOVED' }])).toEqual([]);
    expect(authorizationBlockers([{ engineStatus: 'NEEDS_REVIEW', status: 'DEFERRED' }])).toEqual([]);
  });
});

describe('validateOverride', () => {
  it('requires a valid date and a written reason', () => {
    expect(validateOverride({ plannedOnKey: '2026-11-10', reason: 'কারণ আছে' })).toBeNull();
    expect(validateOverride({ plannedOnKey: '2026-11-10', reason: ' ' })).not.toBeNull();
    expect(validateOverride({ plannedOnKey: 'x', reason: 'কারণ আছে' })).not.toBeNull();
    expect(validateOverride({ plannedOnKey: '2026-11-10', windowEndKey: '2026-11-01', reason: 'কারণ আছে' })).not.toBeNull();
  });
});

describe('owner view', () => {
  it('computes state from today and window', () => {
    const base = { plannedOnKey: '2026-11-10', windowEndKey: '2026-11-15', status: 'PLANNED' as const };
    expect(ownerState(base, '2026-11-09')).toBe('UPCOMING');
    expect(ownerState(base, '2026-11-12')).toBe('DUE');
    expect(ownerState(base, '2026-11-16')).toBe('OVERDUE');
    expect(ownerState({ ...base, status: 'COMPLETED' }, '2026-11-16')).toBe('DONE');
  });
  it('hides deferred / removed items and never exposes internal fields', () => {
    expect(toOwnerItemView(src({ status: 'DEFERRED' }), null, [], '2026-11-10')).toBeNull();
    expect(toOwnerItemView(src({ status: 'REMOVED' }), null, [], '2026-11-10')).toBeNull();
    const v = toOwnerItemView(src(), null, [pv('a')], '2026-11-10')!;
    const json = JSON.stringify(v).toLowerCase();
    for (const banned of ['sponsor', 'boost', 'override', 'engine', 'reason', 'verification']) expect(json).not.toContain(banned);
    expect(v.suggestedProducts).toHaveLength(1);
  });
  it('a vet-chosen product replaces suggestions', () => {
    const v = toOwnerItemView(src(), pv('c'), [pv('a')], '2026-11-10')!;
    expect(v.chosenProduct?.id).toBe('c');
    expect(v.suggestedProducts).toEqual([]);
  });
});
