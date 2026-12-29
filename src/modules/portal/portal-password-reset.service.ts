/**
 * Portal password reset for external organisation users.
 *
 * Two properties drive the whole design:
 *
 *  1. **No account enumeration.** A request for an address that does not exist, an address that belongs to an admin
 *     or partner account, an address whose owner asked a minute ago, and a real address all get the same 200 and the
 *     same sentence. Only per-address throttling is visible, and it is counted against the *requesting* address, not
 *     against the account, so it says nothing about who has an account here.
 *  2. **A reset link is a bearer credential.** The token is 32 random bytes, only `sha256(token)` is stored, it is
 *     single-use (`usedAt`), it expires in minutes, and using it ends every portal session the user holds — a reset
 *     is what somebody does when they think their account is compromised.
 */
import { createHash, randomBytes } from 'node:crypto';

import bcrypt from 'bcryptjs';
import { z } from 'zod';

import { AuthAuditAction, OrganizationStatus, UserRole, UserStatus } from '../../generated/prisma/index.js';
import { getPrisma } from '../../shared/database/prisma.js';
import { authRequestContext, recordAuthAuditFireAndForget } from '../auth/auth-audit.service.js';
import { AUTH_CHANNELS } from '../auth/identity-core.js';
import { sendPartnerMail } from '../partner-auth/partner-mailer.js';

import { revokePortalSessionsForUser } from './portal-session.service.js';

/** Minutes a link stays usable. Short on purpose: the user is at the keyboard when they ask for it. */
export const RESET_TOKEN_TTL_MINUTES = 30;
/** A per-user cooldown, applied by silently not sending rather than by answering 429 (429 would leak existence). */
export const RESET_COOLDOWN_SECONDS = 60;
export const RESET_MAX_PER_USER_PER_HOUR = 5;
export const RESET_MAX_PER_IP_PER_HOUR = 20;
export const RESET_MIN_PASSWORD_LENGTH = 10;
const RESET_MAX_PASSWORD_LENGTH = 128;

export type ResetFail = { ok: false; status: number; code: string; message: string };
export type ResetDone = { ok: true };

const fail = (status: number, code: string, message: string): ResetFail => ({ ok: false, status, code, message });

/** The one sentence every request path answers with, whatever actually happened. */
export const RESET_NEUTRAL_MESSAGE =
  'If that address belongs to a portal account, a reset link has been sent. It expires in 30 minutes.';

const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex');

/**
 * The requesting address, hashed. It is only ever compared, never displayed, so the plain address is not needed —
 * and not keeping it means the reset table cannot be turned into a log of who tried to reset what from where.
 */
function ipHashFor(request?: Request): string | null {
  const ip = authRequestContext(request).ipAddress;
  return ip ? sha256(`portal-reset:${ip}`) : null;
}

export function isAcceptablePortalPassword(password: string): boolean {
  return password.length >= RESET_MIN_PASSWORD_LENGTH && password.length <= RESET_MAX_PASSWORD_LENGTH;
}

export const requestResetBodySchema = z.object({ email: z.string().trim().toLowerCase().email() });
export const confirmResetBodySchema = z.object({
  token: z.string().trim().min(20).max(200),
  password: z.string().min(RESET_MIN_PASSWORD_LENGTH).max(RESET_MAX_PASSWORD_LENGTH),
});

/**
 * Step 1 — send a link.
 *
 * `ok: true` is returned for every input that is not malformed: unknown address, admin address, cooldown, mail
 * failure. The only ways to get a non-200 are a malformed body (422) and an address that has burned its per-address
 * budget (429) — both of which depend on the caller, not on the account.
 */
