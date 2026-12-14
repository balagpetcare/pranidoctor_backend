/**
 * Support workspace API (admin panel). SUPPORT, ADMIN and SUPER_ADMIN; what each may do is decided by the capability
 * matrix (`permissions.registry.ts`) and the business rules (`support/support-policy.ts`).
 *
 *   GET  /api/admin/support/dashboard
 *   GET  /api/admin/support/cases?all=1                      tickets + complaints + disputes + violations (read-only)
 *   GET  /api/admin/support/staff                            active staff, for assignment
 *   GET  /api/admin/support/tickets?status=&priority=&assignee=me|none|<id>&overdue=1&escalated=1&q=&page=
 *   POST /api/admin/support/tickets                          { requesterUserId, category, priority?, subject, description }
 *   GET  /api/admin/support/tickets/:ticketId
 *   POST /api/admin/support/tickets/:ticketId/reply          { body }
 *   POST /api/admin/support/tickets/:ticketId/note           { body }        internal only
 *   POST /api/admin/support/tickets/:ticketId/assign         { assigneeId | null }
 *   POST /api/admin/support/tickets/:ticketId/status         { status, resolution? }
 *   POST /api/admin/support/tickets/:ticketId/escalate       { reason }
 *   GET  /api/admin/support/accounts?q=                      masked search
 *   POST /api/admin/support/accounts/:userId/view            { reason }      read-only summary, audited
 *   POST /api/admin/support/accounts/:userId/phone           { reason }      full phone, audited
 *   POST /api/admin/support/accounts/:userId/lock            { reason, hours }   1..72 h, lifts itself
 *   POST /api/admin/support/accounts/:userId/unlock          { reason }
 *   POST /api/admin/support/accounts/:userId/suspend         { reason }      ADMIN only, permanent
 */
import { requireAdminApiActor } from '../../../legacy/web/lib/admin-auth/api-guard.js';
import { jsonError, jsonOk } from '../../../legacy/web/lib/api-response.js';
import { getPrisma } from '../../../shared/database/prisma.js';
import {
  addNote,
  assignTicket,
  changeTicketStatus,
  createTicket,
  dashboard,
  escalateTicket,
  getTicket,
  listTickets,
  lockAccount,
  replyToTicket,
  revealPhone,
  searchAccounts,
  suspendAccount,
  unifiedCases,
  unlockAccount,
  viewAs,
  type SupportActor,
} from '../../support/support-admin.service.js';
import { assertAdminCan, type ServiceInstanceAdminCapability } from '../permissions.registry.js';

type Ctx = { params?: Promise<Record<string, string>> | Record<string, string> };
type Guard = { ok: true; actor: SupportActor } | { ok: false; response: Response };
type Svc<T> = { ok: true; value: T } | { ok: false; status: number; code: string; message: string };

async function guard(request: Request, capability: ServiceInstanceAdminCapability): Promise<Guard> {
  const a = await requireAdminApiActor(request);
  if (!a.ok) return a;
  const role = a.actor.role as string;
  if (role !== 'SUPPORT' && role !== 'ADMIN' && role !== 'SUPER_ADMIN') {
    return { ok: false, response: jsonError('FORBIDDEN', 'এই কাজের অনুমতি নেই।', 403) };
  }
  const denied = assertAdminCan(a.actor, capability, request);
  if (denied) return { ok: false, response: denied as unknown as Response };
  return { ok: true, actor: { id: a.actor.id, role } };
}

async function param(ctx: Ctx | undefined, key: string): Promise<string> {
  const p = await ctx?.params;
  return typeof p?.[key] === 'string' ? (p[key] as string) : '';
}

