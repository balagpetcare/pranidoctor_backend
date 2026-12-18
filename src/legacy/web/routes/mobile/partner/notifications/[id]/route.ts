import { handlePartnerNotification } from '@auth/compat/partner-notifications.adapter.js';
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  return handlePartnerNotification(request, (await context.params).id);
}
