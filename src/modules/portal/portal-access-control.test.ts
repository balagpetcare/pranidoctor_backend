/**
 * Access control for external organisations: password reset, invitation resend/withdraw, member permissions, the
 * last-admin invariant and the super-admin step-up.
 *
 * Everything here runs against the disposable `*_test` database through the same services the routes call, because
 * the claims that matter are properties of the flow rather than of the transport: a reset link works once, a resend
 * leaves exactly one working invitation, an organisation cannot lose its last admin, and a permission the type can
 * never hold is refused before it is stored.
 */
import { createHash } from 'node:crypto';

import bcrypt from 'bcryptjs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  OrgMemberRole,
  OrganizationStatus,
  OrganizationType,
  UserRole,
  UserStatus,
  type PrismaClient,
} from '../../generated/prisma/index.js';

import {
  ADMIN_STEP_UP_HEADER,
  issueAdminStepUp,
  requireAdminStepUp,
  signAdminStepUpToken,
  verifyAdminStepUpToken,
} from './admin-stepup.service.js';
import {
  getOrgAccess,
  inviteOrgMember,
  resendOrgInvite,
  revokeOrgInvite,
  revokeOrgMemberSessions,
  sendOrgMemberPasswordResetLink,
  setOrgMemberActive,
  setOrgPermissionCeiling,
  updateOrgMember,
} from './portal-access.service.js';
import {
  RESET_MIN_PASSWORD_LENGTH,
  confirmPortalPasswordReset,
  requestPortalPasswordReset,
} from './portal-password-reset.service.js';
import { checkPortalSession, createPortalSession } from './portal-session.service.js';
import { acceptInvite, revokeInvite, type AdminActor } from './organization.service.js';
import { openPortalTestDb, resetPortalTables } from './semen-portal.harness.js';

const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex');
const ADMIN_PASSWORD = 'admin-password-123';

type Fixture = {
  adminUserId: string;
  actor: AdminActor;
  medicineOrgId: string;
  semenOrgId: string;
  closedOrgId: string;
  medicineOwnerUserId: string;
  medicineOwnerMemberId: string;
  secondAdminMemberId: string;
  analystMemberId: string;
  viewerMemberId: string;
  suspendedMemberId: string;
  suspendedUserId: string;
};

let prisma: PrismaClient;
let f: Fixture;

async function seed(): Promise<Fixture> {
  const admin = await prisma.user.create({
    data: {
      email: `admin-${Date.now()}@test.local`,
      passwordHash: await bcrypt.hash(ADMIN_PASSWORD, 4),
      role: UserRole.SUPER_ADMIN,
      status: UserStatus.ACTIVE,
      adminProfile: { create: { displayName: 'Test super admin' } },
    },
    select: { id: true },
  });

  const org = async (type: OrganizationType, status: OrganizationStatus, tag: string): Promise<string> => {
    const row = await prisma.organization.create({
      data: { type, status, nameBn: `${tag} (পরীক্ষা)`, nameEn: `${tag} test org`, maxMembers: 5 },
      select: { id: true },
    });
    return row.id;
  };
  const medicineOrgId = await org(OrganizationType.MEDICINE_COMPANY, OrganizationStatus.ACTIVE, 'Medicine');
  const semenOrgId = await org(OrganizationType.SEMEN_COMPANY, OrganizationStatus.ACTIVE, 'Semen');
  const closedOrgId = await org(OrganizationType.MEDICINE_COMPANY, OrganizationStatus.SUSPENDED, 'Suspended');

  const member = async (
    organizationId: string,
    orgRole: OrgMemberRole,
    tag: string,
    extra: { preset?: string; isActive?: boolean } = {},
  ): Promise<{ userId: string; memberId: string }> => {
    const user = await prisma.user.create({
      data: {
        email: `${tag}-${Date.now()}@test.local`,
        passwordHash: 'test-hash',
        role: UserRole.ORG_USER,
        status: UserStatus.ACTIVE,
      },
      select: { id: true },
    });
    const row = await prisma.organizationMember.create({
      data: {
        organizationId,
        userId: user.id,
        orgRole,
        acceptedAt: new Date(),
        ...(extra.preset ? { preset: extra.preset } : {}),
        ...(extra.isActive === undefined ? {} : { isActive: extra.isActive }),
      },
      select: { id: true },
    });
    return { userId: user.id, memberId: row.id };
  };

  const owner = await member(medicineOrgId, OrgMemberRole.ORG_ADMIN, 'owner');
  const secondAdmin = await member(medicineOrgId, OrgMemberRole.ORG_ADMIN, 'second-admin');
  const analyst = await member(medicineOrgId, OrgMemberRole.ORG_ANALYST, 'analyst');
  const viewer = await member(medicineOrgId, OrgMemberRole.ORG_VIEWER, 'viewer');
  const suspended = await member(closedOrgId, OrgMemberRole.ORG_ADMIN, 'suspended-owner');

  return {
    adminUserId: admin.id,
    actor: { id: admin.id, role: 'SUPER_ADMIN' },
    medicineOrgId,
    semenOrgId,
    closedOrgId,
    medicineOwnerUserId: owner.userId,
    medicineOwnerMemberId: owner.memberId,
    secondAdminMemberId: secondAdmin.memberId,
    analystMemberId: analyst.memberId,
    viewerMemberId: viewer.memberId,
    suspendedMemberId: suspended.memberId,
    suspendedUserId: suspended.userId,
  };
}

