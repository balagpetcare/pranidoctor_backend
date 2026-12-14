import { getPrisma } from '../../shared/database/prisma.js';
import type { Prisma } from '../../generated/prisma/index.js';

function reqCtx(request?: Request): { ipAddress: string | null; userAgent: string | null; requestId: string | null } {
  if (!request) return { ipAddress: null, userAgent: null, requestId: null };
  const fwd = request.headers.get('x-forwarded-for');
  return {
    ipAddress: fwd?.split(',')[0]?.trim() ?? request.headers.get('x-real-ip'),
    userAgent: request.headers.get('user-agent'),
    requestId: request.headers.get('x-request-id'),
  };
}

export type AdminAuditInput = {
  actorUserId: string;
  actorRole: string;
  action: string;
  targetType: string;
  targetId?: string | null;
  organizationId?: string | null;
  reason?: string | null;
  before?: Prisma.InputJsonValue;
  after?: Prisma.InputJsonValue;
  request?: Request;
};

/** Append-only. Never throws: an audit failure is logged and must not break the action. */
export async function recordAdminAudit(i: AdminAuditInput): Promise<void> {
  const c = reqCtx(i.request);
  await getPrisma().adminAuditEvent.create({
      data: {
        actorUserId: i.actorUserId,
        actorRole: i.actorRole.slice(0, 24),
        action: i.action.slice(0, 64),
        targetType: i.targetType.slice(0, 40),
        targetId: i.targetId ?? null,
        organizationId: i.organizationId ?? null,
        reason: i.reason ?? null,
        ...(i.before !== undefined ? { beforeJson: i.before } : {}),
        ...(i.after !== undefined ? { afterJson: i.after } : {}),
        ipAddress: c.ipAddress,
        userAgent: c.userAgent,
        requestId: c.requestId,
      },
    });
}

export type PortalAccessInput = {
  userId: string;
  organizationId: string;
  kind: 'VIEW' | 'EXPORT' | 'CASE_OPEN' | 'DENIED';
  dataset: string;
  filters?: Prisma.InputJsonValue;
  rowCount?: number;
  grantId?: string | null;
  caseRef?: string | null;
  request?: Request;
};

export async function recordPortalAccess(i: PortalAccessInput): Promise<void> {
  const c = reqCtx(i.request);
  await getPrisma().portalAccessEvent.create({
      data: {
        userId: i.userId,
        organizationId: i.organizationId,
        kind: i.kind,
        dataset: i.dataset.slice(0, 40),
        ...(i.filters !== undefined ? { filtersJson: i.filters } : {}),
        rowCount: i.rowCount ?? null,
        grantId: i.grantId ?? null,
        caseRef: i.caseRef ?? null,
        ipAddress: c.ipAddress,
        requestId: c.requestId,
      },
    });
}

/** Rate-limit counter used by aggregate endpoints. */
export async function countRecentAccess(userId: string, kind: 'VIEW' | 'EXPORT', sinceMs: number): Promise<number> {
  return getPrisma().portalAccessEvent.count({
    where: { userId, kind, createdAt: { gte: new Date(Date.now() - sinceMs) } },
  });
}
