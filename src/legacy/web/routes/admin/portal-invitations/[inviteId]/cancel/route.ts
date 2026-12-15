import { handleInvitationAction } from '@auth/compat/admin-portal-invitations.adapter.js';
export const POST = (request: Request, ctx: unknown) => handleInvitationAction(request, ctx as never);
