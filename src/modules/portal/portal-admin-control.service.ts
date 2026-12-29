/**
 * Two super-admin capabilities that sit on top of the shared portal access model
 * (`portal-access.service.ts`) and exist only for support:
 *
 *  1. **Admin-set passwords.** An admin can create a portal account with a password they type or generate, or reset
 *     an existing member's password, instead of waiting for the member to accept an invitation or click a reset link.
 *     The plaintext is returned to the admin console exactly once, never stored and never logged; only the bcrypt hash
 *     reaches the database, and every session of that member ends in the same breath.
 *
 *  2. **Access takeover.** A SUPER_ADMIN can open a short-lived portal session as a specific member without knowing or
 *     changing that member's password — for "I am locked out, please look at it with me" support.
 *     - Super admin only.
 *     - Behind the same password re-entry (`admin-stepup.service.ts`) as the other actions that can strand a tenant.
 *     - A typed reason, carried on the grant and into both audit rows.
 *     - 20 minutes hard cap, single use: one handoff code, exchanged once for one session, and the session's own
 *       expiry is set to the grant's expiry so it cannot outlive it.
 *     - Visible inside the portal: `/auth/me` reports the live takeover, the shell renders a banner, and the member
 *       can end the session themselves.
 *     - Audited at both ends (`ADMIN_PORTAL_ACCESS_START` / `ADMIN_PORTAL_ACCESS_END`).
 *
 * What a takeover session deliberately **cannot** do: step-up actions. Those need an OTP mailed to the member's own
 * inbox, which the assisting admin does not have, so an admin looking over a member's shoulder cannot export data or
 * rewrite permissions from inside the session.
 */
import { createHash, randomBytes, randomInt } from 'node:crypto';

import bcrypt from 'bcryptjs';
import { z } from 'zod';

import { OrgMemberRole, OrganizationStatus, UserRole, UserStatus } from '../../generated/prisma/index.js';
import { getPrisma } from '../../shared/database/prisma.js';
import { sendPartnerMail } from '../partner-auth/partner-mailer.js';

import type { AdminActor, SvcFail, SvcOk } from './organization.service.js';
import { recordAdminAudit } from './portal-audit.js';
import type { MemberAccessDraft } from './portal-access.service.js';
import { resolveMemberAccess } from './portal-access.service.js';
import {
  createPortalSession,
  hashSid,
  revokePortalSessionBySidHash,
  revokePortalSessionsForUser,
} from './portal-session.service.js';
import { signPortalToken } from './portal-token.js';

const fail = (status: number, code: string, message: string): SvcFail => ({ ok: false, status, code, message });
const ok = <T>(value: T): SvcOk<T> => ({ ok: true, value });

/** Same floor the member self-service reset uses, so an admin cannot set something the member could not. */
export const ADMIN_PASSWORD_MIN_LENGTH = 10;
export const ADMIN_PASSWORD_MAX_LENGTH = 128;
/** Hard cap on an admin-assisted session. Short enough that forgetting to end one is not a long exposure. */
export const TAKEOVER_TTL_MINUTES = 20;
/** How long the one-time handoff code is worth. The admin console opens it immediately. */
export const TAKEOVER_HANDOFF_TTL_SECONDS = 120;

const BCRYPT_ROUNDS = 12;

/**
 * A generated password with no `0/O` or `1/l/I`, so it can be read off a screen and typed without a substitution
 * argument. 18 characters of this alphabet is ~103 bits — well past anything a portal login is defending against, and
 * it always contains a digit and a mixed-case letter so it survives any future composition rule.
 */
const PASSWORD_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
const DIGITS = '23456789';

