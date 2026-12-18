import { getPrisma } from '../../../shared/database/prisma.js';
import type { InstantConsultationService } from '../consultation/instant-service.js';

/** Recheck abandoned payment redirects with the gateway. A pending gateway result keeps the slot held. */
export async function reconcileScheduledPayments(
  instant: Pick<InstantConsultationService, 'applyPayment'>,
  now = new Date(),
): Promise<void> {
  const db = getPrisma();
  const due = await db.telemedConsultation.findMany({
    where: { mode: 'SCHEDULED', status: 'PENDING_PAYMENT', updatedAt: { lt: new Date(now.getTime() - 60_000) } },
    select: { id: true, updatedAt: true, payment: { select: { merchantTransactionId: true } } },
    orderBy: { updatedAt: 'asc' }, take: 20,
  });
  for (const row of due) {
    if (!row.payment) continue;
    // Claim each attempt across server instances and rotate unresolved records to the back.
    const claimed = await db.telemedConsultation.updateMany({
      where: { id: row.id, status: 'PENDING_PAYMENT', updatedAt: row.updatedAt },
      data: { updatedAt: now },
    });
    if (!claimed.count) continue;
    try {
      await instant.applyPayment(row.payment.merchantTransactionId);
    } catch {
      // A gateway outage or amount mismatch must never release a possibly paid slot.
    }
  }
}
