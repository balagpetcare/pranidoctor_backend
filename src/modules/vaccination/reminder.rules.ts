/**
 * Reminder scheduling (pure). Only items of an AUTHORIZED plan produce reminders.
 * Lead/repeat days are product settings (not clinical) and are passed in so admins can tune them.
 */
import { addDays, type DateKey } from './flock-age.rules.js';

export interface ReminderPolicy {
  /** Days before the due date to send an "upcoming" reminder. */
  upcomingLeadDays: number[];
  /** Days after the window end to repeat an "overdue" reminder. */
  overdueAfterDays: number[];
}

export const DEFAULT_REMINDER_POLICY: ReminderPolicy = { upcomingLeadDays: [3], overdueAfterDays: [1, 7] };

export type ReminderKind = 'UPCOMING' | 'DUE_TODAY' | 'OVERDUE';

export interface ReminderTarget {
  planItemId: string;
  dueOnKey: DateKey;
  windowEndKey: DateKey | null;
  /** Only PLANNED items remind; DEFERRED / REMOVED / COMPLETED do not. */
  itemStatus: 'PLANNED' | 'DEFERRED' | 'REMOVED' | 'COMPLETED';
  planStatus: 'DRAFT' | 'AUTHORIZED' | 'SUPERSEDED' | 'CANCELLED';
  recipientUserId: string;
}

export interface DesiredReminder {
  planItemId: string;
  recipientUserId: string;
  kind: ReminderKind;
  leadDays: number;
  scheduledForKey: DateKey;
  dedupeKey: string;
}

export const reminderDedupeKey = (planItemId: string, recipientUserId: string, kind: ReminderKind, scheduledForKey: DateKey, leadDays: number) =>
  `${planItemId}:${recipientUserId}:${kind}:${leadDays}:${scheduledForKey}`;

/** Reminders that should exist for the target as of `todayKey`. Past dates are never created. */
export function desiredReminders(t: ReminderTarget, todayKey: DateKey, policy: ReminderPolicy = DEFAULT_REMINDER_POLICY): DesiredReminder[] {
  if (t.planStatus !== 'AUTHORIZED' || t.itemStatus !== 'PLANNED') return [];
  const out: DesiredReminder[] = [];
  const push = (kind: ReminderKind, leadDays: number, on: DateKey | null) => {
    if (!on || on < todayKey) return;
    out.push({
      planItemId: t.planItemId,
      recipientUserId: t.recipientUserId,
      kind,
      leadDays,
      scheduledForKey: on,
      dedupeKey: reminderDedupeKey(t.planItemId, t.recipientUserId, kind, on, leadDays),
    });
  };
  for (const lead of policy.upcomingLeadDays) if (lead > 0) push('UPCOMING', lead, addDays(t.dueOnKey, -lead));
  push('DUE_TODAY', 0, t.dueOnKey);
  const base = t.windowEndKey ?? t.dueOnKey;
  for (const after of policy.overdueAfterDays) if (after > 0) push('OVERDUE', after, addDays(base, after));
  return out;
}

export interface ExistingReminder {
  id: string;
  dedupeKey: string;
  status: 'PENDING' | 'SENT' | 'FAILED' | 'CANCELLED' | 'SKIPPED';
}

/** Diff existing vs desired: create the missing, cancel PENDING ones that are no longer wanted. */
export function reconcileReminders(existing: ExistingReminder[], desired: DesiredReminder[]): { toCreate: DesiredReminder[]; toCancelIds: string[] } {
  const have = new Set(existing.map((e) => e.dedupeKey));
  const want = new Set(desired.map((d) => d.dedupeKey));
  return {
    toCreate: desired.filter((d) => !have.has(d.dedupeKey)),
    toCancelIds: existing.filter((e) => e.status === 'PENDING' && !want.has(e.dedupeKey)).map((e) => e.id),
  };
}
