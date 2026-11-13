/**
 * Deworming reminder persistence + dispatch. Same rules as the vaccination reminders: reminders exist
 * only for PLANNED items of an AUTHORIZED plan and are reconciled whenever the plan or its items change.
 * Dispatch is idempotent across processes (conditional claim). The scheduling maths is shared.
 */
import { getPrisma } from '../../shared/database/prisma.js';
import { notifyUser } from '../service-flow/notify.service.js';
import { addDays, keyFromDbDate, todayKey, type DateKey } from '../vaccination/flock-age.rules.js';
import { DEFAULT_REMINDER_POLICY, desiredReminders, reconcileReminders, type ReminderKind } from '../vaccination/reminder.rules.js';

const toDbDate = (key: DateKey): Date => new Date(`${key}T00:00:00.000Z`);

/** Reminders missed by more than this many days are skipped instead of sent late. */
export const STALE_DEWORM_REMINDER_DAYS = 3;

export async function syncDewormPlanReminders(planId: string, now: Date = new Date()): Promise<{ created: number; cancelled: number }> {
  const prisma = getPrisma();
  const plan = await prisma.dewormPlan.findUnique({ where: { id: planId }, include: { items: true } });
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
    const existing = await prisma.dewormReminder.findMany({ where: { planItemId: item.id }, select: { id: true, dedupeKey: true, status: true } });
    const diff = reconcileReminders(existing, desired);
    if (diff.toCreate.length > 0) {
      const r = await prisma.dewormReminder.createMany({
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
      const r = await prisma.dewormReminder.updateMany({ where: { id: { in: diff.toCancelIds }, status: 'PENDING' }, data: { status: 'CANCELLED' } });
      cancelled += r.count;
    }
  }
  return { created, cancelled };
}

const dmy = (key: DateKey) => key.split('-').reverse().join('/');

function messageFor(kind: ReminderKind, label: string, target: string, dueKey: DateKey): { title: string; body: string } {
  switch (kind) {
    case 'UPCOMING':
      return { title: 'কৃমিনাশকের সময় আসছে', body: `${label}-এর ${target} কৃমিনাশক ${dmy(dueKey)} তারিখে দিতে হবে।` };
    case 'DUE_TODAY':
      return { title: 'আজ কৃমিনাশকের দিন', body: `${label}-এর ${target} কৃমিনাশক আজ দেওয়ার কথা।` };
    case 'OVERDUE':
      return { title: 'কৃমিনাশক বাকি আছে', body: `${label}-এর ${target} কৃমিনাশকের সময় পেরিয়ে গেছে। ডাক্তারের সাথে যোগাযোগ করুন।` };
  }
}

async function subjectLabel(kind: 'ANIMAL_PROFILE' | 'LIVESTOCK' | 'FLOCK', id: string): Promise<string> {
  const prisma = getPrisma();
  if (kind === 'ANIMAL_PROFILE') return (await prisma.animalProfile.findUnique({ where: { id }, select: { name: true } }))?.name ?? 'প্রাণী';
  if (kind === 'LIVESTOCK') return (await prisma.livestock.findUnique({ where: { id }, select: { name: true } }))?.name ?? 'প্রাণী';
  return (await prisma.flock.findUnique({ where: { id }, select: { name: true } }))?.name ?? 'ফ্লক';
}

export type DewormDispatchResult = { sent: number; cancelled: number; skippedStale: number };

export async function dispatchDueDewormReminders(now: Date = new Date()): Promise<DewormDispatchResult> {
  const prisma = getPrisma();
  const today = todayKey(now);
  const due = await prisma.dewormReminder.findMany({
    where: { status: 'PENDING', scheduledFor: { lte: toDbDate(today) } },
    orderBy: { scheduledFor: 'asc' },
    take: 200,
    include: { planItem: { include: { plan: true, target: { select: { nameBn: true } } } } },
  });
  const result: DewormDispatchResult = { sent: 0, cancelled: 0, skippedStale: 0 };

  for (const r of due) {
    const item = r.planItem;
    if (item.plan.status !== 'AUTHORIZED' || item.status !== 'PLANNED') {
      const c = await prisma.dewormReminder.updateMany({ where: { id: r.id, status: 'PENDING' }, data: { status: 'CANCELLED' } });
      result.cancelled += c.count;
      continue;
    }
    if (keyFromDbDate(r.scheduledFor) < (addDays(today, -STALE_DEWORM_REMINDER_DAYS) as DateKey)) {
      const c = await prisma.dewormReminder.updateMany({ where: { id: r.id, status: 'PENDING' }, data: { status: 'SKIPPED' } });
      result.skippedStale += c.count;
      continue;
    }
    const claim = await prisma.dewormReminder.updateMany({ where: { id: r.id, status: 'PENDING' }, data: { status: 'SENT', sentAt: now, attempts: { increment: 1 } } });
    if (claim.count === 0) continue; // another process took it
    const label = await subjectLabel(item.plan.subjectKind, item.plan.subjectId);
    const msg = messageFor(r.kind, label, item.target.nameBn, keyFromDbDate(item.plannedOn));
    await notifyUser({ userId: r.recipientUserId, title: msg.title, body: msg.body, event: 'DEWORMING_REMINDER' });
    result.sent++;
  }
  return result;
}

let timer: NodeJS.Timeout | null = null;

/** Periodic dispatch inside the worker/server process. Safe to run on several instances. */
export function startDewormSweeper(intervalMs = 5 * 60_000, onError: (e: unknown) => void = console.error): () => void {
  if (timer) return () => undefined;
  let running = false;
  timer = setInterval(() => {
    if (running) return;
    running = true;
    dispatchDueDewormReminders()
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
