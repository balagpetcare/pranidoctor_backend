import { getPrisma } from '../../shared/database/prisma.js';

import { cancelWithRefund } from './booking.service.js';
import { UNPAID_HOLD_MINUTES } from './policy.rules.js';
import { getPolicy } from './settings.service.js';

export type SweepResult = { expiredUnanswered: number; expiredUnpaid: number; trailRowsDeleted: number };

/**
 * Time-based cleanup. Safe to run any number of times and from several processes:
 * every change is a conditional update.
 *  1. Paid instant/emergency requests nobody confirmed in time → cancelled, full refund to the wallet.
 *  2. Prepaid bookings that were never paid → cancelled after the hold, freeing the slot.
 *  3. Old location trail rows → deleted after the retention period.
 */
export async function runSweep(now = new Date()): Promise<SweepResult> {
  const prisma = getPrisma();
  const policy = await getPolicy();

  const overdue = await prisma.serviceRequest.findMany({
    where: { status: 'PENDING', confirmDeadlineAt: { lte: now } },
    select: { id: true }, take: 200,
  });
  let expiredUnanswered = 0;
  for (const r of overdue) {
    if (await cancelWithRefund(r.id, 'SYSTEM', 'ডাক্তার সময়মতো সাড়া দেননি')) expiredUnanswered++;
  }

  const holdCutoff = new Date(now.getTime() - UNPAID_HOLD_MINUTES * 60_000);
  const unpaid = await prisma.serviceRequest.updateMany({
    where: { status: 'PENDING', paymentMode: { in: ['PREPAID', 'PARTIAL'] }, prepaidBdt: null, createdAt: { lte: holdCutoff } },
    data: { status: 'CANCELLED', cancelledAt: now, cancelReason: 'পেমেন্ট সম্পন্ন হয়নি' },
  });

  const trailCutoff = new Date(now.getTime() - policy.trailRetentionDays * 86_400_000);
  const trail = await prisma.providerLocationPoint.deleteMany({ where: { recordedAt: { lt: trailCutoff } } });

  return { expiredUnanswered, expiredUnpaid: unpaid.count, trailRowsDeleted: trail.count };
}

let timer: NodeJS.Timeout | null = null;

/** Starts the periodic sweep inside a long-running process (the worker). */
export function startSweeper(intervalMs = 30_000, onError: (e: unknown) => void = console.error): () => void {
  if (timer) return () => undefined;
  let running = false;
  timer = setInterval(() => {
    if (running) return;
    running = true;
    runSweep()
      .catch(onError)
      .finally(() => { running = false; });
  }, intervalMs);
  timer.unref?.();
  return () => {
    if (timer) clearInterval(timer);
    timer = null;
  };
}