export function generateAdminPassword(length = 18): string {
  const chars: string[] = [DIGITS[randomInt(0, DIGITS.length)]!, 'ABCDEFGHJKLMNPQRSTUVWXYZ'[randomInt(0, 24)]!];
  while (chars.length < length) chars.push(PASSWORD_ALPHABET[randomInt(0, PASSWORD_ALPHABET.length)]!);
  // Fisher-Yates over the whole array, so the guaranteed digit and letter are not always in the first two positions.
  for (let i = chars.length - 1; i > 0; i -= 1) {
    const j = randomInt(0, i + 1);
    [chars[i], chars[j]] = [chars[j]!, chars[i]!];
  }
  return chars.join('');
}

const passwordField = z
  .string()
  .min(ADMIN_PASSWORD_MIN_LENGTH, `পাসওয়ার্ড কমপক্ষে ${ADMIN_PASSWORD_MIN_LENGTH} অক্ষরের হতে হবে।`)
  .max(ADMIN_PASSWORD_MAX_LENGTH);

export const createMemberBodySchema = z
  .object({
    email: z.string().trim().email(),
    orgRole: z.nativeEnum(OrgMemberRole).default(OrgMemberRole.ORG_ADMIN),
    preset: z.string().trim().max(32).optional(),
    extraPermissions: z.array(z.string().trim()).optional(),
    deniedPermissions: z.array(z.string().trim()).optional(),
    /** Omit to have the server generate one; the response carries whichever was used, once. */
    password: passwordField.optional(),
    /** Emails the credentials through the partner mailer as well. The admin always sees the password regardless. */
    sendEmail: z.boolean().default(true),
    reason: z.string().trim().min(10).max(300),
  })
  .strict();

export const setPasswordBodySchema = z
  .object({
    password: passwordField.optional(),
    sendEmail: z.boolean().default(false),
    reason: z.string().trim().min(10).max(300),
  })
  .strict();

export const takeoverBodySchema = z
  .object({
    reason: z.string().trim().min(10).max(300),
  })
  .strict();

export const takeoverEndBodySchema = z
  .object({
    reason: z.string().trim().max(300).optional(),
  })
  .strict();

export const takeoverRedeemSchema = z
  .object({ code: z.string().trim().min(16).max(256) })
  .strict();

const sha256 = (v: string): string => createHash('sha256').update(v).digest('hex');

type OwnMember = {
  id: string;
  userId: string;
  orgRole: OrgMemberRole;
  preset: string | null;
  extraPermissions: string[];
  deniedPermissions: string[];
  isActive: boolean;
  email: string;
  userStatus: UserStatus;
  userRole: UserRole;
};

/** One member of this organisation, or null. A foreign member id is answered as 404 by every caller. */
async function ownMemberOf(organizationId: string, memberId: string): Promise<OwnMember | null> {
  const row = await getPrisma().organizationMember.findFirst({
    where: { id: memberId, organizationId },
    select: {
      id: true,
      userId: true,
      orgRole: true,
      preset: true,
      extraPermissions: true,
      deniedPermissions: true,
      isActive: true,
      user: { select: { email: true, status: true, role: true } },
    },
  });
  if (!row) return null;
  return {
    id: row.id,
    userId: row.userId,
    orgRole: row.orgRole,
    preset: row.preset,
    extraPermissions: row.extraPermissions,
    deniedPermissions: row.deniedPermissions,
    isActive: row.isActive,
    email: row.user.email ?? '',
    userStatus: row.user.status,
    userRole: row.user.role,
  };
}

async function sendCredentialMail(input: {
  to: string;
  organizationNameEn: string;
  email: string;
  password: string;
  kind: 'new' | 'reset';
}): Promise<boolean> {
  const base = process.env.PORTAL_BASE_URL?.trim() || 'http://localhost:3000';
  const login = `${base.replace(/\/$/, '')}/portal/login`;
  const lead =
    input.kind === 'new'
      ? `An account has been created for you at <b>${input.organizationNameEn}</b> on the Prani Doctor Portal.`
      : `Your Prani Doctor Portal password for <b>${input.organizationNameEn}</b> has been reset by an administrator.`;
  const mail = await sendPartnerMail({
    to: input.to,
    subject: `Prani Doctor Portal — ${input.kind === 'new' ? 'your account' : 'password reset'} (${input.organizationNameEn})`,
    text: `${lead.replace(/<[^>]+>/g, '')}\n\nEmail: ${input.email}\nPassword: ${input.password}\n\nSign in: ${login}\nChange it after signing in.`,
    html: `<p>${lead}</p><p><b>Email:</b> ${input.email}<br/><b>Password:</b> <code style="font-size:16px">${input.password}</code></p><p><a href="${login}">Sign in to the portal</a></p>`,
  });
  return mail.ok;
}

