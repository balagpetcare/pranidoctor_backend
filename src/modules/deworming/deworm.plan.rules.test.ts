import { describe, expect, it } from 'vitest';

import type { DewormItemReason, DewormItemStatus } from './deworming.engine.js';
import {
  DEWORM_REASON_LABEL_BN,
  dewormAuthorizationBlockers,
  dewormOwnerState,
  dewormPlanItemStatusFor,
  findDewormEngineItem,
  pickLatestWeight,
  startNotInPast,
  toOwnerDewormItemView,
  type OwnerDewormItemSource,
} from './deworm.plan.rules.js';

describe('dewormPlanItemStatusFor', () => {
  it('actionable and weight-gated items become PLANNED tasks', () => {
    for (const s of ['UPCOMING', 'DUE', 'OVERDUE', 'NEEDS_WEIGHT'] as DewormItemStatus[]) expect(dewormPlanItemStatusFor(s)).toBe('PLANNED');
  });
  it('items needing a human are DEFERRED, never PLANNED', () => {
    for (const s of ['NEEDS_HISTORY', 'NEEDS_REVIEW', 'DEFERRED', 'BLOCKED', 'CONFLICT'] as DewormItemStatus[]) expect(dewormPlanItemStatusFor(s)).toBe('DEFERRED');
  });
  it('complete and on-indication-only items are not persisted as tasks', () => {
    expect(dewormPlanItemStatusFor('COMPLETE')).toBeNull();
    expect(dewormPlanItemStatusFor('NOT_ROUTINE')).toBeNull();
  });
});

describe('dewormAuthorizationBlockers', () => {
  it('blocks on undeclared history and rule conflicts, ignoring removed items', () => {
    const b = dewormAuthorizationBlockers([
      { engineStatus: 'NEEDS_HISTORY', status: 'DEFERRED' },
      { engineStatus: 'CONFLICT', status: 'DEFERRED' },
      { engineStatus: 'CONFLICT', status: 'REMOVED' },
    ]);
    expect(b.sort()).toEqual(['CONFLICTING_RULES', 'HISTORY_NOT_DECLARED']);
    expect(dewormAuthorizationBlockers([{ engineStatus: 'NEEDS_HISTORY', status: 'REMOVED' }])).toEqual([]);
    expect(dewormAuthorizationBlockers([{ engineStatus: 'NEEDS_WEIGHT', status: 'PLANNED' }])).toEqual([]);
  });
});

describe('owner view', () => {
  const src = (over: Partial<OwnerDewormItemSource> = {}): OwnerDewormItemSource => ({
    id: 'i1', targetCode: 'GI', targetNameBn: 'কৃমি', treatmentNo: 2, plannedOnKey: '2026-12-10', windowEndKey: '2026-12-20',
    status: 'PLANNED', vetNoteBn: null, instructionsBn: 'লেবেল দেখুন', engineReasons: [], ...over,
  });
  it('shows only planned/completed items', () => {
    expect(toOwnerDewormItemView(src({ status: 'DEFERRED' }), '2026-12-01')).toBeNull();
    expect(toOwnerDewormItemView(src({ status: 'REMOVED' }), '2026-12-01')).toBeNull();
    expect(toOwnerDewormItemView(src(), '2026-12-01')?.state).toBe('UPCOMING');
  });
  it('flags a needed weight and exposes only label-check reminders, not other engine reasons', () => {
    const reasons: DewormItemReason[] = ['WEIGHT_STALE', 'CHECK_PRODUCT_MILK_WITHDRAWAL', 'HISTORY_UNVERIFIED', 'RULE_INCOMPLETE'];
    const v = toOwnerDewormItemView(src({ engineReasons: reasons }), '2026-12-12');
    expect(v?.needsWeight).toBe(true);
    expect(v?.labelChecksBn).toEqual([DEWORM_REASON_LABEL_BN.CHECK_PRODUCT_MILK_WITHDRAWAL]);
    expect(JSON.stringify(v)).not.toContain('HISTORY_UNVERIFIED');
    expect(Object.keys(v ?? {}).sort()).toEqual(['id', 'instructionsBn', 'labelChecksBn', 'needsWeight', 'plannedOnKey', 'state', 'targetCode', 'targetNameBn', 'treatmentNo', 'vetNoteBn', 'windowEndKey']);
  });
  it('a completed item never asks for weight', () => {
    expect(toOwnerDewormItemView(src({ status: 'COMPLETED', engineReasons: ['WEIGHT_MISSING'] }), '2026-12-12')?.needsWeight).toBe(false);
  });
  it('state follows the window', () => {
    const base = { status: 'PLANNED' as const, plannedOnKey: '2026-12-10', windowEndKey: '2026-12-20' };
    expect(dewormOwnerState(base, '2026-12-09')).toBe('UPCOMING');
    expect(dewormOwnerState(base, '2026-12-20')).toBe('DUE');
    expect(dewormOwnerState(base, '2026-12-21')).toBe('OVERDUE');
    expect(dewormOwnerState({ ...base, status: 'COMPLETED' }, '2027-01-01')).toBe('DONE');
  });
});

describe('findDewormEngineItem', () => {
  const mk = (ruleVersionId: string, targetCode: string, treatmentNo: number | null) => ({ ruleVersionId, ruleCode: 'R', targetCode, treatmentNo, dueOnKey: null, windowEndKey: null, status: 'DUE' as const, source: 'SCHEDULE' as const, reasons: [], basedOnUnverified: false, instructionsBn: null });
  it('prefers the exact rule version + treatment number', () => {
    const items = [mk('a', 'GI', 1), mk('b', 'GI', 1), mk('b', 'GI', 2)];
    expect(findDewormEngineItem(items, 'b', 'GI', 2)).toBe(items[2]);
    expect(findDewormEngineItem(items, 'b', 'GI', 9)).toBe(items[1]);
    expect(findDewormEngineItem(items, null, 'GI', 1)).toBe(items[0]);
  });
});

describe('pickLatestWeight', () => {
  it('takes the newest valid weight and ignores junk', () => {
    expect(pickLatestWeight([{ kg: 20, measuredOnKey: '2026-10-01' }, { kg: 24, measuredOnKey: '2026-11-01' }, { kg: 0, measuredOnKey: '2026-12-01' }, { kg: 30, measuredOnKey: 'bad' }, null])).toEqual({ kg: 24, measuredOnKey: '2026-11-01' });
    expect(pickLatestWeight([])).toBeNull();
    expect(pickLatestWeight([{ kg: Number.NaN, measuredOnKey: '2026-11-01' }])).toBeNull();
  });
});

describe('startNotInPast', () => {
  it('moves a date in the past to today with a short grace window', () => {
    expect(startNotInPast({ plannedOnKey: '2024-08-14', windowEndKey: null }, '2026-11-29')).toEqual({ plannedOnKey: '2026-11-29', windowEndKey: '2026-12-02' });
  });
  it('keeps a future date as it is', () => {
    expect(startNotInPast({ plannedOnKey: '2026-12-10', windowEndKey: '2026-12-15' }, '2026-11-29')).toEqual({ plannedOnKey: '2026-12-10', windowEndKey: '2026-12-15' });
  });
  it('is due (not late) on the day it is set up', () => {
    const d = startNotInPast({ plannedOnKey: '2024-08-14', windowEndKey: '2024-09-01' }, '2026-11-29');
    expect(dewormOwnerState({ status: 'PLANNED', ...d }, '2026-11-29')).toBe('DUE');
  });
});
