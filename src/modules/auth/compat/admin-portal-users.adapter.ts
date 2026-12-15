import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';

import { OrgMemberRole, UserStatus } from '../../../generated/prisma/index.js';
import { requireAdminApiActor } from '../../../legacy/web/lib/admin-auth/api-guard.js';
import { jsonError, jsonOk } from '../../../legacy/web/lib/api-response.js';
import { getPrisma } from '../../../shared/database/prisma.js';
import { recordAdminAudit } from '../../portal/portal-audit.js';
import { revokePortalSessionsForOrganization, revokePortalSessionsForUser } from '../../portal/portal-session.service.js';
import { sendPartnerMail } from '../../partner-auth/partner-mailer.js';
import { requestPasswordReset } from '../../partner-auth/password-reset.service.js';

type Ctx = { params?: Promise<Record<string, string>> | Record<string, string> };
const fail = (code: string, message: string, status = 400) => jsonError(code, message, status);
async function id(ctx: Ctx | undefined, key: string) { const p = await ctx?.params; return typeof p?.[key] === 'string' ? p[key] : ''; }
async function body(request: Request) { try { return await request.json(); } catch { return null; } }
async function guard(request: Request) {
  const a = await requireAdminApiActor(request);
  if (!a.ok) return a;
  if (a.actor.role !== 'ADMIN' && a.actor.role !== 'SUPER_ADMIN') return { ok: false as const, response: fail('FORBIDDEN', 'এই কাজের অনুমতি নেই।', 403) };
  return { ok: true as const, actor: a.actor };
}
const reasonSchema = z.object({ reason: z.string().trim().min(3).max(500) });

export async function handlePortalUsers(request: Request): Promise<Response> {
  const g = await guard(request); if (!g.ok) return g.response;
  const u = new URL(request.url); const search = u.searchParams.get('search')?.trim();
  const rows = await getPrisma().organizationMember.findMany({ where: search ? { OR: [{ user: { email: { contains: search, mode: 'insensitive' } } }, { organization: { nameEn: { contains: search, mode: 'insensitive' } } }] } : {}, orderBy: { updatedAt: 'desc' }, take: 500, include: { user: { select: { id: true, email: true, status: true } }, organization: { select: { id: true, nameBn: true, nameEn: true, type: true } } } });
  return jsonOk({ items: rows });
}

export async function handlePortalUserUpdate(request: Request, ctx?: Ctx): Promise<Response> {
  const g = await guard(request); if (!g.ok) return g.response;
  const memberId = await id(ctx, 'memberId'); const parsed = z.object({ isActive: z.boolean().optional(), orgRole: z.nativeEnum(OrgMemberRole).optional(), extraPermissions: z.array(z.string()).optional(), deniedPermissions: z.array(z.string()).optional(), reason: z.string().trim().min(3).max(500) }).safeParse(await body(request));
  if (!parsed.success) return fail('VALIDATION_ERROR', 'কারণ এবং সঠিক তথ্য দিন', 422);
  const prisma = getPrisma(); const member = await prisma.organizationMember.findUnique({ where: { id: memberId }, include: { user: true, organization: true } });
  if (!member) return fail('NOT_FOUND', 'Member not found', 404);
  const d = parsed.data; const updated = await prisma.organizationMember.update({ where: { id: memberId }, data: { ...(d.isActive === undefined ? {} : { isActive: d.isActive }), ...(d.orgRole ? { orgRole: d.orgRole } : {}), ...(d.extraPermissions ? { extraPermissions: d.extraPermissions } : {}), ...(d.deniedPermissions ? { deniedPermissions: d.deniedPermissions } : {}) } });
  if (d.isActive === false) await revokePortalSessionsForUser(member.userId, 'member_deactivated', { organizationId: member.organizationId });
  await recordAdminAudit({ actorUserId: g.actor.id, actorRole: g.actor.role, action: d.isActive === false ? 'MEMBER_REMOVE' : 'MEMBER_UPDATE', targetType: 'OrganizationMember', targetId: memberId, organizationId: member.organizationId, reason: d.reason, before: { isActive: member.isActive, orgRole: member.orgRole }, after: { isActive: updated.isActive, orgRole: updated.orgRole }, request });
  return jsonOk({ id: updated.id });
}

export async function handlePortalUserSessions(request: Request, ctx?: Ctx): Promise<Response> {
  const g = await guard(request); if (!g.ok) return g.response;
  const memberId = await id(ctx, 'memberId'); const member = await getPrisma().organizationMember.findUnique({ where: { id: memberId } }); if (!member) return fail('NOT_FOUND', 'Member not found', 404);
  if (request.method === 'GET') return jsonOk({ items: await getPrisma().userSession.findMany({ where: { userId: member.userId, organizationId: member.organizationId, channel: 'ORG_PORTAL' }, orderBy: { lastSeenAt: 'desc' }, take: 100, select: { id: true, status: true, createdAt: true, lastSeenAt: true, expiresAt: true, ipAddress: true, userAgent: true, revokedAt: true, revokedReason: true } }) });
  const p = reasonSchema.safeParse(await body(request)); if (!p.success) return fail('REASON_REQUIRED', 'কারণ লিখুন', 422); const count = await revokePortalSessionsForUser(member.userId, p.data.reason, { organizationId: member.organizationId }); await recordAdminAudit({ actorUserId: g.actor.id, actorRole: g.actor.role, action: 'PORTAL_SESSIONS_REVOKE', targetType: 'OrganizationMember', targetId: memberId, organizationId: member.organizationId, reason: p.data.reason, after: { count }, request }); return jsonOk({ count });
}

export async function handleOrganizationSessions(request: Request, ctx?: Ctx): Promise<Response> {
  const g = await guard(request); if (!g.ok) return g.response; const orgId = await id(ctx, 'orgId'); const p = reasonSchema.safeParse(await body(request)); if (!p.success) return fail('REASON_REQUIRED', 'কারণ লিখুন', 422); const count = await revokePortalSessionsForOrganization(orgId, p.data.reason); await recordAdminAudit({ actorUserId: g.actor.id, actorRole: g.actor.role, action: 'ORG_SESSIONS_REVOKE', targetType: 'Organization', targetId: orgId, organizationId: orgId, reason: p.data.reason, after: { count }, request }); return jsonOk({ count });
}

export async function handleForceReset(request: Request, ctx?: Ctx): Promise<Response> {
  const g = await guard(request); if (!g.ok) return g.response; const memberId = await id(ctx, 'memberId'); const p = reasonSchema.safeParse(await body(request)); if (!p.success) return fail('REASON_REQUIRED', 'কারণ লিখুন', 422); const member = await getPrisma().organizationMember.findUnique({ where: { id: memberId }, include: { user: true } }); if (!member) return fail('NOT_FOUND', 'Member not found', 404); await revokePortalSessionsForUser(member.userId, 'admin_force_password_reset'); const result = await requestPasswordReset({ identifier: member.user.email, channel: 'email' }); if (!result.ok) return fail(result.code, result.message, result.httpStatus); await recordAdminAudit({ actorUserId: g.actor.id, actorRole: g.actor.role, action: 'PASSWORD_RESET_FORCE', targetType: 'User', targetId: member.userId, organizationId: member.organizationId, reason: p.data.reason, request }); return jsonOk({ sent: true });
}