// ── 1. admin-set passwords ─────────────────────────────────────────────────────────────────────────────────

export interface AdminCredentialsResult {
  memberId: string;
  userId: string;
  email: string;
  /** Shown once in the admin console. Never stored, never logged, never included in the audit row. */
  password: string;
  generated: boolean;
  mailSent: boolean;
  sessionsRevoked: number;
}

/**
 * Creates a portal member that can sign in immediately, with a password the admin set (or the server generated).
 *
 * This is the alternative to the emailed invitation, not a replacement: `inviteOrgMember` is untouched and the
 * invitation path keeps working exactly as it did. What it does share with the invitation path is
 * `resolveMemberAccess`, so a preset expands to the same permissions whichever way the account arrives.
 */
export async function createOrgMemberWithPassword(
  actor: AdminActor,
  organizationId: string,
  input: unknown,
  request?: Request,
): Promise<SvcOk<AdminCredentialsResult> | SvcFail> {
  const parsed = createMemberBodySchema.safeParse(input);
  if (!parsed.success) return fail(422, 'INVALID_INPUT', parsed.error.issues[0]?.message ?? 'ইনপুট ঠিক নেই।');

  const prisma = getPrisma();
  const org = await prisma.organization.findUnique({
    where: { id: organizationId },
    select: {
      id: true,
      type: true,
      status: true,
      maxMembers: true,
      nameEn: true,
      permissionCeiling: true,
      _count: { select: { members: { where: { isActive: true } } } },
    },
  });
  if (!org) return fail(404, 'NOT_FOUND', 'প্রতিষ্ঠান খুঁজে পাওয়া যায়নি।');
  // An account created before the organisation is active could sign in to a portal that is not switched on.
  if (org.status !== OrganizationStatus.ACTIVE) {
    return fail(409, 'ORG_NOT_ACTIVE', 'প্রতিষ্ঠান সক্রিয় নয়; সক্রিয় করার পর সদস্য তৈরি করুন।');
  }
  if (org._count.members >= org.maxMembers) {
    return fail(409, 'MEMBER_LIMIT', `সদস্য সীমা (${org.maxMembers}) পূর্ণ হয়েছে।`);
  }

  const draft: MemberAccessDraft = {
    orgRole: parsed.data.orgRole,
    ...(parsed.data.preset !== undefined ? { preset: parsed.data.preset } : {}),
    ...(parsed.data.extraPermissions !== undefined ? { extraPermissions: parsed.data.extraPermissions } : {}),
    ...(parsed.data.deniedPermissions !== undefined ? { deniedPermissions: parsed.data.deniedPermissions } : {}),
  };
  const access = resolveMemberAccess(org.type, org.permissionCeiling, draft);
  if (!access.ok) return access;

  const email = parsed.data.email.toLowerCase();
  const existing = await prisma.user.findFirst({
    where: { email: { equals: email, mode: 'insensitive' } },
    select: { id: true, role: true },
  });
  if (existing && existing.role !== UserRole.ORG_USER) {
    return fail(409, 'EMAIL_IN_USE', 'এই ইমেইল দিয়ে অন্য ধরনের অ্যাকাউন্ট আছে।');
  }
  const alreadyMember = await prisma.organizationMember.findFirst({
    where: { organizationId, user: { email: { equals: email, mode: 'insensitive' } } },
    select: { id: true },
  });
  if (alreadyMember) return fail(409, 'ALREADY_MEMBER', 'এই ইমেইল ইতিমধ্যে প্রতিষ্ঠানের সদস্য।');

  const generated = parsed.data.password === undefined;
  const password = parsed.data.password ?? generateAdminPassword();
  const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
  const now = new Date();
  const granted = access.value;

  const memberId = await prisma.$transaction(async (tx) => {
    const user = existing
      ? await tx.user.update({
          where: { id: existing.id },
          data: { passwordHash, status: UserStatus.ACTIVE },
          select: { id: true },
        })
      : await tx.user.create({
          data: { email, passwordHash, role: UserRole.ORG_USER, status: UserStatus.ACTIVE },
          select: { id: true },
        });
    const member = await tx.organizationMember.create({
      data: {
        organizationId,
        userId: user.id,
        orgRole: granted.orgRole,
        preset: granted.preset,
        extraPermissions: granted.extraPermissions,
        deniedPermissions: granted.deniedPermissions,
        invitedById: actor.id,
        acceptedAt: now,
        isActive: true,
      },
      select: { id: true },
    });
    return { memberId: member.id, userId: user.id };
  });

  // An address that already had a portal account just got a new password: whoever was signed in as them is now out.
  const sessionsRevoked = existing
    ? await revokePortalSessionsForUser(memberId.userId, 'password_changed', { organizationId })
    : 0;

  const mailSent =
    parsed.data.sendEmail === true
      ? await sendCredentialMail({
          to: email,
          organizationNameEn: org.nameEn,
          email,
          password,
          kind: 'new',
        })
      : false;

  await recordAdminAudit({
    actorUserId: actor.id,
    actorRole: actor.role,
    action: 'ADMIN_SET_PORTAL_PASSWORD',
    targetType: 'OrganizationMember',
    targetId: memberId.memberId,
    organizationId,
    reason: parsed.data.reason,
    after: {
      email,
      mode: 'CREATE',
      orgRole: granted.orgRole,
      preset: granted.preset,
      passwordSource: generated ? 'GENERATED' : 'ADMIN_TYPED',
      mailSent,
      sessionsRevoked,
    },
    ...(request ? { request } : {}),
  });

  return ok({
    memberId: memberId.memberId,
    userId: memberId.userId,
    email,
    password,
    generated,
    mailSent,
    sessionsRevoked,
  });
}

