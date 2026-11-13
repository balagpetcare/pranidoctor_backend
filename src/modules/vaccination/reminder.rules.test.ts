import { describe, expect, it } from 'vitest';

import { desiredReminders, reconcileReminders, type ReminderTarget } from './reminder.rules.js';

const target = (over: Partial<ReminderTarget> = {}): ReminderTarget => ({
  planItemId: 'pi1',
  dueOnKey: '2026-11-20',
  windowEndKey: '2026-11-25',
  itemStatus: 'PLANNED',
  planStatus: 'AUTHORIZED',
  recipientUserId: 'u1',
  ...over,
});
const policy = { upcomingLeadDays: [3], overdueAfterDays: [1, 7] };

describe('desiredReminders', () => {
  it('creates upcoming, due-today and overdue reminders from the right dates', () => {
    const r = desiredReminders(target(), '2026-11-09', policy);
    expect(r.map((x) => [x.kind, x.scheduledForKey])).toEqual([
      ['UPCOMING', '2026-11-17'],
      ['DUE_TODAY', '2026-11-20'],
      ['OVERDUE', '2026-11-26'],
      ['OVERDUE', '2026-12-02'],
    ]);
  });
  it('never creates past reminders', () => {
    const r = desiredReminders(target(), '2026-11-21', policy);
    expect(r.map((x) => x.kind)).toEqual(['OVERDUE', 'OVERDUE']);
  });
  it('only AUTHORIZED plans and PLANNED items remind', () => {
    expect(desiredReminders(target({ planStatus: 'DRAFT' }), '2026-11-09', policy)).toEqual([]);
    expect(desiredReminders(target({ planStatus: 'SUPERSEDED' }), '2026-11-09', policy)).toEqual([]);
    expect(desiredReminders(target({ itemStatus: 'COMPLETED' }), '2026-11-09', policy)).toEqual([]);
    expect(desiredReminders(target({ itemStatus: 'DEFERRED' }), '2026-11-09', policy)).toEqual([]);
  });
  it('dedupe keys are unique per reminder', () => {
    const keys = desiredReminders(target(), '2026-11-09', policy).map((x) => x.dedupeKey);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe('reconcileReminders', () => {
  it('creates only missing and cancels only PENDING ones no longer wanted', () => {
    const want = desiredReminders(target(), '2026-11-09', policy);
    const first = want[0]!;
    const existing = [
      { id: 'r1', dedupeKey: first.dedupeKey, status: 'PENDING' as const },
      { id: 'r2', dedupeKey: 'stale', status: 'PENDING' as const },
      { id: 'r3', dedupeKey: 'stale-sent', status: 'SENT' as const },
    ];
    const diff = reconcileReminders(existing, want);
    expect(diff.toCancelIds).toEqual(['r2']);
    expect(diff.toCreate).toHaveLength(want.length - 1);
  });
  it('completed item cancels everything pending', () => {
    const want = desiredReminders(target({ itemStatus: 'COMPLETED' }), '2026-11-09', policy);
    expect(reconcileReminders([{ id: 'r1', dedupeKey: 'x', status: 'PENDING' }], want).toCancelIds).toEqual(['r1']);
  });
});
