import { createWorker, QueueNames } from '../../infra/queue/index.js';
import { getPrisma } from '../../shared/database/prisma.js';
import { sendInboxPush } from './fcm.service.js';

export function bootstrapInboxPushWorker(): void {
  createWorker<{ notificationId: string }, void>(QueueNames.PUSH, async (job) => {
    if (job.name !== 'inbox-notification') return;
    const db = getPrisma();
    const row = await db.notification.findUnique({ where: { id: job.data.notificationId } });
    if (!row) {
      // The originating transaction may still be committing.
      if (job.attemptsMade < 4) throw new Error('Notification not yet available');
      return;
    }
    const metadata = row.metadataJson;
    const kind = metadata && typeof metadata === 'object' && !Array.isArray(metadata)
      ? String(metadata.kind ?? '') : '';
    // Calls, chat and appointment alerts have dedicated delivery paths.
    if (row.type === 'CHAT' || kind === 'telemed_appointment' || kind === 'chat_message') return;
    const settings = await db.notificationSettings.findUnique({ where: { userId: row.userId } });
    if (settings?.pushEnabled === false || (row.type === 'MARKETING' && !settings?.marketingEnabled) ||
      (row.type === 'REQUEST_UPDATE' && settings?.orderServiceEnabled === false)) return;
    await sendInboxPush(row.userId, row.id, row.type);
  });
}