async function body(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

const out = <T>(r: Svc<T>): Response => (r.ok ? jsonOk(r.value) : jsonError(r.code, r.message, r.status));
const query = (request: Request): Record<string, string> => Object.fromEntries(new URL(request.url).searchParams.entries());

export async function handleDashboard(request: Request): Promise<Response> {
  const g = await guard(request, 'support.ticket.view');
  if (!g.ok) return g.response;
  return out(await dashboard(g.actor));
}

export async function handleCases(request: Request): Promise<Response> {
  const g = await guard(request, 'support.ticket.view');
  if (!g.ok) return g.response;
  const q = query(request);
  return out(await unifiedCases(g.actor, { onlyOpen: q['all'] !== '1' }));
}

export async function handleStaff(request: Request): Promise<Response> {
  const g = await guard(request, 'support.ticket.write');
  if (!g.ok) return g.response;
  const rows = await getPrisma().user.findMany({
    where: { role: { in: ['SUPPORT', 'ADMIN', 'SUPER_ADMIN'] }, status: 'ACTIVE' },
    select: { id: true, email: true, role: true, adminProfile: { select: { displayName: true } } },
    orderBy: { email: 'asc' },
    take: 100,
  });
  return jsonOk({ items: rows.map((u) => ({ id: u.id, role: u.role, label: u.adminProfile?.displayName ?? u.email })) });
}

export async function handleTicketList(request: Request): Promise<Response> {
  const g = await guard(request, 'support.ticket.view');
  if (!g.ok) return g.response;
  return out(await listTickets(g.actor, query(request)));
}

export async function handleTicketCreate(request: Request): Promise<Response> {
  const g = await guard(request, 'support.ticket.write');
  if (!g.ok) return g.response;
  return out(await createTicket(g.actor, await body(request)));
}

export async function handleTicketGet(request: Request, ctx?: Ctx): Promise<Response> {
  const g = await guard(request, 'support.ticket.view');
  if (!g.ok) return g.response;
  return out(await getTicket(g.actor, await param(ctx, 'ticketId')));
}

export async function handleTicketReply(request: Request, ctx?: Ctx): Promise<Response> {
  const g = await guard(request, 'support.ticket.write');
  if (!g.ok) return g.response;
  return out(await replyToTicket(g.actor, await param(ctx, 'ticketId'), await body(request)));
}

export async function handleTicketNote(request: Request, ctx?: Ctx): Promise<Response> {
  const g = await guard(request, 'support.ticket.write');
  if (!g.ok) return g.response;
  return out(await addNote(g.actor, await param(ctx, 'ticketId'), await body(request)));
}

export async function handleTicketAssign(request: Request, ctx?: Ctx): Promise<Response> {
  const g = await guard(request, 'support.ticket.write');
  if (!g.ok) return g.response;
  return out(await assignTicket(g.actor, await param(ctx, 'ticketId'), await body(request)));
}

export async function handleTicketStatus(request: Request, ctx?: Ctx): Promise<Response> {
  const g = await guard(request, 'support.ticket.write');
  if (!g.ok) return g.response;
  return out(await changeTicketStatus(g.actor, await param(ctx, 'ticketId'), await body(request)));
}

export async function handleTicketEscalate(request: Request, ctx?: Ctx): Promise<Response> {
  const g = await guard(request, 'support.ticket.write');
  if (!g.ok) return g.response;
  return out(await escalateTicket(g.actor, await param(ctx, 'ticketId'), await body(request)));
}

export async function handleAccountSearch(request: Request): Promise<Response> {
  const g = await guard(request, 'support.account.view');
  if (!g.ok) return g.response;
  return out(await searchAccounts(g.actor, query(request)['q'] ?? ''));
}

export async function handleAccountView(request: Request, ctx?: Ctx): Promise<Response> {
  const g = await guard(request, 'support.account.view');
  if (!g.ok) return g.response;
  return out(await viewAs(g.actor, await param(ctx, 'userId'), await body(request)));
}

export async function handleAccountPhone(request: Request, ctx?: Ctx): Promise<Response> {
  const g = await guard(request, 'support.account.view');
  if (!g.ok) return g.response;
  return out(await revealPhone(g.actor, await param(ctx, 'userId'), await body(request)));
}

export async function handleAccountLock(request: Request, ctx?: Ctx): Promise<Response> {
  const g = await guard(request, 'support.account.lock');
  if (!g.ok) return g.response;
  return out(await lockAccount(g.actor, await param(ctx, 'userId'), await body(request)));
}

export async function handleAccountUnlock(request: Request, ctx?: Ctx): Promise<Response> {
  const g = await guard(request, 'support.account.lock');
  if (!g.ok) return g.response;
  return out(await unlockAccount(g.actor, await param(ctx, 'userId'), await body(request)));
}

export async function handleAccountSuspend(request: Request, ctx?: Ctx): Promise<Response> {
  const g = await guard(request, 'support.account.suspend');
  if (!g.ok) return g.response;
  return out(await suspendAccount(g.actor, await param(ctx, 'userId'), await body(request)));
}
