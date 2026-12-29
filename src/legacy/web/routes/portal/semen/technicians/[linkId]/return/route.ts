import { handleSemenTechnicianReturnStock } from '@auth/compat/portal-semen-portal.adapter.js';
export const POST = (request: Request, ctx: { params: Promise<Record<string, string>> }) => handleSemenTechnicianReturnStock(request, ctx);
