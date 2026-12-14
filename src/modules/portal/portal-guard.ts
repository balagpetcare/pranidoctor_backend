import { jsonError } from '../../legacy/web/lib/api-response.js';

import { getPortalAuthService, type PortalActor } from './portal-auth.service.js';
import { lookupPortalSession } from './portal-session-lookup.js';
import { needsStepUp, type PortalPermission } from './portal-permissions.js';
import { recordPortalAccess } from './portal-audit.js';
import { isStepUpFresh, readPortalTokenFromCookieHeader, type PortalJwtPayload } from './portal-token.js';

export type PortalGuardResult =
  | { ok: true; actor: PortalActor; session: PortalJwtPayload }
  | { ok: false; response: Response };

export async function readPortalSession(request: Request): Promise<PortalJwtPayload | null> {
  const r = await lookupPortalSession(readPortalTokenFromCookieHeader(request.headers.get('cookie')));
  return r.ok ? r.session : null;
}

/**
 * Resolves the portal actor and checks one permission. `STEP_UP` permissions also need a recent OTP:
 * the response code `STEP_UP_REQUIRED` tells the client to ask for a code.
 */
export async function requirePortalActor(request: Request, permission?: PortalPermission): Promise<PortalGuardResult> {
  const found = await lookupPortalSession(readPortalTokenFromCookieHeader(request.headers.get('cookie')));
  if (!found.ok) {
    const revoked = found.reason === 'revoked' || found.reason === 'expired';
    return { ok: false, response: jsonError(revoked ? 'SESSION_ENDED' : 'UNAUTHORIZED', revoked ? 'আপনার সেশন শেষ হয়েছে। আবার সাইন ইন করুন।' : 'Not signed in', 401) };
  }
  const session = found.session;
  if (session.stage !== 'active') {
    return { ok: false, response: jsonError('UNAUTHORIZED', 'Not signed in', 401) };
  }
  const actor = await getPortalAuthService().resolveActor(session, request.headers.get('x-portal-org'));
  if (!actor) return { ok: false, response: jsonError('FORBIDDEN', 'Portal access required', 403) };

  if (permission) {
    if (!actor.permissions.includes(permission)) {
      await recordPortalAccess({ userId: actor.userId, organizationId: actor.organization.id, kind: 'DENIED', dataset: permission, request });
      return { ok: false, response: jsonError('FORBIDDEN', 'এই কাজের অনুমতি নেই।', 403) };
    }
    if (needsStepUp(permission) && !isStepUpFresh(session.stepUpAt)) {
      return { ok: false, response: jsonError('STEP_UP_REQUIRED', 'নিরাপত্তার জন্য ইমেইল কোড দিয়ে যাচাই করুন।', 401) };
    }
  }
  return { ok: true, actor, session };
}
