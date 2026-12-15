import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';
import { OrgMemberRole } from '../../../generated/prisma/index.js';
import { requireAdminApiActor } from '../../../legacy/web/lib/admin-auth/api-guard.js';
import { jsonError, jsonOk } from '../../../legacy/web/lib/api-response.js';
import { getPrisma } from '../../../shared/database/prisma.js';
import { recordAdminAudit } from '../../portal/portal-audit.js';
import { sendPartnerMail } from '../../partner-auth/partner-mailer.js';

type Ctx = { params?: Promise<Record<string, string>> | Record<string, string> };
const sha = (v: string) => createHash('sha256').update(v).digest('hex');
async function p(ctx: Ctx | undefined, key: string) { const x = await ctx?.params; return typeof x?.[key] === 'string' ? x[key] : ''; }
async function body(r: Request) { try { return await r.json(); } catch { return null; } }
async function guard(r: Request) { const a = await requireAdminApiActor(r); if (!a.ok) return a; if (a.actor.role !== 'ADMIN' && a.actor.role !== 'SUPER_ADMIN') return { ok: false as const, response: jsonError('FORBIDDEN', 'এই কাজের অনুমতি নেই।', 403) }; return { ok: true as const, actor: a.actor }; }
const reason = z.object({ reason: z.string().trim().min(3).max(500) });

export async function handleInvitationList(request: Request) { const g = await guard(request); if (!g.ok) return g.response; const orgId = new URL(request.url).searchParams.get('organizationId') ?? undefined; return jsonOk({ items: await getPrisma().organizationInvite.findMany({ where: { ...(orgId ? { organizationId: orgId } : {}), usedAt: null }, orderBy: { createdAt: 'desc' }, take: 500, include: { organization: { select: { id: true, nameBn: true, nameEn: true } } } }) }); }
export async function handleInvitationAction(request: Request, ctx?: Ctx) { const g = await guard(request); if (!g.ok) return g.response; const inviteId = await p(ctx, 'inviteId'); const parsed = reason.safeParse(await body(request)); if (!parsed.success) return jsonError('REASON_REQUIRED', 'কারণ লিখুন', 422); const prisma = getPrisma(); const inv = await prisma.organizationInvite.findUnique({ where: { id: inviteId }, include: { organization: true } }); if (!inv || inv.usedAt) return jsonError('NOT_FOUND', 'Invitation not found', 404); const action = new URL(request.url).pathname.endsWith('/cancel') ? 'cancel' : 'resend'; if (action === 'cancel') { await prisma.organizationInvite.update({ where: { id: inviteId }, data: { usedAt: new Date() } }); await recordAdminAudit({ actorUserId: g.actor.id, actorRole: g.actor.role, action: 'INVITE_CANCEL', targetType: 'OrganizationInvite', targetId: inviteId, organizationId: inv.organizationId, reason: parsed.data.reason, request }); return jsonOk({ cancelled: true }); }
  const token = randomBytes(24).toString('base64url'); const next = await prisma.organizationInvite.create({ data: { organizationId: inv.organizationId, email: inv.email, orgRole: inv.orgRole as OrgMemberRole, tokenHash: sha(token), expiresAt: new Date(Date.now() + 72 * 3600 * 1000), invitedById: g.actor.id } }); const base = process.env.PORTAL_BASE_URL?.trim() || 'http://localhost:3000'; await sendPartnerMail({ to: inv.email, subject: `Prani Doctor Portal - invitation (${inv.organization.nameEn})`, text: `Accept: ${base.replace(/\/$/, '')}/portal/accept-invite?token=${token}`, html: `<p>Accept your invitation.</p>` }); await recordAdminAudit({ actorUserId: g.actor.id, actorRole: g.actor.role, action: 'INVITE_RESEND', targetType: 'OrganizationInvite', targetId: next.id, organizationId: inv.organizationId, reason: parsed.data.reason, request }); return jsonOk({ inviteId: next.id });
}
