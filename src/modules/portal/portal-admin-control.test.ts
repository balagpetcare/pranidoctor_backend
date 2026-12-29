/**
 * Admin-set portal passwords and admin-assisted ("access takeover") sessions.
 *
 * The properties proven here are the ones that would be a real incident if they broke:
 *
 *   - a password an admin sets never leaves the response — only a bcrypt hash reaches the database, and the audit row
 *     records that a password was set without recording the password;
 *   - setting a password ends every session the member had, so the old password cannot still be in use somewhere;
 *   - a takeover is single use (one handoff code, exchanged once), time limited (`expiresAt`, and the session it
 *     creates is capped at the same instant), and one-at-a-time per member;
 *   - ending one — from the console or from inside the portal — revokes the session it created and writes exactly one
 *     `ADMIN_PORTAL_ACCESS_END` row;
 *   - and an assisted session has no step-up, so it cannot reach the actions that need an OTP mailed to the member.
 *
 * Everything runs against the disposable `*_test` database through the same services the routes call.
 */
import bcrypt from 'bcryptjs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  AdminAuditEvent,
  OrgMemberRole,
  OrganizationStatus,
  OrganizationType,
  UserRole,
  UserStatus,
  type PrismaClient,
} from '../../generated/prisma/index.js';

import type { AdminActor } from './organization.service.js';
import {
  TAKEOVER_HANDOFF_TTL_SECONDS,
  TAKEOVER_TTL_MINUTES,
  activeTakeoverForSession,
  createOrgMemberWithPassword,
  endOrgMemberTakeover,
  endOwnTakeover,
  generateAdminPassword,
  redeemTakeoverHandoff,
  setOrgMemberPassword,
  startOrgMemberTakeover,
} from './portal-admin-control.service.js';
import { hashSid } from './portal-session.service.js';
import { verifyPortalToken } from './portal-token.js';
import { openPortalTestDb, resetPortalTables } from './semen-portal.harness.js';

let prisma: PrismaClient;
let actor: AdminActor;
let orgId: string;
let memberId: string;
let memberUserId: string;

const reason = 'member telephoned about a lockout';

async function auditRows(action: string): Promise<AdminAuditEvent[]> {
  return prisma.adminAuditEvent.findMany({ where: { action }, orderBy: { createdAt: 'asc' } });
}

beforeAll(async () => {
  process.env['ADMIN_JWT_SECRET'] ??= 'test-only-admin-secret-0123456789abcdef';
  prisma = openPortalTestDb();
  await resetPortalTables(prisma);

  const admin = await prisma.user.create({
    data: {
      email: `control-admin-${Date.now()}@test.local`,
      passwordHash: await bcrypt.hash('admin-password-123', 4),
      role: UserRole.SUPER_ADMIN,
      status: UserStatus.ACTIVE,
      adminProfile: { create: {} },
    },
    select: { id: true },
  });
  actor = { id: admin.id, role: 'SUPER_ADMIN' };

  const org = await prisma.organization.create({
    data: {
      type: OrganizationType.MEDICINE_COMPANY,
      status: OrganizationStatus.ACTIVE,
      nameBn: 'নিয়ন্ত্রণ পরীক্ষা (প্রতিষ্ঠান)',
      nameEn: 'Control test company',
      maxMembers: 5,
    },
    select: { id: true },
  });
  orgId = org.id;

  const user = await prisma.user.create({
    data: {
      email: `control-member-${Date.now()}@test.local`,
      passwordHash: await bcrypt.hash('original-password-1', 4),
      role: UserRole.ORG_USER,
      status: UserStatus.ACTIVE,
    },
    select: { id: true },
  });
  memberUserId = user.id;
  const member = await prisma.organizationMember.create({
    data: { organizationId: orgId, userId: user.id, orgRole: OrgMemberRole.ORG_ADMIN, acceptedAt: new Date(), isActive: true },
    select: { id: true },
  });
  memberId = member.id;
}, 120_000);

afterAll(async () => {
  await resetPortalTables(prisma);
  await prisma.$disconnect();
}, 60_000);

describe('generateAdminPassword', () => {
  it('avoids the characters people misread and is long enough to be worth hashing', () => {
    const password = generateAdminPassword();
    expect(password).toHaveLength(18);
    expect(password).not.toMatch(/[0O1lI]/);
    expect(password).toMatch(/[0-9]/);
    expect(password).toMatch(/[A-Z]/);
    // Not the same string twice.
    expect(generateAdminPassword()).not.toBe(password);
  });
});

