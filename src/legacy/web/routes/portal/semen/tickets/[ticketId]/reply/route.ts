import { jsonError, jsonOk } from '../../../../../../../../legacy/web/lib/api-response.js';
import { requirePortalActor } from '../../../../../../../modules/portal/portal-guard.js';
import { replySemenCompanyTicket } from '../../../../../../../modules/portal/semen-company-tickets.service.js';
export async function POST(request: Request, ctx: { params: Promise<{ ticketId: string }> }) { const g=await requirePortalActor(request,'support.ticket.write'); if(!g.ok)return g.response; const r=await replySemenCompanyTicket(g.actor,(await ctx.params).ticketId,await request.json().catch(()=>null),request); return r.ok?jsonOk(r.value):jsonError(r.code,r.message,r.status); }
