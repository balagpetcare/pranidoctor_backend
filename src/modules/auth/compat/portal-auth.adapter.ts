/**
 * External organisation portal auth (own cookie, own guard):
 *   POST /api/portal/auth/login            { email, password }   → sends OTP, sets short "otp_pending" cookie
 *   POST /api/portal/auth/verify-otp       { code }               → active session cookie
 *   POST /api/portal/auth/resend-otp
 *   POST /api/portal/auth/step-up/request  → emails a fresh OTP
 *   POST /api/portal/auth/step-up/verify   { code }               → refreshes the cookie with a new step-up time
 *   POST /api/portal/auth/logout
 *   GET  /api/portal/auth/me
 *   POST /api/portal/auth/accept-invite    { token, password }
 */
import { jsonError, jsonOk } from '../../../legacy/web/lib/api-response.js';
import { acceptInvite } from '../../portal/organization.service.js';
import { getPortalAuthService, type AuthFail } from '../../portal/portal-auth.service.js';
import { readPortalSession, requirePortalActor } from '../../portal/portal-guard.js';
import { PORTAL_SESSION_COOKIE, PORTAL_SESSION_MAX_AGE, isStepUpFresh } from '../../portal/portal-token.js';

function cookie(token: string, maxAge: number): string {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  return `${PORTAL_SESSION_COOKIE}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}${secure}`;
}

function withCookie(res: Response, value: string): Response {
  res.headers.append('set-cookie', value);
  return res;
}

const failRes = (f: AuthFail): Response => jsonError(f.code, f.message, f.status);

async function body(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

export async function handlePortalLogin(request: Request): Promise<Response> {
  const r = await getPortalAuthService().login(await body(request), request);
  if (!r.ok) return failRes(r);
  return withCookie(jsonOk({ result: 'otp_sent' as const }), cookie(r.token, r.maxAge));
}

export async function handlePortalVerifyOtp(request: Request): Promise<Response> {
  const session = await readPortalSession(request);
  if (!session) return jsonError('UNAUTHORIZED', 'Session expired', 401);
  const r = await getPortalAuthService().verifyLogin(session, await body(request), request);
  if (!r.ok) return failRes(r);
  return withCookie(jsonOk({ result: 'success' as const }), cookie(r.token, PORTAL_SESSION_MAX_AGE));
}

export async function handlePortalResendOtp(request: Request): Promise<Response> {
  const session = await readPortalSession(request);
  if (!session) return jsonError('UNAUTHORIZED', 'Session expired', 401);
  const r = await getPortalAuthService().resendLoginOtp(session, request);
  return r.ok ? jsonOk({ sent: true }) : failRes(r);
}

export async function handlePortalStepUpRequest(request: Request): Promise<Response> {
  const session = await readPortalSession(request);
  if (!session) return jsonError('UNAUTHORIZED', 'Not signed in', 401);
  const r = await getPortalAuthService().requestStepUp(session, request);
  return r.ok ? jsonOk({ sent: true }) : failRes(r);
}

export async function handlePortalStepUpVerify(request: Request): Promise<Response> {
  const session = await readPortalSession(request);
  if (!session) return jsonError('UNAUTHORIZED', 'Not signed in', 401);
  const r = await getPortalAuthService().verifyStepUp(session, await body(request), request);
  if (!r.ok) return failRes(r);
  return withCookie(jsonOk({ result: 'success' as const }), cookie(r.token, PORTAL_SESSION_MAX_AGE));
}

export async function handlePortalLogout(request: Request): Promise<Response> {
  await getPortalAuthService().logout(await readPortalSession(request));
  return withCookie(jsonOk({ signedOut: true }), cookie('', 0));
}

export async function handlePortalMe(request: Request): Promise<Response> {
  const g = await requirePortalActor(request);
  if (!g.ok) return g.response;
  const a = g.actor;
  return jsonOk({
    user: { id: a.userId, email: a.email, displayName: a.displayName },
    organization: { id: a.organization.id, type: a.organization.type, nameBn: a.organization.nameBn, nameEn: a.organization.nameEn, featureFlags: a.organization.featureFlags },
    orgRole: a.orgRole,
    permissions: a.permissions,
    stepUpFresh: isStepUpFresh(g.session.stepUpAt),
  });
}

export async function handlePortalAcceptInvite(request: Request): Promise<Response> {
  const r = await acceptInvite(await body(request));
  return r.ok ? jsonOk(r.value) : jsonError(r.code, r.message, r.status);
}
