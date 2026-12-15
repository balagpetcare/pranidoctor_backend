import { z } from 'zod';
import { getPrisma } from '../../shared/database/prisma.js';
import type { PortalActor } from './portal-auth.service.js';
import { recordAdminAudit } from './portal-audit.js';
const schema = z.object({ subject: z.string().trim().min(3).max(200), description: z.string().trim().min(5).max(5000), priority: z.enum(['LOW','MEDIUM','HIGH','URGENT']).default('MEDIUM') });
const fail = (status:number,code:string,message:string)=>({ok:false as const,status,code,message});
export async function createSemenCompanyTicket(actor: PortalActor, input: unknown, request?: Request) {
  if (actor.organization.type !== 'SEMEN_COMPANY') return fail(403,'WRONG_ORG_TYPE','Not available.');
  const x=schema.safeParse(input); if(!x.success)return fail(422,'INVALID_INPUT','Invalid ticket.');
  const p=getPrisma(); const row=await p.supportTicket.create({data:{organizationId:actor.organization.id,requesterUserId:actor.userId,requesterType:'ORGANIZATION',category:'OTHER',subject:x.data.subject,description:x.data.description,priority:x.data.priority,status:'OPEN',messages:{create:{authorType:'SYSTEM',body:x.data.description}}},select:{id:true,status:true,createdAt:true}});
  await recordAdminAudit({ actorUserId: actor.userId, actorRole: actor.orgRole, action: 'SEMEN_COMPANY_TICKET_CREATE', targetType: 'SupportTicket', targetId: row.id, organizationId: actor.organization.id, ...(request ? { request } : {}) }); return {ok:true as const,value:row};
}
export async function listSemenCompanyTickets(actor: PortalActor) {
  if (actor.organization.type !== 'SEMEN_COMPANY') return fail(403,'WRONG_ORG_TYPE','Not available.');
  const rows=await getPrisma().supportTicket.findMany({where:{organizationId:actor.organization.id},orderBy:{updatedAt:'desc'},take:100,select:{id:true,subject:true,status:true,priority:true,createdAt:true,updatedAt:true,slaDueAt:true}}); return {ok:true as const,value:{items:rows}};
}
export async function replySemenCompanyTicket(actor: PortalActor, ticketId: string, input: unknown, request?: Request) {
  if (actor.organization.type !== 'SEMEN_COMPANY') return fail(403,'WRONG_ORG_TYPE','Not available.');
  const x=z.object({body:z.string().trim().min(1).max(5000)}).safeParse(input); if(!x.success)return fail(422,'INVALID_INPUT','Reply is required.');
  const p=getPrisma(); const t=await p.supportTicket.findFirst({where:{id:ticketId,organizationId:actor.organization.id},select:{id:true,status:true}}); if(!t)return fail(404,'NOT_FOUND','Ticket not found.');
  const msg=await p.supportTicketMessage.create({data:{ticketId,authorType:'CUSTOMER',body:x.data.body},select:{id:true}});
  await p.supportTicket.update({where:{id:ticketId},data:{status:'OPEN'}}); await recordAdminAudit({actorUserId:actor.userId,actorRole:actor.orgRole,action:'SEMEN_COMPANY_TICKET_REPLY',targetType:'SupportTicket',targetId:ticketId,organizationId:actor.organization.id,...(request ? { request } : {})}); return {ok:true as const,value:{messageId:msg.id}};
}
