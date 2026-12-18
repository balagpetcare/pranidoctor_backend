import { jsonOk } from '../../../legacy/web/lib/api-response.js';
import { listNotificationsForUser, markAllNotificationsRead, markNotificationRead, getNotificationForUser } from '../../../legacy/web/lib/notifications/notification-service.js';
import { requirePartnerUser } from '../../partner-auth/partner-guard.js';

export async function handlePartnerNotifications(request: Request): Promise<Response> {
  const auth = await requirePartnerUser(request);
  if (!auth.ok) return auth.response;
  const { items, total } = await listNotificationsForUser(auth.userId, { limit: 50, offset: 0 });
  return jsonOk({
    items: items.map(({ id, title, body, type, metadataJson, readAt, createdAt }) => ({ id, title, body, type, metadata: metadataJson, readAt, createdAt })),
    total,
  });
}

export async function handlePartnerReadNotification(request: Request, id: string): Promise<Response> {
  const auth = await requirePartnerUser(request);
  if (!auth.ok) return auth.response;
  const result = await markNotificationRead(auth.userId, id);
  if (result.ok === 'NOT_FOUND') return new Response(null, { status: 404 });
  return jsonOk({ notification: result.notification });
}

export async function handlePartnerNotification(request: Request, id: string): Promise<Response> {
  const auth = await requirePartnerUser(request);
  if (!auth.ok) return auth.response;
  const row = await getNotificationForUser(auth.userId, id);
  if (!row) return new Response(null, { status: 404 });
  return jsonOk({ notification: { id: row.id, title: row.title, body: row.body, type: row.type,
    metadata: row.metadataJson, createdAt: row.createdAt, readAt: row.readAt } });
}

export async function handlePartnerReadNotifications(request: Request): Promise<Response> {
  const auth = await requirePartnerUser(request);
  if (!auth.ok) return auth.response;
  return jsonOk(await markAllNotificationsRead(auth.userId));
}
