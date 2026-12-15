import { getPrisma } from '../../shared/database/prisma.js';
import { requireAdminApiActor } from '../../legacy/web/lib/admin-auth/api-guard.js';
import { jsonError, jsonOk } from '../../legacy/web/lib/api-response.js';

type OverviewDb = ReturnType<typeof getPrisma>;

export async function handlePortalOverview(request: Request): Promise<Response> {
  const auth = await requireAdminApiActor(request);
  if (!auth.ok) return auth.response;
  if (auth.actor.role !== 'ADMIN' && auth.actor.role !== 'SUPER_ADMIN' && auth.actor.role !== 'SUPPORT') {
    return jsonError('FORBIDDEN', 'এই কাজের অনুমতি নেই।', 403);
  }
  const db: OverviewDb = getPrisma();
  const now = new Date();
  const [organizations, members, pendingInvites, activeSessions, recentAccess, recentAdminAudit, openTickets, openCases] = await Promise.all([
    db.organization.count(),
    db.organizationMember.count({ where: { isActive: true } }),
    db.organizationInvite.count({ where: { usedAt: null, expiresAt: { gt: now } } }),
    db.userSession.count({ where: { channel: 'ORG_PORTAL', status: 'ACTIVE', expiresAt: { gt: now } } }),
    db.portalAccessEvent.count({ where: { createdAt: { gte: new Date(now.getTime() - 24 * 60 * 60 * 1000) } } }),
    db.adminAuditEvent.count({ where: { createdAt: { gte: new Date(now.getTime() - 24 * 60 * 60 * 1000) } } }),
    db.supportTicket.count({ where: { status: { notIn: ['CLOSED', 'RESOLVED'] } } }),
    db.councilCase.count({ where: { status: { notIn: ['CLOSED', 'DISMISSED'] } } }),
  ]);
  return jsonOk({ generatedAt: now.toISOString(), organizations, members, pendingInvites, activeSessions, recentAccess24h: recentAccess, recentAdminAudit24h: recentAdminAudit, openTickets, openCases });
}
