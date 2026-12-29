import { handleSemenBullControl } from '@auth/compat/portal-semen-portal.adapter.js';

type Ctx = { params: Promise<{ bullId: string }> };

export const GET = (request: Request, ctx: Ctx) => handleSemenBullControl(request, ctx);
