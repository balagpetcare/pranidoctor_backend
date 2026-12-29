import { handleSemenTemplateBullSet } from '@auth/compat/portal-semen-portal.adapter.js';

type Ctx = { params: Promise<{ templateId: string }> };

export const POST = (request: Request, ctx: Ctx) => handleSemenTemplateBullSet(request, ctx);
