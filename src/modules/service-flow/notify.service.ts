import { NotificationType } from '../../generated/prisma/index.js';
import { getPrisma } from '../../shared/database/prisma.js';
import { createNotificationForUser } from '../../legacy/web/lib/notifications/notification-service.js';
import { sendPartnerSms } from '../partner-auth/partner-sms.js';

import { getSmsTemplates } from './settings.service.js';
import { renderTemplate, type SmsKey } from './sms.rules.js';

export type NotifyInput = {
  userId: string;
  title: string;
  body: string;
  event: string;
  serviceRequestId?: string;
  sms?: { key: SmsKey; vars: Record<string, string | number | undefined> };
};

/** In-app notification + optional SMS. Never throws: a failed message must not undo a booking. */
export async function notifyUser(n: NotifyInput): Promise<void> {
  try {
    await createNotificationForUser({
      userId: n.userId,
      type: NotificationType.REQUEST_UPDATE,
      title: n.title,
      body: n.body,
      metadataJson: { event: n.event, ...(n.serviceRequestId ? { serviceRequestId: n.serviceRequestId } : {}) },
    });
  } catch (e) {
    console.error('[service-flow] notification failed', e);
  }
  if (!n.sms) return;
  try {
    const user = await getPrisma().user.findUnique({ where: { id: n.userId }, select: { phone: true } });
    if (!user?.phone) return;
    const templates = await getSmsTemplates();
    const r = await sendPartnerSms(user.phone, renderTemplate(templates[n.sms.key], n.sms.vars));
    if (!r.ok) console.warn('[service-flow] sms not sent', r.reason);
  } catch (e) {
    console.error('[service-flow] sms failed', e);
  }
}