/** Sets a member's password directly. Distinct from the reset-link flow, which the member completes themselves. */
export async function setOrgMemberPassword(
  actor: AdminActor,
  organizationId: string,
  memberId: string,
  input: unknown,
  request?: Request,
): Promise<SvcOk<AdminCredentialsResult> | SvcFail> {
  const parsed = setPasswordBodySchema.safeParse(input);
  if (!parsed.success) return fail(422, 'INVALID_INPUT', parsed.error.issues[0]?.message ?? 'ইনপুট ঠিক নেই।');
  const member = await ownMemberOf(organizationId, memberId);
  if (!member) return fail(404, 'NOT_FOUND', 'সদস্য খুঁজে পাওয়া যায়নি।');
  if (member.userRole !== UserRole.ORG_USER) {
    return fail(409, 'NOT_A_PORTAL_ACCOUNT', 'এই অ্যাকাউন্টটি পোর্টাল অ্যাকাউন্ট নয়।');
  }
  if (!member.email) return fail(422, 'EMAIL_UNAVAILABLE', 'এই সদস্যের ইমেইল ঠিকানা নেই।');
  const org = await getPrisma().organization.findUnique({ where: { id: organizationId }, select: { nameEn: true } });
  if (!org) return fail(404, 'NOT_FOUND', 'প্রত��ষ্ঠান খুঁজে পাওয়া যায়নি।');

  const generated = parsed.data.password === undefined;
  const password = parsed.data.password ?? generateAdminPassword();
  const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);

  // The password write and the session sweep are one action: a member whose password just changed must not keep
  // acting on a session opened with the old one.
  await getPrisma().user.update({ where: { id: member.userId }, data: { passwordHash } });
  const sessionsRevoked = await revokePortalSessionsForUser(member.userId, 'admin_password_reset', { organizationId });

  const mailSent = parsed.data.sendEmail
    ? await sendCredentialMail({
        to: member.email,
        organizationNameEn: org.nameEn,
        email: member.email,
        password,
        kind: 'reset',
      })
    : false;

  await recordAdminAudit({
    actorUserId: actor.id,
    actorRole: actor.role,
    action: 'ADMIN_SET_PORTAL_PASSWORD',
    targetType: 'OrganizationMember',
    targetId: member.id,
    organizationId,
    reason: parsed.data.reason,
    before: { email: member.email, orgRole: member.orgRole, isActive: member.isActive },
    after: {
      mode: 'RESET',
      passwordSource: generated ? 'GENERATED' : 'ADMIN_TYPED',
      mailSent,
      sessionsRevoked,
    },
    ...(request ? { request } : {}),
  });

  return ok({
    memberId: member.id,
    userId: member.userId,
    email: member.email,
    password,
    generated,
    mailSent,
    sessionsRevoked,
  });
}

