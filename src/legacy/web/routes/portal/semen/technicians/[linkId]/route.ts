import { handleSemenTechnicianGet, handleSemenTechnicianUpdate } from '@auth/compat/portal-semen-portal.adapter.js';
export const GET = (request: Request, ctx: { params: Promise<Record<string, string>> }) => handleSemenTechnicianGet(request, ctx);
export const PATCH = (request: Request, ctx: { params: Promise<Record<string, string>> }) => handleSemenTechnicianUpdate(request, ctx);
