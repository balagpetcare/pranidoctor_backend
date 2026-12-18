import { handlePartnerReadNotification } from '@auth/compat/partner-notifications.adapter.js';

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  return handlePartnerReadNotification(request, id);
}