// ── 2. access takeover ─────────────────────────────────────────────────────────────────────────────────────

export interface TakeoverStartResult {
  grantId: string;
  /** One-time. Exchanged by the portal at `/portal/assist?code=…`; the admin console never stores it. */
  handoffCode: string;
  /** Ready-made link for the admin console to open in a new tab. */
  assistUrl: string;
  expiresAt: string;
  handoffExpiresAt: string;
  memberEmail: string;
}

export interface ActiveTakeover {
  grantId: string;
  adminUserId: string;
  adminEmail: string | null;
  reason: string;
  startedAt: string;
  expiresAt: string;
}

function portalBaseUrl(): string {
  return (process.env.PORTAL_BASE_URL?.trim() || 'http://localhost:3000').replace(/\/$/, '');
}

/**
 * Opens a grant and returns a one-time handoff code.
 *
 * Nothing is created in the session table here: the session only exists once the code is exchanged, so a grant that
 * is never used leaves no live access behind — it simply expires.
 */
export async function startOrgMemberTakeover(
  actor: AdminActor,
  organizationId: string,
  memberId: string,
  input: unknown,
  request?: Request,
): Promise<SvcOk<TakeoverStartResult> | SvcFail> {
  const parsed = takeoverBodySchema.safeParse(input);
  if (!parsed.success) {
    return fail(422, 'REASON_REQUIRED', 'টেকওভারের কারণ লিখুন (কমপক্ষে ১০ অক্ষর)।');
  }
  const member = await ownMemberOf(organizationId, memberId);
  if (!member) return fail(404, 'NOT_FOUND', 'সদস্য খুঁজে পাওয়া যায়নি।');
  if (!member.isActive) return fail(409, 'MEMBER_INACTIVE', 'নিষ্ক্রিয় সদস্যের সেশন নেওয়া যায় না।');
  if (member.userRole !== UserRole.ORG_USER || member.userStatus !== UserStatus.ACTIVE) {
    return fail(409, 'MEMBER_UNUSABLE', 'এই অ্যাকাউন্টটি এখন সক্রিয় পোর্টাল অ্যাকাউন্ট নয়।');
  }
  const org = await getPrisma().organization.findUnique({
    where: { id: organizationId },
    select: { status: true },
  });
  if (!org) return fail(404, 'NOT_FOUND', 'প্রতিষ্ঠান খুঁজে পাওয়া যায়নি।');
  if (org.status !== OrganizationStatus.ACTIVE) {
    return fail(409, 'ORG_NOT_ACTIVE', 'প্রতিষ্ঠান সক্রিয় নয়।');
  }

  const prisma = getPrisma();
  const now = new Date();
  const live = await prisma.portalAccessTakeoverGrant.findFirst({
    where: { memberId: member.id, endedAt: null, expiresAt: { gt: now } },
    select: { id: true },
  });
  if (live) return fail(409, 'TAKEOVER_ACTIVE', 'এই সদস্যের জন্য ইতিমধ্যে একটি টেকওভার চলছে। আগে সেটি শেষ করুন।');

  const handoffCode = randomBytes(32).toString('base64url');
  const expiresAt = new Date(now.getTime() + TAKEOVER_TTL_MINUTES * 60 * 1000);
  const handoffExpiresAt = new Date(now.getTime() + TAKEOVER_HANDOFF_TTL_SECONDS * 1000);
  const grant = await prisma.portalAccessTakeoverGrant.create({
    data: {
      organizationId,
      memberId: member.id,
      memberUserId: member.userId,
      adminUserId: actor.id,
      reason: parsed.data.reason,
      handoffHash: sha256(handoffCode),
      handoffExpiresAt,
      expiresAt,
    },
    select: { id: true },
  });

  await recordAdminAudit({
    actorUserId: actor.id,
    actorRole: actor.role,
    action: 'ADMIN_PORTAL_ACCESS_START',
    targetType: 'OrganizationMember',
    targetId: member.id,
    organizationId,
    reason: parsed.data.reason,
    after: {
      grantId: grant.id,
      memberEmail: member.email,
      memberUserId: member.userId,
      expiresAt: expiresAt.toISOString(),
    },
    ...(request ? { request } : {}),
  });

  return ok({
    grantId: grant.id,
    handoffCode,
    assistUrl: `${portalBaseUrl()}/portal/assist?code=${encodeURIComponent(handoffCode)}`,
    expiresAt: expiresAt.toISOString(),
    handoffExpiresAt: handoffExpiresAt.toISOString(),
    memberEmail: member.email,
  });
}

