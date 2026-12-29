import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';

import bcrypt from 'bcryptjs';
import { z } from 'zod';

import { AuthAuditAction, OrganizationStatus, UserRole, UserStatus } from '../../generated/prisma/index.js';
import { getPrisma } from '../../shared/database/prisma.js';
import { authRequestContext, recordAuthAuditFireAndForget } from '../auth/auth-audit.service.js';
import { AUTH_CHANNELS } from '../auth/identity-core.js';
import { sendPartnerMail } from '../partner-auth/partner-mailer.js';

import { pickLiveMembership } from './portal-membership.js';
import { recordPortalOtpDevSend } from './portal-otp-dev-log.js';
import { effectivePermissions, type PortalPermission } from './portal-permissions.js';
import { createPortalSession, revokePortalSession, revokePortalSessionsForUser } from './portal-session.service.js';
import {
  getPortalJwtSecret,
  signPortalToken,
  type PortalJwtPayload,
} from './portal-token.js';

export const OTP_TTL_MS = 10 * 60 * 1000;
export const OTP_MAX_ATTEMPTS = 5;
export const OTP_RESEND_GAP_MS = 45 * 1000;

export const loginBodySchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1),
});
export const otpBodySchema = z.object({ code: z.string().trim().regex(/^\d{6}$/) });

export type PortalActor = {
  userId: string;
  email: string;
  displayName: string | null;
  organization: {
    id: string;
    type: import('../../generated/prisma/index.js').OrganizationType;
    nameBn: string;
    nameEn: string;
    vetCompanyId: string | null;
    catalogCompanyId: string | null;
    semenProviderId: string | null;
    featureFlags: unknown;
    /** Super-admin ceiling; empty means "no ceiling". */
    permissionCeiling: string[];
    /** Modules the super admin switched off. A module with no row is enabled, so this list is normally empty. */
    disabledModules: import('../../generated/prisma/index.js').OrganizationModule[];
  };
  memberId: string;
  orgRole: import('../../generated/prisma/index.js').OrgMemberRole;
  permissions: PortalPermission[];
};

export type AuthFail = { ok: false; status: number; code: string; message: string };
const fail = (status: number, code: string, message: string): AuthFail => ({ ok: false, status, code, message });

export function hashOtp(userId: string, code: string): string {
  const key = getPortalJwtSecret();
  if (!key) throw new Error('PORTAL_JWT_SECRET is not configured');
  return createHmac('sha256', key).update(`${userId}:${code}`).digest('hex');
}

function safeEq(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

export function generateOtp(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, '0');
}

async function issueChallenge(
  userId: string,
  email: string,
  purpose: 'LOGIN' | 'STEP_UP',
  request?: Request,
): Promise<{ ok: true } | AuthFail> {
  const prisma = getPrisma();
  const last = await prisma.orgLoginChallenge.findFirst({
    where: { userId, purpose, consumedAt: null },
    orderBy: { createdAt: 'desc' },
  });
  if (last && Date.now() - last.createdAt.getTime() < OTP_RESEND_GAP_MS) {
    return fail(429, 'OTP_TOO_SOON', 'অনুগ্রহ করে কিছুক্ষণ পর আবার চেষ্টা করুন।');
  }
  const code = generateOtp();
  const ctx = authRequestContext(request);
  const expiresAt = new Date(Date.now() + OTP_TTL_MS);
  await prisma.orgLoginChallenge.create({
    data: {
      userId,
      purpose,
      codeHash: hashOtp(userId, code),
      expiresAt,
      ipAddress: ctx.ipAddress ?? null,
    },
  });
  const mail = await sendPartnerMail({
    to: email,
    subject: 'Prani Doctor Portal — verification code',
    text: `Your verification code is ${code}. It expires in 10 minutes.`,
    html: `<p>Your Prani Doctor Portal verification code is <b style="font-size:20px;letter-spacing:3px">${code}</b>.</p><p>It expires in 10 minutes. If you did not request it, ignore this email.</p>`,
  });
  recordPortalOtpDevSend({
    email,
    purpose,
    plainCode: code,
    expiresAt,
    mailOk: mail.ok,
    ipAddress: ctx.ipAddress ?? null,
  });
  recordAuthAuditFireAndForget({
    action: AuthAuditAction.ORG_STEP_UP_SENT,
    channel: AUTH_CHANNELS.orgPortal,
    userId,
    ...ctx,
    metadata: { purpose, mailOk: mail.ok },
  });
  if (!mail.ok) return fail(502, 'MAIL_FAILED', 'কোড পাঠানো যায়নি। কিছুক্ষণ পর আবার চেষ্টা করুন।');
  return { ok: true };
}

