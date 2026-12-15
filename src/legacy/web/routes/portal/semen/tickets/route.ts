import { jsonError, jsonOk } from '../../../../../../legacy/web/lib/api-response.js';
import { requirePortalActor } from '../../../../../modules/portal/portal-guard.js';
import { createSemenCompanyTicket, listSemenCompanyTickets } from '../../../../../modules/portal/semen-company-tickets.service.js';
export async function GET(request: Request) { const g=await requirePortalActor(request,'support.ticket.view'); if(!g.ok)return g.response; const r=await listSemenCompanyTickets(g.actor); return r.ok?jsonOk(r.value):jsonError(r.code,r.message,r.status); }
export async function POST(request: Request) { const g=await requirePortalActor(request,'support.ticket.write'); if(!g.ok)return g.response; const r=await createSemenCompanyTicket(g.actor,await request.json().catch(()=>null),request); return r.ok?jsonOk(r.value,{status:201}):jsonError(r.code,r.message,r.status); }
