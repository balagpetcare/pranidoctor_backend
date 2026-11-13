/**
 * Reminder persistence + dispatch. Reminders exist only for PLANNED items of an AUTHORIZED plan and
 * are reconciled whenever the plan or its items change (supersede / complete / remove → cancel).
 * Dispatch is idempotent across processes: a reminder is claimed with a conditional update.
 */
import { getPrisma } from '../../shared/database/prisma.js';
import { notifyUser } from '../service-flow/notify.service.js';

import { addDays, keyFromDbDate, todayKey, type DateKey } from './flock-age.rules.js';
import { DEFAULT_REMINDER_POLICY, desiredReminders, reconcileReminders, type ReminderKind } from './reminder.rules.js';

const toDbDate = (key: DateKey): Date => new Date(`${key}T00:00:00.000Z`);

/** Reminders missed by more than this many days are skipped instead of sent late (product setting). */
export const STALE_REMINDER_DAYS = 3;

export async function syncPlanReminders(planId: string, now: Date = new Date()): Promise<{ created: number; cancelled: number }> {
  const prisma = getPrisma();
  const plan = await prisma.vaccinationPlan.findUnique({ where: { id: planId }, include: { items: true } });
  if (!plan) return { created: 0, cancelled: 0 };
  const customer = await prisma.customerProfile.findUnique({ where: { id: plan.customerId }, select: { userId: true } });
  if (!customer) return { created: 0, cancelled: 0 };

  const today = todayKey(now);
  let created = 0;
  let cancelled = 0;
  for (const item of plan.items) {
    const desired = desiredReminders(
      {
        planItemId: item.id,
        dueOnKey: keyFromDbDate(item.plannedOn),
        windowEndKey: item.windowEndOn ? keyFromDbDate(item.windowEndOn) : null,
        itemStatus: item.status,
        planStatus: plan.status,
        recipientUserId: customer.userId,
      },
      today,
      DEFAULT_REMINDER_POLICY,
    );
    const existing = await prisma.vaccineReminder.findMany({ where: { planItemId: item.id }, select: { id: true, dedupeKey: true, status: true } });
    const diff = reconcileReminders(existing, desired);
    if (diff.toCreate.length > 0) {
      const r = await prisma.vaccineReminder.createMany({
        skipDuplicates: true,
        data: diff.toCreate.map((d) => ({
          planItemId: d.planItemId,
          recipientUserId: d.recipientUserId,
          kind: d.kind,
          leadDays: d.leadDays,
          scheduledFor: toDbDate(d.scheduledForKey),
          dedupeKey: d.dedupeKey,
        })),
      });
      created += r.count;
    }
    if (diff.toCancelIds.length > 0) {
      const r = await prisma.vaccineReminder.updateMany({ where: { id: { in: diff.toCancelIds }, status: 'PENDING' }, data: { status: 'CANCELLED' } });
      cancelled += r.count;
    }
  }
  return { created, cancelled };
}

const dmy = (key: DateKey) => key.split('-').reverse().join('/');

function messageFor(kind: ReminderKind, label: string, disease: string, dueKey: DateKey): { title: string; body: string } {
  switch (kind) {
    case 'UPCOMING':
      return { title: 'টিকার সময় আসছে', body: `${label}-এর ${disease} টিকা ${dmy(dueKey)} তারিখে দিতে হবে।` };
    case 'DUE_TODAY':
      return { title: 'আজ টিকার দিন', body: `${label}-এর ${disease} টিকা আজ দেওয়ার কথা।` };
    case 'OVERDUE':
      return { title: 'টিকা বাকি আছে', body: `${label}-এর ${disease} টিকার সময় পেরিয়ে গেছে। ডাক্তারের সাথে যোগাযোগ করুন।` };
  }
}

async function subjectLabel(kind: 'ANIMAL_PROFILE' | 'LIVESTOCK' | 'FLOCK', id: string): Promise<string> {
  const prisma = getPrisma();
  if (kind === 'ANIMAL_PROFILE') return (await prisma.animalProfile.findUnique({ where: { id }, select: { name: true } }))?.name ?? 'প্রাণী';
  if (kind === 'LIVESTOCK') return (await prisma.livestock.findUnique({ where: { id }, select: { name: true } }))?.name ?? 'প্রাণী';
  return (await prisma.flock.findUnique({ where: { id }, select: { name: true } }))?.name ?? 'ফ্লক';
}

export type DispatchResult = { sent: number; cancelled: number; skippedStale: number };

export async function dispatchDueReminders(now: Date = new Date()): Promise<DispatchResult> {
  const prisma = getPrisma();
  const today = todayKey(now);
  const due = await prisma.vaccineReminder.findMany({
    where: { status: 'PENDING', scheduledFor: { lte: toDbDate(today) } },
    orderBy: { scheduledFor: 'asc' },
    take: 200,
    include: { planItem: { include: { plan: true, disease: { select: { nameBn: true } } } } },
  });
  const result: DispatchResult = { sent: 0, cancelled: 0, skippedStale: 0 };

  for (const r of due) {
    const item = r.planItem;
    if (item.plan.status !== 'AUTHORIZED' || item.status !== 'PLANNED') {
      const c = await prisma.vaccineReminder.updateMany({ where: { id: r.id, status: 'PENDING' }, data: { status: 'CANCELLED' } });
      result.cancelled += c.count;
      continue;
    }
    if (keyFromDbDate(r.scheduledFor) < addDays(today, -STALE_REMINDER_DAYS)!) {
      const c = await prisma.vaccineReminder.updateMany({ where: { id: r.id, status: 'PENDING' }, data: { status: 'SKIPPED' } });
      result.skippedStale += c.count;
      continue;
    }
    const claim = await prisma.vaccineReminder.updateMany({ where: { id: r.id, status: 'PENDING' }, data: { status: 'SENT', sentAt: now, attempts: { increment: 1 } } });
    if (claim.count === 0) continue; // another process took it
    const label = await subjectLabel(item.plan.subjectKind, item.plan.subjectId);
    const msg = messageFor(r.kind, label, item.disease.nameBn, keyFromDbDate(item.plannedOn));
    await notifyUser({ userId: r.recipientUserId, title: msg.title, body: msg.body, event: 'VACCINATION_REMINDER' });
    result.sent++;
  }
  return result;
}

let timer: NodeJS.Timeout | null = null;

/** Periodic dispatch inside the worker process. Safe to run on several instances. */
export function startVaccinationSweeper(intervalMs = 5 * 60_000, onError: (e: unknown) => void = console.error): () => void {
  if (timer) return () => undefined;
  let running = false;
  timer = setInterval(() => {
    if (running) return;
    running = true;
    dispatchDueReminders()
      .catch(onError)
      .finally(() => {
        running = false;
      });
  }, intervalMs);
  timer.unref?.();
  return () => {
    if (timer) clearInterval(timer);
    timer = null;
  };
}