export interface TakeoverRedeemResult {
  token: string;
  maxAge: number;
  expiresAt: string;
  grantId: string;
}

/**
 * Exchanges a handoff code for a real portal session, once.
 *
 * The claim is `updateMany({ where: { id, handoffHash } })`: two tabs racing the same link means one wins and the
 * other gets `409`, exactly like the password-reset token.
 */
export async function redeemTakeoverHandoff(
  input: unknown,
  request?: Request,
): Promise<SvcOk<TakeoverRedeemResult> | SvcFail> {
  const parsed = takeoverRedeemSchema.safeParse(input);
  if (!parsed.success) return fail(410, 'TAKEOVER_INVALID', 'এই লিংকটি আর ব্যবহার করা যাবে না।');
  const prisma = getPrisma();
  const now = new Date();
  const grant = await prisma.portalAccessTakeoverGrant.findUnique({
    where: { handoffHash: sha256(parsed.data.code) },
    select: {
      id: true,
      organizationId: true,
      memberUserId: true,
      expiresAt: true,
      handoffExpiresAt: true,
      endedAt: true,
      sessionSidHash: true,
    },
  });
  if (!grant || grant.endedAt || grant.sessionSidHash) {
    return fail(410, 'TAKEOVER_INVALID', 'এই লিংকটি আর ব্যবহার করা যাবে না।');
  }
  if (grant.expiresAt.getTime() <= now.getTime() || grant.handoffExpiresAt.getTime() <= now.getTime()) {
    return fail(410, 'TAKEOVER_EXPIRED', 'টেকওভারের সময় শেষ। অ্যাডমিনকে আবার শুরু করতে বলুন।');
  }

  const claimed = await prisma.portalAccessTakeoverGrant.updateMany({
    where: { id: grant.id, handoffHash: sha256(parsed.data.code) },
    data: { handoffHash: null, startedAt: now },
  });
  if (claimed.count !== 1) return fail(410, 'TAKEOVER_INVALID', 'এই লিংকটি আর ব্যবহার করা যাবে না।');

  const user = await prisma.user.findUnique({
    where: { id: grant.memberUserId },
    select: { email: true, role: true, status: true },
  });
  if (!user || user.role !== UserRole.ORG_USER || user.status !== UserStatus.ACTIVE) {
    return fail(403, 'FORBIDDEN', 'এই অ্যাকাউন্টটি এখন সক্রিয় পোর্টাল অ্যাকাউন্ট নয়।');
  }

  const remainingSeconds = Math.max(1, Math.floor((grant.expiresAt.getTime() - now.getTime()) / 1000));
  const session = await createPortalSession(
    {
      userId: grant.memberUserId,
      organizationId: grant.organizationId,
      maxAgeSeconds: remainingSeconds,
      ...(request ? { request } : {}),
    },
  );
  await prisma.portalAccessTakeoverGrant.update({
    where: { id: grant.id },
    data: { sessionSidHash: hashSid(session.sid) },
  });

  // No `stepUpAt`: a takeover session has to earn a fresh OTP like any other session, which the assisting admin
  // cannot receive. That is what keeps the takeover out of the step-up-gated actions.
  const token = await signPortalToken(
    { sub: grant.memberUserId, email: user.email ?? '', stage: 'active', sid: session.sid },
    remainingSeconds,
  );
  return ok({ token, maxAge: remainingSeconds, expiresAt: grant.expiresAt.toISOString(), grantId: grant.id });
}