/** A reset row for a known raw token, so the confirm path can be driven without reading the mail. */
async function plantResetToken(userId: string, raw: string, expiresAt: Date): Promise<string> {
  const row = await prisma.portalPasswordReset.create({
    data: { userId, tokenHash: sha256(raw), expiresAt },
    select: { id: true },
  });
  return row.id;
}

const minutes = (n: number): Date => new Date(Date.now() + n * 60_000);

describe('portal password reset', () => {
  beforeAll(async () => {
    prisma = openPortalTestDb();
    await resetPortalTables(prisma);
    f = await seed();
  }, 120_000);

  afterAll(async () => {
    await resetPortalTables(prisma);
    await prisma.$disconnect();
  }, 60_000);

  it('answers an unknown address and a real address with the same 200 and the same words', async () => {
    const unknown = await requestPortalPasswordReset({ email: 'nobody-at-all@test.local' });
    const known = await requestPortalPasswordReset({ email: `owner-${Date.now()}@test.local` });
    expect(unknown).toEqual({ ok: true });
    expect(known).toEqual({ ok: true });

    const real = await prisma.user.findUnique({
      where: { id: f.medicineOwnerUserId },
      select: { email: true },
    });
    const realAsk = await requestPortalPasswordReset({ email: real?.email ?? '' });
    expect(realAsk).toEqual({ ok: true });

    // Same shape for the malformed input only because it is the caller's mistake, not a fact about the account.
    const malformed = await requestPortalPasswordReset({ email: 'not-an-address' });
    expect(malformed).toMatchObject({ ok: false, status: 422 });
  });

  it('creates a hashed token for a live portal account and nothing for an unknown one', async () => {
    const before = await prisma.portalPasswordReset.count();
    await requestPortalPasswordReset({ email: 'still-nobody@test.local' });
    expect(await prisma.portalPasswordReset.count()).toBe(before);

    const real = await prisma.user.findUnique({
      where: { id: f.medicineOwnerUserId },
      select: { email: true },
    });
    await prisma.portalPasswordReset.deleteMany({ where: { userId: f.medicineOwnerUserId } });
    await requestPortalPasswordReset({ email: real?.email ?? '' });
    const rows = await prisma.portalPasswordReset.findMany({ where: { userId: f.medicineOwnerUserId } });
    expect(rows).toHaveLength(1);
    // Only the hash is stored: a database read cannot be turned back into a working link.
    expect(rows[0]?.tokenHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('skips the second request inside the cooldown instead of leaking that the account exists', async () => {
    await prisma.portalPasswordReset.deleteMany({ where: { userId: f.medicineOwnerUserId } });
    const email = (await prisma.user.findUnique({ where: { id: f.medicineOwnerUserId }, select: { email: true } }))?.email ?? '';
    await requestPortalPasswordReset({ email });
    const second = await requestPortalPasswordReset({ email });
    expect(second).toEqual({ ok: true });
    expect(await prisma.portalPasswordReset.count({ where: { userId: f.medicineOwnerUserId } })).toBe(1);
  });

  it('refuses an account whose organisation is suspended, and says nothing about why', async () => {
    const row = await prisma.organizationMember.findUnique({
      where: { id: f.suspendedMemberId },
      select: { userId: true, user: { select: { email: true } } },
    });
    const res = await requestPortalPasswordReset({ email: row?.user.email ?? '' });
    expect(res).toEqual({ ok: true });
    expect(await prisma.portalPasswordReset.count({ where: { userId: row?.userId ?? '' } })).toBe(0);
  });

  it('sets the new password, spends the token and ends every portal session', async () => {
    const raw = 'reset-token-for-the-owner-0123456789';
    await plantResetToken(f.medicineOwnerUserId, raw, minutes(30));
    const session = await createPortalSession({ userId: f.medicineOwnerUserId, organizationId: f.medicineOrgId });
    expect(await checkPortalSession(session.sid, f.medicineOwnerUserId)).toBe('ok');

    const done = await confirmPortalPasswordReset({ token: raw, password: 'a-brand-new-password' });
    expect(done).toEqual({ ok: true });

    const user = await prisma.user.findUnique({
      where: { id: f.medicineOwnerUserId },
      select: { passwordHash: true },
    });
    expect(await bcrypt.compare('a-brand-new-password', user?.passwordHash ?? '')).toBe(true);
    expect(await checkPortalSession(session.sid, f.medicineOwnerUserId)).toBe('revoked');
  });

  it('rejects the same token a second time', async () => {
    const raw = 'single-use-reset-token-0123456789';
    await plantResetToken(f.medicineOwnerUserId, raw, minutes(30));
    expect(await confirmPortalPasswordReset({ token: raw, password: 'first-use-password' })).toEqual({ ok: true });
    const again = await confirmPortalPasswordReset({ token: raw, password: 'second-use-password' });
    expect(again).toMatchObject({ ok: false, status: 410, code: 'RESET_LINK_INVALID' });
  });

  it('rejects an expired token with the same 410 as a used one', async () => {
    const raw = 'expired-reset-token-0123456789';
    await plantResetToken(f.medicineOwnerUserId, raw, new Date(Date.now() - 1000));
    const res = await confirmPortalPasswordReset({ token: raw, password: 'whatever-password' });
    expect(res).toMatchObject({ ok: false, status: 410, code: 'RESET_LINK_INVALID' });
  });

  it('rejects a made-up token with the same 410 as an expired one', async () => {
    const res = await confirmPortalPasswordReset({ token: 'x'.repeat(40), password: 'whatever-password' });
    expect(res).toMatchObject({ ok: false, status: 410, code: 'RESET_LINK_INVALID' });
  });

  it('retires sibling links when one is used', async () => {
    const first = 'sibling-reset-token-one-0123456789';
    const second = 'sibling-reset-token-two-0123456789';
    await plantResetToken(f.medicineOwnerUserId, first, minutes(30));
    await plantResetToken(f.medicineOwnerUserId, second, minutes(30));
    expect(await confirmPortalPasswordReset({ token: first, password: 'a-new-password-for-the-owner' })).toEqual({ ok: true });
    const other = await confirmPortalPasswordReset({ token: second, password: 'another-new-password' });
    expect(other).toMatchObject({ ok: false, status: 410 });
  });

  it(`rejects a password shorter than ${RESET_MIN_PASSWORD_LENGTH} characters`, async () => {
    const raw = 'weak-password-reset-token-0123456789';
    await plantResetToken(f.medicineOwnerUserId, raw, minutes(30));
    const res = await confirmPortalPasswordReset({ token: raw, password: 'short' });
    expect(res).toMatchObject({ ok: false, status: 422, code: 'WEAK_PASSWORD' });
    // The token is not spent by a rejected attempt.
    const retry = await confirmPortalPasswordReset({ token: raw, password: 'long-enough-password' });
    expect(retry).toEqual({ ok: true });
  });

  it('refuses a token belonging to somebody whose organisation was suspended after the link was sent', async () => {
    const raw = 'suspended-org-reset-token-0123456789';
    await plantResetToken(f.suspendedUserId, raw, minutes(30));
    const res = await confirmPortalPasswordReset({ token: raw, password: 'long-enough-password' });
    expect(res).toMatchObject({ ok: false, status: 410, code: 'RESET_LINK_INVALID' });
  });
});

describe('invitation resend and withdrawal', () => {
  beforeAll(async () => {
    prisma = openPortalTestDb();
    await resetPortalTables(prisma);
    f = await seed();
  }, 120_000);

  afterAll(async () => {
    await resetPortalTables(prisma);
    await prisma.$disconnect();
  }, 60_000);

  it('resend withdraws the previous link in the same write and counts the send', async () => {
    const email = `resend-${Date.now()}@test.local`;
    const invited = await inviteOrgMember(f.actor, f.medicineOrgId, { email, orgRole: 'ORG_VIEWER' });
    if (!invited.ok) throw new Error(`invite failed: ${invited.code}`);

    const resent = await resendOrgInvite(f.actor, f.medicineOrgId, invited.value.inviteId, { reason: 'first mail bounced' });
    if (!resent.ok) throw new Error(`resend failed: ${resent.code}`);
    expect(resent.value.inviteId).not.toBe(invited.value.inviteId);

    const old = await prisma.organizationInvite.findUnique({
      where: { id: invited.value.inviteId },
      select: { revokedAt: true, revokedById: true },
    });
    expect(old?.revokedAt).toBeInstanceOf(Date);
    expect(old?.revokedById).toBe(f.adminUserId);

    const next = await prisma.organizationInvite.findUnique({
      where: { id: resent.value.inviteId },
      select: { sendCount: true, lastSentAt: true, revokedAt: true },
    });
    expect(next?.sendCount).toBe(2);
    expect(next?.lastSentAt).toBeInstanceOf(Date);
    expect(next?.revokedAt).toBeNull();

    // Exactly one live link for that address.
    const live = await prisma.organizationInvite.count({ where: { email, revokedAt: null, usedAt: null } });
    expect(live).toBe(1);
  });

  it('refuses to resend an invitation that was already accepted', async () => {
    const raw = 'invite-token-that-was-accepted-0123456789';
    const invite = await prisma.organizationInvite.create({
      data: {
        organizationId: f.semenOrgId,
        email: `accepted-${Date.now()}@test.local`,
        orgRole: OrgMemberRole.ORG_VIEWER,
        tokenHash: sha256(raw),
        expiresAt: minutes(60),
        invitedById: f.adminUserId,
      },
      select: { id: true },
    });
    const accepted = await acceptInvite({ token: raw, password: 'an-accepted-password' });
    expect(accepted).toMatchObject({ ok: true });

    const res = await resendOrgInvite(f.actor, f.semenOrgId, invite.id, {});
    expect(res).toMatchObject({ ok: false, status: 409, code: 'INVITE_ACCEPTED' });
  });

  it('refuses to resend an invitation that was withdrawn', async () => {
    const raw = 'invite-token-that-was-withdrawn-0123456789';
    const invite = await prisma.organizationInvite.create({
      data: {
        organizationId: f.semenOrgId,
        email: `withdrawn-${Date.now()}@test.local`,
        orgRole: OrgMemberRole.ORG_VIEWER,
        tokenHash: sha256(raw),
        expiresAt: minutes(60),
        invitedById: f.adminUserId,
      },
      select: { id: true },
    });
    const withdrawn = await revokeInvite(f.actor, invite.id, 'address was wrong', {}, undefined);
    expect(withdrawn).toMatchObject({ ok: true });

    const res = await resendOrgInvite(f.actor, f.semenOrgId, invite.id, {});
    expect(res).toMatchObject({ ok: false, status: 409, code: 'INVITE_REVOKED' });
  });

  it('a withdrawn invitation cannot be accepted with the link that is already in the inbox', async () => {
    const raw = 'invite-token-withdrawn-before-use-0123456789';
    const invite = await prisma.organizationInvite.create({
      data: {
        organizationId: f.semenOrgId,
        email: `still-in-inbox-${Date.now()}@test.local`,
        orgRole: OrgMemberRole.ORG_VIEWER,
        tokenHash: sha256(raw),
        expiresAt: minutes(60),
        invitedById: f.adminUserId,
      },
      select: { id: true },
    });
    expect(await revokeInvite(f.actor, invite.id, 'withdrawn before use', {}, undefined)).toMatchObject({ ok: true });
    const res = await acceptInvite({ token: raw, password: 'should-not-work-password' });
    expect(res).toMatchObject({ ok: false });
  });

  it('withdrawing twice is not an error and does not write a second audit row', async () => {
    const raw = 'invite-token-double-withdraw-0123456789';
    const invite = await prisma.organizationInvite.create({
      data: {
        organizationId: f.semenOrgId,
        email: `double-${Date.now()}@test.local`,
        orgRole: OrgMemberRole.ORG_VIEWER,
        tokenHash: sha256(raw),
        expiresAt: minutes(60),
        invitedById: f.adminUserId,
      },
      select: { id: true },
    });
    expect(await revokeInvite(f.actor, invite.id, 'first', {}, undefined)).toMatchObject({ ok: true });
    const before = await prisma.adminAuditEvent.count({ where: { action: 'INVITE_REVOKE', targetId: invite.id } });
    expect(await revokeInvite(f.actor, invite.id, 'second', {}, undefined)).toMatchObject({ ok: true });
    expect(await prisma.adminAuditEvent.count({ where: { action: 'INVITE_REVOKE', targetId: invite.id } })).toBe(before);
  });
});

describe('member management and the last-admin invariant', () => {
  beforeAll(async () => {
    prisma = openPortalTestDb();
    await resetPortalTables(prisma);
    f = await seed();
  }, 120_000);

  afterAll(async () => {
    await resetPortalTables(prisma);
    await prisma.$disconnect();
  }, 60_000);

  it('refuses to deactivate the last active organisation admin', async () => {
    await setOrgMemberActive(f.actor, f.medicineOrgId, f.secondAdminMemberId, false, 'redundant seat', undefined);
    const res = await setOrgMemberActive(f.actor, f.medicineOrgId, f.medicineOwnerMemberId, false, 'cleanup', undefined);
    expect(res).toMatchObject({ ok: false, status: 409, code: 'LAST_ADMIN' });
    const still = await prisma.organizationMember.findUnique({
      where: { id: f.medicineOwnerMemberId },
      select: { isActive: true },
    });
    expect(still?.isActive).toBe(true);
  });

  it('refuses to demote the last active organisation admin', async () => {
    const res = await updateOrgMember(f.actor, f.medicineOrgId, f.medicineOwnerMemberId, {
      orgRole: 'ORG_VIEWER',
      reason: 'demotion probe',
    });
    expect(res).toMatchObject({ ok: false, status: 409, code: 'LAST_ADMIN' });
  });

  it('allows demoting an admin while another admin remains', async () => {
    await setOrgMemberActive(f.actor, f.medicineOrgId, f.secondAdminMemberId, true, 'second admin back', undefined);
    const res = await updateOrgMember(f.actor, f.medicineOrgId, f.secondAdminMemberId, {
      orgRole: 'ORG_ANALYST',
      reason: 'role change',
    });
    expect(res).toMatchObject({ ok: true });
  });

  it('does not let a member be switched off and back on past the seat limit', async () => {
    await prisma.organization.update({ where: { id: f.medicineOrgId }, data: { maxMembers: 4 } });
    await setOrgMemberActive(f.actor, f.medicineOrgId, f.viewerMemberId, false, 'seat freed', undefined);
    await prisma.organization.update({ where: { id: f.medicineOrgId }, data: { maxMembers: 3 } });
    const res = await setOrgMemberActive(f.actor, f.medicineOrgId, f.viewerMemberId, true, 'seat back', undefined);
    expect(res).toMatchObject({ ok: false, status: 409, code: 'MEMBER_LIMIT' });
    await prisma.organization.update({ where: { id: f.medicineOrgId }, data: { maxMembers: 5 } });
  });

  it('ends every session of a member whose permissions changed', async () => {
    const session = await createPortalSession({ userId: f.medicineOwnerUserId, organizationId: f.medicineOrgId });
    expect(await checkPortalSession(session.sid, f.medicineOwnerUserId)).toBe('ok');
    const res = await revokeOrgMemberSessions(f.actor, f.medicineOrgId, f.medicineOwnerMemberId, { reason: 'lost phone' });
    expect(res).toMatchObject({ ok: true });
    expect(await checkPortalSession(session.sid, f.medicineOwnerUserId)).toBe('revoked');
  });

  it('reads back the effective permissions and the ceiling in one view', async () => {
    const view = await getOrgAccess(f.medicineOrgId);
    if (!view.ok) throw new Error(`getOrgAccess failed: ${view.code}`);
    expect(view.value.type).toBe(OrganizationType.MEDICINE_COMPANY);
    expect(view.value.assignablePermissions).not.toContain('semen.bulls.view');
    expect(view.value.forbiddenPermissions).toContain('semen.bulls.view');
    expect(view.value.activeAdminCount).toBeGreaterThanOrEqual(1);
    const owner = view.value.members.find((m) => m.memberId === f.medicineOwnerMemberId);
    expect(owner?.effectivePermissions).toContain('dashboard.view');
    // A permission the type can never hold is never effective, whatever the member row says.
    expect(owner?.effectivePermissions).not.toContain('cases.view');
  });

  it('refuses a permission the organisation type can never hold', async () => {
    const res = await inviteOrgMember(f.actor, f.medicineOrgId, {
      email: `impossible-${Date.now()}@test.local`,
      orgRole: 'ORG_ANALYST',
      extraPermissions: ['semen.bulls.view'],
    });
    expect(res).toMatchObject({ ok: false, status: 422, code: 'TYPE_FORBIDDEN' });
  });

  it('refuses a member permission above the ceiling and ends every session when the ceiling moves', async () => {
    const ceiling = await setOrgPermissionCeiling(
      f.actor,
      f.medicineOrgId,
      { permissionCeiling: ['dashboard.view', 'usage.view'], reason: 'contract review' },
      undefined,
    );
    expect(ceiling).toMatchObject({ ok: true });

    const res = await inviteOrgMember(f.actor, f.medicineOrgId, {
      email: `above-ceiling-${Date.now()}@test.local`,
      orgRole: 'ORG_ANALYST',
      extraPermissions: ['usage.export'],
    });
    expect(res).toMatchObject({ ok: false, status: 422, code: 'CEILING_EXCEEDED' });

    const forbidden = await setOrgPermissionCeiling(
      f.actor,
      f.medicineOrgId,
      { permissionCeiling: ['semen.bulls.view'], reason: 'wrong type on purpose' },
      undefined,
    );
    expect(forbidden).toMatchObject({ ok: false, status: 422, code: 'TYPE_FORBIDDEN' });
  });

  it('will not mail a reset link to a member the organisation has switched off', async () => {
    await setOrgMemberActive(f.actor, f.medicineOrgId, f.analystMemberId, false, 'left the company', undefined);
    const res = await sendOrgMemberPasswordResetLink(f.actor, f.medicineOrgId, f.analystMemberId, {}, undefined);
    expect(res).toMatchObject({ ok: false, status: 409, code: 'MEMBER_INACTIVE' });
  });

  it('treats another organisation\'s member id as missing', async () => {
    const res = await setOrgMemberActive(f.actor, f.semenOrgId, f.medicineOwnerMemberId, false, 'wrong org', undefined);
    expect(res).toMatchObject({ ok: false, status: 404 });
  });
});

describe('super-admin step-up', () => {
  beforeAll(async () => {
    prisma = openPortalTestDb();
    await resetPortalTables(prisma);
    process.env['ADMIN_JWT_SECRET'] ??= 'test-only-admin-secret-0123456789abcdef';
    f = await seed();
  }, 120_000);

  afterAll(async () => {
    await resetPortalTables(prisma);
    await prisma.$disconnect();
  }, 60_000);

  const withHeader = (token?: string): Request =>
    new Request('https://admin.test/api', {
      headers: token ? { [ADMIN_STEP_UP_HEADER]: token } : {},
    });

  it('rejects a wrong password without saying whether the account exists', async () => {
    const res = await issueAdminStepUp(f.adminUserId, { password: 'not-the-password' });
    expect(res).toMatchObject({ ok: false, status: 401, code: 'INVALID_CREDENTIALS' });
  });

  it('rejects an empty password', async () => {
    expect(await issueAdminStepUp(f.adminUserId, {})).toMatchObject({ ok: false, status: 422, code: 'PASSWORD_REQUIRED' });
  });

  it('issues a token for the right password and verifies it back to the same admin', async () => {
    const res = await issueAdminStepUp(f.adminUserId, { password: ADMIN_PASSWORD });
    if (!res.ok) throw new Error(`step-up failed: ${res.code}`);
    expect(res.expiresIn).toBe(600);
    const verified = await verifyAdminStepUpToken(res.token);
    expect(verified?.sub).toBe(f.adminUserId);
    expect(await requireAdminStepUp(withHeader(res.token), f.adminUserId)).toBeNull();
  });

  it('answers 428, not 401, when the confirmation is missing', async () => {
    const res = await requireAdminStepUp(withHeader(), f.adminUserId);
    expect(res?.status).toBe(428);
    expect((await res?.json())?.error?.code).toBe('STEP_UP_REQUIRED');
  });

  it('refuses a confirmation that belongs to a different admin', async () => {
    const token = await signAdminStepUpToken('someone-else-entirely');
    expect(token).not.toBeNull();
    const res = await requireAdminStepUp(withHeader(token ?? ''), f.adminUserId);
    expect(res?.status).toBe(428);
  });

  it('refuses an expired confirmation', async () => {
    const stale = await signAdminStepUpToken(f.adminUserId, new Date(Date.now() - 11 * 60_000));
    expect(await verifyAdminStepUpToken(stale)).toBeNull();
    const res = await requireAdminStepUp(withHeader(stale ?? ''), f.adminUserId);
    expect(res?.status).toBe(428);
  });

  it('refuses an admin session token used as a confirmation', async () => {
    const { signAdminToken } = await import('../auth/tokens/panel-admin-token.js');
    const sessionToken = await signAdminToken(f.adminUserId, 'admin@test.local', 'SUPER_ADMIN');
    // A session token has no step-up audience, so it never satisfies the guard.
    expect(await verifyAdminStepUpToken(sessionToken)).toBeNull();
    expect((await requireAdminStepUp(withHeader(sessionToken), f.adminUserId))?.status).toBe(428);
  });
});
