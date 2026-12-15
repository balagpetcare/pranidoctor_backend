import { handleOrganizationSessions } from '@auth/compat/admin-portal-users.adapter.js';
export const POST = (request: Request, ctx: unknown) => handleOrganizationSessions(request, ctx as never);