/** The live grant behind a portal session, or null. Read by `/auth/me` to drive the "administrator is assisting" banner. */
export async function activeTakeoverForSession(sid: string | undefined): Promise<ActiveTakeover | null> {
  if (!sid) return null;
  const now = new Date();
  const grant = await getPrisma().portalAccessTakeoverGrant.findUnique({
    where: { sessionSidHash: hashSid(sid) },
    select: {
      id: true,
      adminUserId: true,
      reason: true,
      startedAt: true,
      expiresAt: true,
      endedAt: true,
    },
  });
  if (!grant || grant.endedAt || grant.expiresAt.getTime() <= now.getTime()) return null;
  const admin = await getPrisma().user.findUnique({
    where: { id: grant.adminUserId },
    select: { email: true },
  });
  return {
    grantId: grant.id,
    adminUserId: grant.adminUserId,
    adminEmail: admin?.email ?? null,
    reason: grant.reason,
    startedAt: (grant.startedAt ?? grant.expiresAt).toISOString(),
    expiresAt: grant.expiresAt.toISOString(),
  };
}

async function closeGrant(input: {
  grantId: string;
  endedBy: 'ADMIN' | 'MEMBER';
  endedById: string;
  memberUserId: string;
  sessionSidHash: string | null;
}): Promise<boolean> {
  const now = new Date();
  // Re-checked inside the update so two "end" clicks record one end, not two.
  const closed = await getPrisma().portalAccessTakeoverGrant.updateMany({
    where: { id: input.grantId, endedAt: null },
    data: { endedAt: now, endedBy: input.endedBy, endedById: input.endedById },
  });
  if (closed.count !== 1) return false;
  if (input.sessionSidHash) {
    await revokePortalSessionBySidHash(input.sessionSidHash, 'admin_takeover_ended', input.memberUserId);
  }
  return true;
}

