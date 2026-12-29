import { NotificationType } from '../../generated/prisma/index.js';
import { createNotificationForUser } from '../../legacy/web/lib/notifications/notification-service.js';
import { getPrisma } from '../../shared/database/prisma.js';

/** One inbox row per user and key. Never throws: a message must not undo a payment. Returns whether a row was written. */
export async function notifyPartner(message: { userId: string; key: string; title: string; body: string }): Promise<boolean> {
  try {
    const sent = await getPrisma().notification.findFirst({
      where: { userId: message.userId, metadataJson: { path: ['packageKey'], equals: message.key } },
      select: { id: true },
    });
    if (sent) return false;
    await createNotificationForUser({
      userId: message.userId,
      type: NotificationType.PAYMENT,
      title: message.title,
      body: message.body,
      metadataJson: { event: 'PARTNER_PACKAGE', packageKey: message.key },
    });
    return true;
  } catch (error) {
    console.error('[partner-packages] notification failed', error);
    return false;
  }
}
