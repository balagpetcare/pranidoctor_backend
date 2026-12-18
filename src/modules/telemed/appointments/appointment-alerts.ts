import { getPrisma } from '../../../shared/database/prisma.js';
import { sendDataPushToUser } from '../../push/fcm.service.js';

/** Durable inbox alerts are deduplicated by a deterministic notification id. */
export async function sweepAppointmentAlerts(now = new Date()): Promise<void> {
  const db = getPrisma();
  const deliver = async (id: string, userId: string, kind: 'instant' | 'scheduled', expiresAt: Date | null) => {
    const alertId = 'appointment_' + kind + '_' + id + '_' + userId;
    const title = kind === 'instant' ? 'জরুরি পরামর্শের অনুরোধ' : 'পরামর্শের সময় হয়েছে';
    const body = kind === 'instant' ? 'একটি নতুন জরুরি অনুরোধ এসেছে। টেলিমেডিসিন খুলুন।' : 'নির্ধারিত পরামর্শে যোগ দিতে অ্যাপ খুলুন।';
    const metadata = { kind: 'telemed_appointment', alertType: kind, consultationId: id };
    const inserted = await db.notification.createMany({ data: [{ id: alertId, userId, title, body, metadataJson: metadata }], skipDuplicates: true });
    if (inserted.count) await sendDataPushToUser(userId, { type: 'appointment_alert', alertId,
      consultationId: id, alertType: kind, ...(expiresAt ? { expiresAt: expiresAt.toISOString() } : {}) }, kind === 'instant' ? 600 : 1200);
  };
  for (const mode of ['INSTANT', 'SCHEDULED'] as const) {
    let cursor: string | undefined;
    while (true) {
      const rows = await db.telemedConsultation.findMany({
        where: mode === 'INSTANT'
          ? { mode, status: 'AWAITING_DOCTOR', respondBy: { gt: now } }
          : { mode, status: { in: ['SCHEDULED', 'IN_PROGRESS'] },
            scheduledStart: { lte: now }, scheduledEnd: { gt: now } },
        select: { id: true, doctorUserId: true, patientUserId: true, respondBy: true, scheduledEnd: true },
        orderBy: { id: 'asc' }, take: 200, ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      });
      // Bound concurrent push requests while allowing large batches to make progress.
      for (let i = 0; i < rows.length; i += 10) {
        await Promise.all(rows.slice(i, i + 10).flatMap(c => mode === 'INSTANT'
          ? [deliver(c.id, c.doctorUserId, 'instant', c.respondBy)]
          : [deliver(c.id, c.doctorUserId, 'scheduled', c.scheduledEnd), deliver(c.id, c.patientUserId, 'scheduled', c.scheduledEnd)]));
      }
      if (rows.length < 200) break;
      cursor = rows[rows.length - 1]!.id;
    }
  }
}