export class PortalAuthService {
  /** Step 1: password. Sends OTP; the returned token only works for the OTP endpoints. */
  async login(input: unknown, request?: Request): Promise<{ ok: true; token: string; maxAge: number } | AuthFail> {
    const parsed = loginBodySchema.safeParse(input);
    if (!parsed.success) return fail(422, 'INVALID_INPUT', 'ইমেইল বা পাসওয়ার্ড সঠিক নয়।');
    if (!getPortalJwtSecret()) return fail(500, 'SERVER_ERROR', 'Portal signing is not configured');
    const ctx = authRequestContext(request);
    const prisma = getPrisma();
    const user = await prisma.user.findFirst({
      where: { email: { equals: parsed.data.email, mode: 'insensitive' } },
      include: {
        organizationMemberships: { where: { isActive: true }, include: { organization: true } },
      },
    });
    const usable =
      user &&
      user.role === UserRole.ORG_USER &&
      user.status === UserStatus.ACTIVE &&
      user.organizationMemberships.some((m) => m.organization.status === OrganizationStatus.ACTIVE);
    const ok = usable ? await bcrypt.compare(parsed.data.password, user.passwordHash) : false;
    if (!usable || !ok || !user) {
      recordAuthAuditFireAndForget({
        action: AuthAuditAction.LOGIN_FAILURE,
        channel: AUTH_CHANNELS.orgPortal,
        ...(user ? { userId: user.id } : {}),
        ...ctx,
        metadata: { code: 'invalid_credentials' },
      });
      return fail(401, 'INVALID_CREDENTIALS', 'ইমেইল বা পাসওয়ার্ড সঠিক নয়।');
    }
    const sent = await issueChallenge(user.id, parsed.data.email, 'LOGIN', request);
    if (!sent.ok) return sent;
    const token = await signPortalToken({ sub: user.id, email: parsed.data.email, stage: 'otp_pending' }, OTP_TTL_MS / 1000);
    return { ok: true, token, maxAge: OTP_TTL_MS / 1000 };
  }

  async resendLoginOtp(session: PortalJwtPayload, request?: Request): Promise<{ ok: true } | AuthFail> {
    if (session.stage !== 'otp_pending') return fail(400, 'BAD_STAGE', 'Not awaiting OTP');
    return issueChallenge(session.sub, session.email, 'LOGIN', request);
  }

  /** Verifies the latest open challenge. */
  private async consume(userId: string, purpose: 'LOGIN' | 'STEP_UP', code: string, request?: Request): Promise<{ ok: true } | AuthFail> {
    const prisma = getPrisma();
    const ctx = authRequestContext(request);
    const ch = await prisma.orgLoginChallenge.findFirst({
      where: { userId, purpose, consumedAt: null },
      orderBy: { createdAt: 'desc' },
    });
    if (!ch || ch.expiresAt.getTime() < Date.now()) return fail(401, 'OTP_EXPIRED', 'কোডের মেয়াদ শেষ। নতুন কোড নিন।');
    if (ch.attempts >= OTP_MAX_ATTEMPTS) return fail(429, 'OTP_LOCKED', 'অনেকবার ভুল হয়েছে। নতুন কোড নিন।');
    if (!safeEq(ch.codeHash, hashOtp(userId, code))) {
      const bumped = await prisma.orgLoginChallenge.update({ where: { id: ch.id }, data: { attempts: { increment: 1 } }, select: { attempts: true } });
      // Repeated wrong codes: treat as an attack on the account and end every live session of the user.
      if (bumped.attempts >= OTP_MAX_ATTEMPTS) await revokePortalSessionsForUser(userId, 'otp_abuse');
      recordAuthAuditFireAndForget({
        action: AuthAuditAction.ORG_STEP_UP_FAIL,
        channel: AUTH_CHANNELS.orgPortal,
        userId,
        ...ctx,
        metadata: { purpose },
      });
      return fail(401, 'OTP_INVALID', 'কোডটি সঠিক নয়।');
    }
    const upd = await prisma.orgLoginChallenge.updateMany({ where: { id: ch.id, consumedAt: null }, data: { consumedAt: new Date() } });
    if (upd.count !== 1) return fail(401, 'OTP_INVALID', 'কোডটি সঠিক নয়।');
    recordAuthAuditFireAndForget({
      action: AuthAuditAction.ORG_STEP_UP_OK,
      channel: AUTH_CHANNELS.orgPortal,
      userId,
      ...ctx,
      metadata: { purpose },
    });
    return { ok: true };
  }

