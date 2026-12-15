import { getMailProviderStatus, isDevMailOutboxEnabled } from '@modules/partner-auth/partner-mailer.js';
import { listDevMail } from '@modules/partner-auth/dev-mail-outbox.js';
import { requireAdminApiActor } from '@/lib/admin-auth/api-guard.js';
import { jsonError } from '@/lib/api-response.js';

export async function GET(request: Request): Promise<Response> {
  if (!isDevMailOutboxEnabled()) {
    const status = getMailProviderStatus();
    const message = process.env.NODE_ENV === 'production' || process.env.NODE_ENV === 'staging'
      ? 'Not found'
      : `Dev outbox disabled: ${status.reason ?? 'configuration mismatch'}. Set NODE_ENV=development and EMAIL_PROVIDER=dev-outbox, then restart the backend.`;
    return jsonError('DEV_OUTBOX_DISABLED', message, 404);
  }
  const auth = await requireAdminApiActor(request);
  if (!auth.ok) return auth.response;
  if (String(auth.actor.role) !== 'SUPER_ADMIN') return jsonError('FORBIDDEN', 'Super Admin access required', 403);
  return Response.json({ messages: listDevMail() });
}
