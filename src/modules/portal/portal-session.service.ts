/**
 * Server-side portal sessions. They reuse the existing `user_sessions` table (channel ORG_PORTAL) instead of a new model.
 *
 *  - The portal JWT carries `sid`, a random 256-bit value. The database stores only sha256(sid) (`sidHash`), never the
 *    raw value and never the JWT, so a database read cannot be turned into a working cookie.
 *  - Every active-stage request is checked against the row: it must exist, be ACTIVE, not expired, belong to the same user.
 *  - Revocation is immediate: logout, organisation suspension, member removal, password change and OTP abuse all end the session.
 */
import { createHash, randomBytes } from 'node:crypto';

import { AuthAuditAction, AuthChannel, SessionStatus } from '../../generated/prisma/index.js';
import { getPrisma } from '../../shared/database/prisma.js';
import { authRequestContext, recordAuthAuditFireAndForget } from '../auth/auth-audit.service.js';
import { AUTH_CHANNELS } from '../auth/identity-core.js';

import { PORTAL_SESSION_MAX_AGE } from './portal-token.js';

export type SessionState = 'ok' | 'missing' | 'revoked' | 'expired' | 'mismatch';

type SessionRow = {
  id: string;
  userId: string;
  channel: string;
  status: string;
  expiresAt: Date;
  lastSeenAt: Date;
  organizationId: string | null;
  sidHash: string | null;
};

/** The small slice of the Prisma client this module needs (lets tests pass an in-memory fake). */
export type SessionDb = {
  userSession: {
    create(args: { data: Record<string, unknown> }): Promise<{ id: string }>;
    findUnique(args: { where: { sidHash: string } }): Promise<SessionRow | null>;
    update(args: { where: { id: string }; data: Record<string, unknown> }): Promise<unknown>;
    updateMany(args: { where: Record<string, unknown>; data: Record<string, unknown> }): Promise<{ count: number }>;
  };
  organizationMember: {
    findMany(args: { where: { organizationId: string }; select: { userId: true } }): Promise<Array<{ userId: string }>>;
  };
};

const defaultDb = (): SessionDb => getPrisma() as unknown as SessionDb;

export const hashSid = (sid: string): string => createHash('sha256').update(sid).digest('hex');
const TOUCH_EVERY_MS = 60_000;

export async function createPortalSession(
  input: { userId: string; organizationId: string | null; request?: Request; maxAgeSeconds?: number },
  db: SessionDb = defaultDb(),
): Promise<{ sid: string; expiresAt: Date }> {
  const sid = randomBytes(32).toString('base64url');
  const ctx = authRequestContext(input.request);
  // `maxAgeSeconds` exists for admin-assisted sessions, which must never outlive the takeover grant that created them.
  const expiresAt = new Date(Date.now() + (input.maxAgeSeconds ?? PORTAL_SESSION_MAX_AGE) * 1000);
  await db.userSession.create({
    data: {
      userId: input.userId,
      channel: AuthChannel.ORG_PORTAL,
      status: SessionStatus.ACTIVE,
      expiresAt,
      organizationId: input.organizationId,
      sidHash: hashSid(sid),
      ipAddress: ctx.ipAddress ?? null,
      userAgent: ctx.userAgent ?? null,
    },
  });
  return { sid, expiresAt };
}

export async function checkPortalSession(sid: string | undefined, userId: string, db: SessionDb = defaultDb(), now: Date = new Date()): Promise<SessionState> {
  if (!sid) return 'missing';
  const row = await db.userSession.findUnique({ where: { sidHash: hashSid(sid) } });
  if (!row || row.channel !== AuthChannel.ORG_PORTAL) return 'missing';
  if (row.userId !== userId) return 'mismatch';
  if (row.status === SessionStatus.REVOKED) return 'revoked';
  if (row.status !== SessionStatus.ACTIVE) return 'expired';
  if (row.expiresAt.getTime() <= now.getTime()) {
    await db.userSession.update({ where: { id: row.id }, data: { status: SessionStatus.EXPIRED } }).catch(() => undefined);
    return 'expired';
  }
  if (now.getTime() - row.lastSeenAt.getTime() > TOUCH_EVERY_MS) {
    await db.userSession.update({ where: { id: row.id }, data: { lastSeenAt: now } }).catch(() => undefined);
  }
  return 'ok';
}

function audit(userId: string | null, reason: string, count: number) {
  recordAuthAuditFireAndForget({
    action: AuthAuditAction.SESSION_REVOKED,
    channel: AUTH_CHANNELS.orgPortal,
    ...(userId ? { userId } : {}),
    metadata: { reason, count },
  });
}

const revokedData = (reason: string, now: Date) => ({ status: SessionStatus.REVOKED, revokedAt: now, revokedReason: reason });

export async function revokePortalSession(sid: string | undefined, reason: string, db: SessionDb = defaultDb(), now: Date = new Date()): Promise<boolean> {
  if (!sid) return false;
  const r = await db.userSession.updateMany({
    where: { sidHash: hashSid(sid), channel: AuthChannel.ORG_PORTAL, status: SessionStatus.ACTIVE },
    data: revokedData(reason, now),
  });
  if (r.count > 0) audit(null, reason, r.count);
  return r.count > 0;
}

/**
 * Revoke one session by the hash of its sid.
 *
 * Admin-assisted sessions keep only `sha256(sid)` on the takeover grant (the raw sid was never stored), so ending a
 * takeover needs this rather than `revokePortalSession`.
 */
export async function revokePortalSessionBySidHash(
  sidHash: string,
  reason: string,
  userId: string,
  db: SessionDb = defaultDb(),
  now: Date = new Date(),
): Promise<boolean> {
  const r = await db.userSession.updateMany({
    where: { sidHash, channel: AuthChannel.ORG_PORTAL, status: SessionStatus.ACTIVE },
    data: revokedData(reason, now),
  });
  if (r.count > 0) audit(userId, reason, r.count);
  return r.count > 0;
}

/** All of a user's portal sessions (optionally only those opened for one organisation). */
export async function revokePortalSessionsForUser(
  userId: string,
  reason: string,
  opts: { organizationId?: string; exceptSid?: string } = {},
  db: SessionDb = defaultDb(),
  now: Date = new Date(),
): Promise<number> {
  const r = await db.userSession.updateMany({
    where: {
      userId,
      channel: AuthChannel.ORG_PORTAL,
      status: SessionStatus.ACTIVE,
      ...(opts.organizationId ? { organizationId: opts.organizationId } : {}),
      ...(opts.exceptSid ? { sidHash: { not: hashSid(opts.exceptSid) } } : {}),
    },
    data: revokedData(reason, now),
  });
  if (r.count > 0) audit(userId, reason, r.count);
  return r.count;
}

/** Every live portal session that belongs to, or was opened for, the organisation (used on suspension). */
export async function revokePortalSessionsForOrganization(orgId: string, reason: string, db: SessionDb = defaultDb(), now: Date = new Date()): Promise<number> {
  const members = await db.organizationMember.findMany({ where: { organizationId: orgId }, select: { userId: true } });
  const userIds = members.map((m) => m.userId);
  const r = await db.userSession.updateMany({
    where: {
      channel: AuthChannel.ORG_PORTAL,
      status: SessionStatus.ACTIVE,
      OR: [{ organizationId: orgId }, ...(userIds.length ? [{ userId: { in: userIds } }] : [])],
    },
    data: revokedData(reason, now),
  });
  if (r.count > 0) audit(null, reason, r.count);
  return r.count;
}