/** Ends a takeover from the admin console. Idempotent: ending an ended grant is `ok` and writes no second row. */
export async function endOrgMemberTakeover(
  actor: AdminActor,
  organizationId: string,
  memberId: string,
  grantId: string,
  input: unknown,
  request?: Request,
): Promise<SvcOk<{ grantId: string; alreadyEnded: boolean; sessionRevoked: boolean }> | SvcFail> {
  const parsed = takeoverEndBodySchema.safeParse(input ?? {});
  if (!parsed.success) return fail(422, 'INVALID_INPUT', parsed.error.issues[0]?.message ?? 'ইনপুট ঠিক নেই।');
  const member = await ownMemberOf(organizationId, memberId);
  if (!member) return fail(404, 'NOT_FOUND', 'সদস্য খুঁজে পাওয়া যায়নি।');
  const grant = await getPrisma().portalAccessTakeoverGrant.findFirst({
    where: { id: grantId, organizationId, memberId: member.id },
    select: {
      id: true,
      endedAt: true,
      sessionSidHash: true,
      memberUserId: true,
      startedAt: true,
      expiresAt: true,
      reason: true,
    },
  });
  if (!grant) return fail(404, 'NOT_FOUND', 'টেকওভার খুঁজে পাওয়া যায়নি।');
  if (grant.endedAt) return ok({ grantId: grant.id, alreadyEnded: true, sessionRevoked: false });

  const closed = await closeGrant({
    grantId: grant.id,
    endedBy: 'ADMIN',
    endedById: actor.id,
    memberUserId: grant.memberUserId,
    sessionSidHash: grant.sessionSidHash,
  });
  if (closed) {
    await recordAdminAudit({
      actorUserId: actor.id,
      actorRole: actor.role,
      action: 'ADMIN_PORTAL_ACCESS_END',
      targetType: 'OrganizationMember',
      targetId: member.id,
      organizationId,
      reason: parsed.data.reason ?? grant.reason,
      after: {
        grantId: grant.id,
        endedBy: 'ADMIN',
        sessionRevoked: Boolean(grant.sessionSidHash),
        startedAt: grant.startedAt?.toISOString() ?? null,
        expiresAt: grant.expiresAt.toISOString(),
      },
      ...(request ? { request } : {}),
    });
  }
  return ok({ grantId: grant.id, alreadyEnded: !closed, sessionRevoked: Boolean(grant.sessionSidHash) });
}

/**
 * Ends the takeover from **inside** the portal, by the member being assisted (or by the admin in that tab).
 *
 * The member's own session is revoked: an assisted session is not something to keep using after the assistance ends.
 */
export async function endOwnTakeover(
  session: { sub: string; sid?: string },
  input: unknown,
  request?: Request,
): Promise<SvcOk<{ ended: boolean }> | SvcFail> {
  if (!session.sid) return fail(400, 'NO_SESSION', 'কোনো চলতি সেশন নেই।');
  const parsed = takeoverEndBodySchema.safeParse(input ?? {});
  if (!parsed.success) return fail(422, 'INVALID_INPUT', parsed.error.issues[0]?.message ?? 'ইনপুট ঠিক নেই।');
  const grant = await getPrisma().portalAccessTakeoverGrant.findUnique({
    where: { sessionSidHash: hashSid(session.sid) },
    select: {
      id: true,
      organizationId: true,
      memberId: true,
      memberUserId: true,
      adminUserId: true,
      reason: true,
      startedAt: true,
      expiresAt: true,
      endedAt: true,
    },
  });
  if (!grant) return fail(404, 'NOT_FOUND', 'এই সেশনটি অ্যাডমিন-সহায়িত নয়।');
  if (grant.endedAt) return ok({ ended: false });

  const closed = await closeGrant({
    grantId: grant.id,
    endedBy: 'MEMBER',
    endedById: session.sub,
    memberUserId: grant.memberUserId,
    sessionSidHash: hashSid(session.sid),
  });
  if (closed) {
    await recordAdminAudit({
      // The grant's admin is the actor of record: this row explains what became of *their* takeover.
      actorUserId: grant.adminUserId,
      actorRole: 'SUPER_ADMIN',
      action: 'ADMIN_PORTAL_ACCESS_END',
      targetType: 'OrganizationMember',
      targetId: grant.memberId,
      organizationId: grant.organizationId,
      reason: parsed.data.reason ?? grant.reason,
      after: {
        grantId: grant.id,
        endedBy: 'MEMBER',
        endedById: session.sub,
        startedAt: grant.startedAt?.toISOString() ?? null,
        expiresAt: grant.expiresAt.toISOString(),
      },
      ...(request ? { request } : {}),
    });
  }
  return ok({ ended: closed });
}