describe('createOrgMemberWithPassword', () => {
  it('creates an account that can sign in immediately and never stores the plaintext', async () => {
    const created = await createOrgMemberWithPassword(actor, orgId, {
      email: `created-${Date.now()}@test.local`,
      orgRole: 'ORG_ADMIN',
      sendEmail: false,
      reason,
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    expect(created.value.generated).toBe(true);
    const stored = await prisma.user.findUniqueOrThrow({
      where: { id: created.value.userId },
      select: { passwordHash: true, status: true, role: true },
    });
    expect(stored.status).toBe(UserStatus.ACTIVE);
    expect(stored.role).toBe(UserRole.ORG_USER);
    expect(stored.passwordHash).not.toBe(created.value.password);
    expect(await bcrypt.compare(created.value.password, stored.passwordHash)).toBe(true);

    const rows = (await auditRows('ADMIN_SET_PORTAL_PASSWORD')).filter((r) => r.targetId === created.value.memberId);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.afterJson).toMatchObject({ mode: 'CREATE', passwordSource: 'GENERATED' });
    // The password is nowhere in the audit row, in any field.
    expect(JSON.stringify(rows[0])).not.toContain(created.value.password);
  });

  it('accepts an admin-typed password and refuses one below the member floor', async () => {
    const typed = await createOrgMemberWithPassword(actor, orgId, {
      email: `typed-${Date.now()}@test.local`,
      orgRole: 'ORG_VIEWER',
      password: 'admin-typed-password-1',
      sendEmail: false,
      reason,
    });
    expect(typed.ok).toBe(true);
    if (typed.ok) {
      expect(typed.value.generated).toBe(false);
      expect(typed.value.password).toBe('admin-typed-password-1');
    }

    const short = await createOrgMemberWithPassword(actor, orgId, {
      email: `short-${Date.now()}@test.local`,
      orgRole: 'ORG_VIEWER',
      password: 'short',
      sendEmail: false,
      reason,
    });
    expect(short.ok).toBe(false);
    if (!short.ok) expect(short.status).toBe(422);
  });

  it('refuses a missing reason, a duplicate member and a non-portal address', async () => {
    const noReason = await createOrgMemberWithPassword(actor, orgId, {
      email: `noreason-${Date.now()}@test.local`,
      orgRole: 'ORG_VIEWER',
      sendEmail: false,
    });
    expect(noReason.ok).toBe(false);

    const member = await prisma.organizationMember.findUniqueOrThrow({ where: { id: memberId }, select: { user: { select: { email: true } } } });
    const duplicate = await createOrgMemberWithPassword(actor, orgId, {
      email: member.user.email ?? '',
      orgRole: 'ORG_VIEWER',
      sendEmail: false,
      reason,
    });
    expect(duplicate.ok).toBe(false);
    if (!duplicate.ok) expect(duplicate.status).toBe(409);

    const adminEmail = (await prisma.user.findUniqueOrThrow({ where: { id: actor.id }, select: { email: true } })).email ?? '';
    const notPortal = await createOrgMemberWithPassword(actor, orgId, {
      email: adminEmail,
      orgRole: 'ORG_VIEWER',
      sendEmail: false,
      reason,
    });
    expect(notPortal.ok).toBe(false);
    if (!notPortal.ok) expect(notPortal.code).toBe('EMAIL_IN_USE');
  });
});

describe('setOrgMemberPassword', () => {
  it('replaces the hash, ends every session and audits the reset', async () => {
    const session = await prisma.userSession.create({
      data: {
        userId: memberUserId,
        sidHash: hashSid('reset-probe-session'),
        channel: 'ORG_PORTAL' as never,
        status: 'ACTIVE' as never,
        organizationId: orgId,
        expiresAt: new Date(Date.now() + 3_600_000),
      },
      select: { id: true },
    });

    const result = await setOrgMemberPassword(actor, orgId, memberId, {
      password: 'admin-reset-password-1',
      sendEmail: false,
      reason,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.sessionsRevoked).toBeGreaterThanOrEqual(1);

    const stored = await prisma.user.findUniqueOrThrow({ where: { id: memberUserId }, select: { passwordHash: true } });
    expect(await bcrypt.compare('admin-reset-password-1', stored.passwordHash)).toBe(true);
    expect(await bcrypt.compare('original-password-1', stored.passwordHash)).toBe(false);

    const after = await prisma.userSession.findUniqueOrThrow({ where: { id: session.id }, select: { status: true } });
    expect(after.status).not.toBe('ACTIVE');

    const rows = (await auditRows('ADMIN_SET_PORTAL_PASSWORD')).filter((r) => r.targetId === memberId);
    const reset = rows.find((r) => (r.afterJson as { mode?: string } | null)?.mode === 'RESET');
    expect(reset).toBeTruthy();
    expect(JSON.stringify(reset)).not.toContain('admin-reset-password-1');
  });

  it('answers 404 for a member of another organisation rather than touching it', async () => {
    const other = await prisma.organization.create({
      data: {
        type: OrganizationType.REGULATOR,
        status: OrganizationStatus.ACTIVE,
        nameBn: 'অন্য (প্রতিষ্ঠান)',
        nameEn: 'Other org',
        maxMembers: 2,
      },
      select: { id: true },
    });
    const crossed = await setOrgMemberPassword(actor, other.id, memberId, {
      password: 'cross-org-password-1',
      sendEmail: false,
      reason,
    });
    expect(crossed.ok).toBe(false);
    if (!crossed.ok) expect(crossed.status).toBe(404);
  });
});

describe('access takeover', () => {
  it('starts a grant, redeems the handoff exactly once, and reports the live takeover', async () => {
    const started = await startOrgMemberTakeover(actor, orgId, memberId, { reason });
    expect(started.ok).toBe(true);
    if (!started.ok) return;
    expect(started.value.assistUrl).toContain('/portal/assist?code=');
    const windowMs = new Date(started.value.expiresAt).getTime() - Date.now();
    expect(windowMs).toBeLessThanOrEqual(TAKEOVER_TTL_MINUTES * 60 * 1000 + 1000);
    const handoffMs = new Date(started.value.handoffExpiresAt).getTime() - Date.now();
    expect(handoffMs).toBeLessThanOrEqual(TAKEOVER_HANDOFF_TTL_SECONDS * 1000 + 1000);

    const redeemed = await redeemTakeoverHandoff({ code: started.value.handoffCode });
    expect(redeemed.ok).toBe(true);
    if (!redeemed.ok) return;
    // The session cannot outlive the grant.
    expect(redeemed.value.expiresAt).toBe(started.value.expiresAt);

    const token = await verifyPortalToken(redeemed.value.token);
    expect(token?.stage).toBe('active');
    expect(token?.sub).toBe(memberUserId);
    // No step-up: this is what keeps an assisted session out of the OTP-gated actions.
    expect(token?.stepUpAt).toBeUndefined();

    const live = await activeTakeoverForSession(token?.sid);
    expect(live?.grantId).toBe(started.value.grantId);
    expect(live?.reason).toBe(reason);
    expect(live?.adminUserId).toBe(actor.id);

    // Single use: the second exchange of the same code is refused.
    const again = await redeemTakeoverHandoff({ code: started.value.handoffCode });
    expect(again.ok).toBe(false);
    if (!again.ok) expect(again.status).toBe(410);

    const start = (await auditRows('ADMIN_PORTAL_ACCESS_START')).find(
      (r) => (r.afterJson as { grantId?: string } | null)?.grantId === started.value.grantId,
    );
    expect(start).toMatchObject({ targetId: memberId, organizationId: orgId, reason });
  });

  it('refuses a second live grant for the same member', async () => {
    const second = await startOrgMemberTakeover(actor, orgId, memberId, { reason });
    expect(second.ok).toBe(false);
    if (!second.ok) expect(second.code).toBe('TAKEOVER_ACTIVE');
  });

  it('ends from the console: one audit row, session revoked, ending again is a no-op', async () => {
    const open = await prisma.portalAccessTakeoverGrant.findFirstOrThrow({
      where: { memberId, endedAt: null },
      select: { id: true, sessionSidHash: true },
    });

    const ended = await endOrgMemberTakeover(actor, orgId, memberId, open.id, {});
    expect(ended.ok).toBe(true);
    if (ended.ok) expect(ended.value).toMatchObject({ alreadyEnded: false, sessionRevoked: true });

    const grant = await prisma.portalAccessTakeoverGrant.findUniqueOrThrow({ where: { id: open.id }, select: { endedBy: true, endedAt: true } });
    expect(grant.endedBy).toBe('ADMIN');
    expect(grant.endedAt).not.toBeNull();

    const session = await prisma.userSession.findFirstOrThrow({
      where: { sidHash: open.sessionSidHash ?? '' },
      select: { status: true },
    });
    expect(session.status).not.toBe('ACTIVE');
    expect(await activeTakeoverForSession(undefined)).toBeNull();

    const rows = (await auditRows('ADMIN_PORTAL_ACCESS_END')).filter(
      (r) => (r.afterJson as { grantId?: string } | null)?.grantId === open.id,
    );
    expect(rows).toHaveLength(1);

    // Idempotent: a second end writes nothing.
    const again = await endOrgMemberTakeover(actor, orgId, memberId, open.id, {});
    expect(again.ok).toBe(true);
    if (again.ok) expect(again.value.alreadyEnded).toBe(true);
    expect(
      (await auditRows('ADMIN_PORTAL_ACCESS_END')).filter(
        (r) => (r.afterJson as { grantId?: string } | null)?.grantId === open.id,
      ),
    ).toHaveLength(1);
  });

  it('expires: an unredeemed grant past its window cannot be exchanged', async () => {
    const started = await startOrgMemberTakeover(actor, orgId, memberId, { reason });
    expect(started.ok).toBe(true);
    if (!started.ok) return;
    await prisma.portalAccessTakeoverGrant.update({
      where: { id: started.value.grantId },
      data: { expiresAt: new Date(Date.now() - 1000), handoffExpiresAt: new Date(Date.now() - 1000) },
    });

    const expired = await redeemTakeoverHandoff({ code: started.value.handoffCode });
    expect(expired.ok).toBe(false);
    if (!expired.ok) expect(expired.code).toBe('TAKEOVER_EXPIRED');

    // An expired grant no longer blocks the member from a fresh one.
    const fresh = await startOrgMemberTakeover(actor, orgId, memberId, { reason });
    expect(fresh.ok).toBe(true);
    if (fresh.ok) {
      // And an expired grant is not reported as live.
      expect(await activeTakeoverForSession(undefined)).toBeNull();
      const cleaned = await endOrgMemberTakeover(actor, orgId, memberId, fresh.value.grantId, {});
      expect(cleaned.ok).toBe(true);
    }
  });

  it('expires the session too: a redeemed grant past its window reports no live takeover', async () => {
    const started = await startOrgMemberTakeover(actor, orgId, memberId, { reason });
    expect(started.ok).toBe(true);
    if (!started.ok) return;
    const redeemed = await redeemTakeoverHandoff({ code: started.value.handoffCode });
    expect(redeemed.ok).toBe(true);
    if (!redeemed.ok) return;
    const token = await verifyPortalToken(redeemed.value.token);

    await prisma.portalAccessTakeoverGrant.update({
      where: { id: started.value.grantId },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    expect(await activeTakeoverForSession(token?.sid)).toBeNull();

    // The member's own end still closes the row, even though the window already lapsed.
    const ended = await endOwnTakeover({ sub: memberUserId, sid: token?.sid }, {});
    expect(ended.ok).toBe(true);
  });

  it('ends from inside the portal, attributing the audit row to the grant’s admin', async () => {
    const started = await startOrgMemberTakeover(actor, orgId, memberId, { reason });
    expect(started.ok).toBe(true);
    if (!started.ok) return;
    const redeemed = await redeemTakeoverHandoff({ code: started.value.handoffCode });
    expect(redeemed.ok).toBe(true);
    if (!redeemed.ok) return;
    const token = await verifyPortalToken(redeemed.value.token);

    const ended = await endOwnTakeover({ sub: memberUserId, sid: token?.sid }, { reason: 'no longer needed' });
    expect(ended.ok).toBe(true);
    if (ended.ok) expect(ended.value.ended).toBe(true);

    const rows = (await auditRows('ADMIN_PORTAL_ACCESS_END')).filter(
      (r) => (r.afterJson as { grantId?: string } | null)?.grantId === started.value.grantId,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ actorUserId: actor.id, organizationId: orgId, targetId: memberId });
    expect((rows[0]?.afterJson as { endedBy?: string } | null)?.endedBy).toBe('MEMBER');

    // The session this grant created is gone.
    const session = await prisma.userSession.findFirst({
      where: { sidHash: hashSid(token?.sid ?? '') },
      select: { status: true },
    });
    expect(session?.status).not.toBe('ACTIVE');
  });

  it('refuses an inactive member and a member of another organisation', async () => {
    const inactive = await prisma.user.create({
      data: {
        email: `inactive-${Date.now()}@test.local`,
        passwordHash: 'x',
        role: UserRole.ORG_USER,
        status: UserStatus.ACTIVE,
      },
      select: { id: true },
    });
    const inactiveMember = await prisma.organizationMember.create({
      data: { organizationId: orgId, userId: inactive.id, orgRole: OrgMemberRole.ORG_VIEWER, acceptedAt: new Date(), isActive: false },
      select: { id: true },
    });
    const refused = await startOrgMemberTakeover(actor, orgId, inactiveMember.id, { reason });
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.code).toBe('MEMBER_INACTIVE');

    const other = await prisma.organization.create({
      data: { type: OrganizationType.GOVT_AUTHORITY, status: OrganizationStatus.ACTIVE, nameBn: 'ক', nameEn: 'K', maxMembers: 2 },
      select: { id: true },
    });
    const crossed = await startOrgMemberTakeover(actor, other.id, memberId, { reason });
    expect(crossed.ok).toBe(false);
    if (!crossed.ok) expect(crossed.status).toBe(404);

    // A reason is mandatory: the member reads it in the banner.
    const noReason = await startOrgMemberTakeover(actor, orgId, memberId, { reason: 'short' });
    expect(noReason.ok).toBe(false);
    if (!noReason.ok) expect(noReason.status).toBe(422);
  });
});