export async function requestPortalPasswordReset(input: unknown, request?: Request): Promise<ResetDone | ResetFail> {
  const parsed = requestResetBodySchema.safeParse(input);
  if (!parsed.success) return fail(422, 'INVALID_INPUT', 'Enter a valid email address.');
  const email = parsed.data.email;
  const prisma = getPrisma();
  const ctx = authRequestContext(request);
  const ipHash = ipHashFor(request);
  const hourAgo = new Date(Date.now() - 60 * 60 * 1000);

  if (ipHash) {
    const fromThisAddress = await prisma.portalPasswordReset.count({
      where: { ipHash, createdAt: { gte: hourAgo } },
    });
    if (fromThisAddress >= RESET_MAX_PER_IP_PER_HOUR) {
      return fail(429, 'RESET_TOO_MANY', 'Too many requests from this address. Try again in an hour.');
    }
  }

  // Only a live external-portal account can be reset here. Anything else is answered neutrally and nothing is sent.
  const user = await prisma.user.findFirst({
    where: { email: { equals: email, mode: 'insensitive' } },
    select: {
      id: true,
      email: true,
      role: true,
      status: true,
      organizationMemberships: {
        where: { isActive: true },
        select: { organization: { select: { status: true } } },
      },
    },
  });
  const usable =
    user &&
    user.role === UserRole.ORG_USER &&
    user.status === UserStatus.ACTIVE &&
    user.organizationMemberships.some((m) => m.organization.status === OrganizationStatus.ACTIVE);
  if (!user || !usable) return { ok: true };

  const recent = await prisma.portalPasswordReset.findFirst({
    where: { userId: user.id, createdAt: { gte: new Date(Date.now() - RESET_COOLDOWN_SECONDS * 1000) } },
    select: { id: true },
  });
  if (recent) {
    recordAuthAuditFireAndForget({
      action: AuthAuditAction.PASSWORD_RESET_REQUESTED,
      channel: AUTH_CHANNELS.orgPortal,
      userId: user.id,
      ...ctx,
      metadata: { outcome: 'cooldown_skipped' },
    });
    return { ok: true };
  }
  const lastHour = await prisma.portalPasswordReset.count({
    where: { userId: user.id, createdAt: { gte: hourAgo } },
  });
  if (lastHour >= RESET_MAX_PER_USER_PER_HOUR) {
    recordAuthAuditFireAndForget({
      action: AuthAuditAction.PASSWORD_RESET_REQUESTED,
      channel: AUTH_CHANNELS.orgPortal,
      userId: user.id,
      ...ctx,
      metadata: { outcome: 'budget_skipped' },
    });
    return { ok: true };
  }

  const token = randomBytes(32).toString('base64url');
  await prisma.portalPasswordReset.create({
    data: {
      userId: user.id,
      tokenHash: sha256(token),
      expiresAt: new Date(Date.now() + RESET_TOKEN_TTL_MINUTES * 60 * 1000),
      ...(ipHash ? { ipHash } : {}),
    },
  });

  const base = process.env['PORTAL_BASE_URL']?.trim() || 'http://localhost:3000';
  const link = `${base.replace(/\/$/, '')}/portal/reset-password/confirm?token=${token}`;
  const mail = await sendPartnerMail({
    to: email,
    subject: 'Reset your Prani Doctor Portal password',
    text: `Reset your Prani Doctor Portal password within ${RESET_TOKEN_TTL_MINUTES} minutes: ${link}\n\nIf you did not ask for this, ignore this email; your password has not changed.`,
    html:
      `<p>Somebody asked to reset the password for this address on the Prani Doctor Portal.</p>` +
      `<p><a href="${link}">Choose a new password</a> — the link works once and expires in ${RESET_TOKEN_TTL_MINUTES} minutes.</p>` +
      `<p>If you did not ask for this, ignore this email; your password has not changed.</p>`,
  });
  recordAuthAuditFireAndForget({
    action: AuthAuditAction.PASSWORD_RESET_REQUESTED,
    channel: AUTH_CHANNELS.orgPortal,
    userId: user.id,
    ...ctx,
    metadata: { outcome: mail.ok ? 'sent' : 'mail_failed', mailOk: mail.ok },
  });
  // A mail failure is logged, not surfaced: telling the caller would say the address exists.
  if (!mail.ok) console.error(`[portal-password-reset] delivery failed: ${mail.reason}`);
  return { ok: true };
}

/**
 * Step 2 — spend the token and set the new password.
 *
 * Every rejection answers the same 410 with the same sentence: expired, already used, withdrawn by a later request,
 * belonging to a suspended organisation, or simply made up. The only way to tell them apart is the audit log.
 */
export async function confirmPortalPasswordReset(input: unknown, request?: Request): Promise<ResetDone | ResetFail> {
  const parsed = confirmResetBodySchema.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const short = issue?.path[0] === 'password';
    return fail(
      422,
      short ? 'WEAK_PASSWORD' : 'INVALID_INPUT',
      short
        ? `Your password must be at least ${RESET_MIN_PASSWORD_LENGTH} characters.`
        : 'That reset link is not valid.',
    );
  }
  const prisma = getPrisma();
  const ctx = authRequestContext(request);
  const invalid = (): ResetFail =>
    fail(410, 'RESET_LINK_INVALID', 'This reset link is no longer valid. Request a new one.');

  const row = await prisma.portalPasswordReset.findUnique({
    where: { tokenHash: sha256(parsed.data.token) },
    select: { id: true, userId: true, usedAt: true, expiresAt: true },
  });
  if (!row || row.usedAt || row.expiresAt.getTime() <= Date.now()) return invalid();

  const user = await prisma.user.findUnique({
    where: { id: row.userId },
    select: {
      id: true,
      role: true,
      status: true,
      organizationMemberships: {
        where: { isActive: true },
        select: { organization: { select: { status: true } } },
      },
    },
  });
  const usable =
    user &&
    user.role === UserRole.ORG_USER &&
    user.status === UserStatus.ACTIVE &&
    user.organizationMemberships.some((m) => m.organization.status === OrganizationStatus.ACTIVE);
  if (!user || !usable) return invalid();

  // Claim the token first: two tabs submitting at once must not both get through.
  const claim = await prisma.portalPasswordReset.updateMany({
    where: { id: row.id, usedAt: null },
    data: { usedAt: new Date() },
  });
  if (claim.count !== 1) return invalid();

  const passwordHash = await bcrypt.hash(parsed.data.password, 12);
  await prisma.user.update({ where: { id: user.id }, data: { passwordHash } });
  // Any other link that is still open would be a second way in with the old address; retire them all.
  await prisma.portalPasswordReset.updateMany({
    where: { userId: user.id, usedAt: null },
    data: { usedAt: new Date() },
  });
  const revoked = await revokePortalSessionsForUser(user.id, 'password_reset');
  recordAuthAuditFireAndForget({
    action: AuthAuditAction.PASSWORD_RESET_COMPLETED,
    channel: AUTH_CHANNELS.orgPortal,
    userId: user.id,
    ...ctx,
    metadata: { sessionsRevoked: revoked },
  });
  return { ok: true };
}
