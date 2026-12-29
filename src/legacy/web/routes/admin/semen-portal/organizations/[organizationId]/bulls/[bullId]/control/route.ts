import { handleAdminSemenBullControl } from '@auth/compat/admin-semen-portal.adapter.js';

type Ctx = { params: Promise<{ organizationId: string; bullId: string }> };

export const GET = (request: Request, ctx: Ctx) => handleAdminSemenBullControl(request, ctx);
