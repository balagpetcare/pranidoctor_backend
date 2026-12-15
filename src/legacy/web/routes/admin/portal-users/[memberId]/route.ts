import { handlePortalUserUpdate, handlePortalUserSessions, handleForceReset } from '@auth/compat/admin-portal-users.adapter.js';
export const GET = (request: Request, ctx: unknown) => handlePortalUserSessions(request, ctx as never);
export const POST = (request: Request, ctx: unknown) => handlePortalUserSessions(request, ctx as never);
export const PATCH = (request: Request, ctx: unknown) => handlePortalUserUpdate(request, ctx as never);
export const PUT = (request: Request, ctx: unknown) => handleForceReset(request, ctx as never);
