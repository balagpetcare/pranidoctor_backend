/**
 * Super-admin step-up: a second check in front of the handful of actions that can lock a customer out or move money.
 *
 * The admin auth stack has no OTP primitive (there is no admin mailer, no admin challenge table, and the admin panel
 * signs in with a password only), so the second factor here is **password re-entry**: the admin types their own
 * password again, it is verified with the same bcrypt hash the sign-in uses, and a short-lived token is issued.
 *
 * The issued token is a separate JWT audience (`admin-stepup`) signed with the admin secret. It is deliberately NOT
 * a second session: it only proves "this admin re-entered their password in the last ten minutes", it is bound to
 * one user id, and every guarded route checks that binding against the actors it already resolved. It travels in the
 * `x-admin-step-up` header rather than a cookie so two admin tabs cannot share one confirmation by accident.
 */
import bcrypt from 'bcryptjs';
import { SignJWT, jwtVerify } from 'jose';

import { AuthAuditAction, UserRole, UserStatus } from '../../generated/prisma/index.js';
import { jsonError } from '../../legacy/web/lib/api-response.js';
import { getPrisma } from '../../shared/database/prisma.js';
import { authRequestContext, recordAuthAuditFireAndForget } from '../auth/auth-audit.service.js';
import { AUTH_CHANNELS } from '../auth/identity-core.js';
import { getAdminJwtSecret } from '../auth/tokens/panel-admin-token.js';

export const ADMIN_STEP_UP_HEADER = 'x-admin-step-up';
/** How long a confirmation stays usable. Short enough that a stolen token is worth little, long enough to finish a task. */
export const ADMIN_STEP_UP_TTL_SECONDS = 10 * 60;

const ALG = 'HS256';
const AUD = 'admin-stepup';

export type StepUpOk = { ok: true; token: string; expiresIn: number };
export type StepUpFail = { ok: false; status: number; code: string; message: string };

function secretKey(): Uint8Array | null {
  const secret = getAdminJwtSecret();
  return secret ? new TextEncoder().encode(secret) : null;
}

export async function signAdminStepUpToken(adminUserId: string, now: Date = new Date()): Promise<string | null> {
  const key = secretKey();
  if (!key) return null;
  const issuedAt = Math.floor(now.getTime() / 1000);
  return new SignJWT({ scope: 'admin_step_up' })
    .setProtectedHeader({ alg: ALG })
    .setSubject(adminUserId)
    .setAudience(AUD)
    .setIssuedAt(issuedAt)
    .setExpirationTime(issuedAt + ADMIN_STEP_UP_TTL_SECONDS)
    .sign(key);
}

/** The token's subject, or null when it is expired, forged, or not a step-up token at all. */
export async function verifyAdminStepUpToken(
  token: string | null | undefined,
  now: Date = new Date(),
): Promise<{ sub: string; expiresAt: Date } | null> {
  if (!token) return null;
  const key = secretKey();
  if (!key) return null;
  try {
    const { payload } = await jwtVerify(token, key, { algorithms: [ALG], audience: AUD });
    if (payload.scope !== 'admin_step_up') return null;
    if (typeof payload.sub !== 'string' || payload.sub.length === 0) return null;
    if (typeof payload.exp !== 'number' || payload.exp * 1000 <= now.getTime()) return null;
    return { sub: payload.sub, expiresAt: new Date(payload.exp * 1000) };
  } catch {
    return null;
  }
}

/**
 * Step 1 of the flow: verify the admin's current password and hand back a token.
 *
 * A wrong password is audited and answered with the same generic message a wrong sign-in gets, so this endpoint
 * cannot be used to learn anything an attacker did not already have to know.
 */
export async function issueAdminStepUp(
  adminUserId: string,
  input: unknown,
  request?: Request,
): Promise<StepUpOk | StepUpFail> {
  const password =
    typeof input === 'object' && input !== null && typeof (input as { password?: unknown }).password === 'string'
      ? ((input as { password: string }).password as string)
      : '';
  const ctx = authRequestContext(request);
  const fail = (status: number, code: string, message: string): StepUpFail => {
    recordAuthAuditFireAndForget({
      action: AuthAuditAction.ADMIN_STEP_UP_FAIL,
      channel: AUTH_CHANNELS.adminPanel,
      userId: adminUserId,
      ...ctx,
      metadata: { code },
    });
    return { ok: false, status, code, message };
  };

  if (!password) return fail(422, 'PASSWORD_REQUIRED', 'পাসওয়ার্ড দিন।');
  if (!secretKey()) return fail(500, 'SERVER_ERROR', 'Admin signing is not configured.');

  const admin = await getPrisma().user.findUnique({
    where: { id: adminUserId },
    select: { id: true, passwordHash: true, role: true, status: true },
  });
  if (
    !admin ||
    admin.status !== UserStatus.ACTIVE ||
    (admin.role !== UserRole.ADMIN && admin.role !== UserRole.SUPER_ADMIN)
  ) {
    return fail(403, 'FORBIDDEN', 'এই কাজের অনুমতি নেই।');
  }
  const matches = await bcrypt.compare(password, admin.passwordHash).catch(() => false);
  if (!matches) return fail(401, 'INVALID_CREDENTIALS', 'পাসওয়ার্ড সঠিক নয়।');

  const token = await signAdminStepUpToken(admin.id);
  if (!token) return fail(500, 'SERVER_ERROR', 'Admin signing is not configured.');
  recordAuthAuditFireAndForget({
    action: AuthAuditAction.ADMIN_STEP_UP_OK,
    channel: AUTH_CHANNELS.adminPanel,
    userId: admin.id,
    ...ctx,
    metadata: { ttlSeconds: ADMIN_STEP_UP_TTL_SECONDS },
  });
  return { ok: true, token, expiresIn: ADMIN_STEP_UP_TTL_SECONDS };
}

/**
 * Step 2: the guard every sensitive admin handler runs. `null` means the action may proceed.
 *
 * The token must belong to the same admin who is making the request — a confirmation is not transferable between
 * staff members.
 *
 * 428 rather than 401 is deliberate: the admin client treats any 401 as "your session ended" and redirects to the
 * sign-in page, which would throw away what the operator was doing. 428 means "your session is fine, confirm
 * again", which is exactly what happened.
 */
export async function requireAdminStepUp(request: Request, actorUserId: string): Promise<Response | null> {
  const token = request.headers.get(ADMIN_STEP_UP_HEADER);
  const verified = await verifyAdminStepUpToken(token);
  if (!verified) {
    return jsonError('STEP_UP_REQUIRED', 'এই কাজটির জন্য আবার পাসওয়ার্ড দিন।', 428);
  }
  if (verified.sub !== actorUserId) {
    return jsonError('STEP_UP_REQUIRED', 'এই কাজটির জন্য আবার পাসওয়ার্ড দিন।', 428);
  }
  return null;
}
