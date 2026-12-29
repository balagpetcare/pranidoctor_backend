import { handleAdminSemenBullControlList } from '@auth/compat/admin-semen-portal.adapter.js';

type Ctx = { params: Promise<{ organizationId: string }> };

export const GET = (request: Request, ctx: Ctx) => handleAdminSemenBullControlList(request, ctx);