  /** Step 2: OTP → active session. */
  async verifyLogin(session: PortalJwtPayload, input: unknown, request?: Request): Promise<{ ok: true; token: string } | AuthFail> {
    if (session.stage !== 'otp_pending') return fail(400, 'BAD_STAGE', 'Not awaiting OTP');
    const parsed = otpBodySchema.safeParse(input);
    if (!parsed.success) return fail(422, 'INVALID_INPUT', 'ছয় অঙ্কের কোড দিন।');
    const used = await this.consume(session.sub, 'LOGIN', parsed.data.code, request);
    if (!used.ok) return used;

    const prisma = getPrisma();
    let sid: string;
    try {
      const memberships = await prisma.organizationMember.findMany({
        where: { userId: session.sub, isActive: true },
        include: { organization: { select: { status: true } } },
        orderBy: { createdAt: 'asc' },
      });
      const primary = pickLiveMembership(memberships);
      sid = (await createPortalSession({ userId: session.sub, organizationId: primary?.organizationId ?? null, ...(request ? { request } : {}) })).sid;
    } catch {
      return fail(500, 'SERVER_ERROR', 'Could not create session');
    }
    await prisma.organizationMember.updateMany({
      where: { userId: session.sub, isActive: true },
      data: { lastLoginAt: new Date() },
    });
    recordAuthAuditFireAndForget({
      action: AuthAuditAction.LOGIN_SUCCESS,
      channel: AUTH_CHANNELS.orgPortal,
      userId: session.sub,
      role: UserRole.ORG_USER,
      ...authRequestContext(request),
    });
    const payload: PortalJwtPayload = {
      sub: session.sub,
      email: session.email,
      stage: 'active',
      stepUpAt: Math.floor(Date.now() / 1000),
      sid,
    };
    return { ok: true, token: await signPortalToken(payload) };
  }

  async requestStepUp(session: PortalJwtPayload, request?: Request): Promise<{ ok: true } | AuthFail> {
    if (session.stage !== 'active') return fail(401, 'UNAUTHORIZED', 'Not signed in');
    return issueChallenge(session.sub, session.email, 'STEP_UP', request);
  }

  async verifyStepUp(session: PortalJwtPayload, input: unknown, request?: Request): Promise<{ ok: true; token: string } | AuthFail> {
    if (session.stage !== 'active') return fail(401, 'UNAUTHORIZED', 'Not signed in');
    const parsed = otpBodySchema.safeParse(input);
    if (!parsed.success) return fail(422, 'INVALID_INPUT', 'ছয় অঙ্কের কোড দিন।');
    const used = await this.consume(session.sub, 'STEP_UP', parsed.data.code, request);
    if (!used.ok) return used;
    const payload: PortalJwtPayload = { ...session, stepUpAt: Math.floor(Date.now() / 1000) };
    return { ok: true, token: await signPortalToken(payload) };
  }

  async logout(session: PortalJwtPayload | null): Promise<void> {
    if (!session) return;
    await revokePortalSession(session.sid, 'logout');
  }

  /** Current user + organisation + effective permissions, or null if anything is no longer valid. */
  async resolveActor(session: PortalJwtPayload, preferredOrgId?: string | null): Promise<PortalActor | null> {
    if (session.stage !== 'active') return null;
    const user = await getPrisma().user.findUnique({
      where: { id: session.sub },
      include: {
        organizationMemberships: {
          where: { isActive: true },
          include: {
            organization: {
              include: { moduleFlags: { where: { enabled: false }, select: { module: true } } },
            },
          },
        },
      },
    });
    if (!user || user.role !== UserRole.ORG_USER || user.status !== UserStatus.ACTIVE) return null;
    const m = pickLiveMembership(user.organizationMemberships, preferredOrgId);
    if (!m) return null;
    const o = m.organization;
    return {
      userId: user.id,
      email: user.email ?? '',
      displayName: null,
      organization: {
        id: o.id,
        type: o.type,
        nameBn: o.nameBn,
        nameEn: o.nameEn,
        vetCompanyId: o.vetCompanyId,
        catalogCompanyId: o.catalogCompanyId,
        semenProviderId: o.semenProviderId,
        featureFlags: o.featureFlags,
        permissionCeiling: o.permissionCeiling,
        disabledModules: o.moduleFlags.map((f) => f.module),
      },
      memberId: m.id,
      orgRole: m.orgRole,
      permissions: effectivePermissions({
        orgType: o.type,
        orgRole: m.orgRole,
        extraPermissions: m.extraPermissions,
        deniedPermissions: m.deniedPermissions,
        ceiling: o.permissionCeiling,
      }),
    };
  }
}

let svc: PortalAuthService | null = null;
export function getPortalAuthService(): PortalAuthService {
  svc ??= new PortalAuthService();
  return svc;
}
