import { describe, expect, it } from 'vitest';

import { authorizationBlockers, isAutoReleasable, sequenceReleases, ownerState, planItemStatusFor, toOwnerItemView, validateOverride, type OwnerItemSource } from './plan.rules.js';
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

describe('system release', () => {
  it('only plain schedule statuses are released without a vet', () => {
    for (const ok of ['UPCOMING', 'DUE', 'OVERDUE']) expect(isAutoReleasable(ok)).toBe(true);
    for (const no of ['NEEDS_HISTORY', 'NEEDS_REVIEW', 'CONFLICT', 'DEFERRED', 'BLOCKED', 'COMPLETE', 'SKIPPED']) expect(isAutoReleasable(no)).toBe(false);
  });
  const it_ = (id: string, plannedOnKey: string, diseaseCode: string, windowEndKey: string | null = null) => ({ id, plannedOnKey, windowEndKey, diseaseCode, doseNo: 1 });
  it('spaces different vaccines one after another', () => {
    const r = sequenceReleases([it_('a', '2026-11-16', 'FMD'), it_('b', '2026-11-16', 'HS'), it_('c', '2026-11-16', 'BQ')], '2026-11-16', 7);
    // same engine date → ordered by disease code: BQ, FMD, HS
    expect(r.get('c')?.releaseOnKey).toBe('2026-11-16');
    expect(r.get('a')?.releaseOnKey).toBe('2026-11-23');
    expect(r.get('b')?.releaseOnKey).toBe('2026-11-30');
    expect(r.get('b')?.shifted).toBe(true);
  });
  it('never moves an item earlier than the engine date', () => {
    const r = sequenceReleases([it_('a', '2026-11-16', 'FMD'), it_('b', '2027-02-01', 'HS')], '2026-11-16', 7);
    expect(r.get('b')?.releaseOnKey).toBe('2027-02-01');
    expect(r.get('b')?.shifted).toBe(false);
  });
  it('overdue items count from today, not from the past', () => {
    const r = sequenceReleases([it_('a', '2026-10-01', 'FMD'), it_('b', '2026-10-02', 'HS')], '2026-11-16', 7);
    expect(r.get('a')?.releaseOnKey).toBe('2026-10-01');
    expect(r.get('b')?.releaseOnKey).toBe('2026-11-23');
  });
  it('a full window keeps its own end date', () => {
    const r = sequenceReleases([it_('a', '2026-11-16', 'FMD'), it_('b', '2026-11-16', 'HS', '2026-11-18')], '2026-11-16', 7);
    expect(r.get('b')?.releaseOnKey).toBe('2026-11-18');
  });
  it('gap 0 leaves engine dates alone', () => {
    const r = sequenceReleases([it_('a', '2026-11-16', 'FMD'), it_('b', '2026-11-16', 'HS')], '2026-11-16', 0);
    expect(r.get('b')?.shifted).toBe(false);
  });
});
