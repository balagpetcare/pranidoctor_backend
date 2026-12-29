import { jsonError } from '../../legacy/web/lib/api-response.js';
import type { OrganizationModule } from '../../generated/prisma/index.js';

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

/**
 * Portal guard for the semen company surface: permission first, then the super admin's module switch.
 * A module with no row is enabled — only an explicit `enabled: false` row disables it.
 */
export async function requireSemenActor(
  request: Request,
  permission: PortalPermission,
  module?: OrganizationModule,
): Promise<PortalGuardResult> {
  const g = await requirePortalActor(request, permission);
  if (!g.ok) return g;
  if (module && g.actor.organization.disabledModules.includes(module)) {
    await recordPortalAccess({
      userId: g.actor.userId,
      organizationId: g.actor.organization.id,
      kind: 'DENIED',
      dataset: `module:${module}`,
      request,
    });
    return { ok: false, response: jsonError('MODULE_DISABLED', 'এই মডিউলটি আপনার প্রতিষ্ঠানের জন্য বন্ধ আছে।', 403) };
  }
  return g;
}

/**
 * Action-level step-up. A handful of actions are too destructive to wave through on a permission alone
 * (stock correction, stock write-off, force-ending a technician link) but must not turn every ordinary
 * use of `semen.stock.manage` into an OTP prompt, so they ask for a fresh code themselves.
 */
export function requireFreshStepUp(session: PortalJwtPayload): Response | null {
  if (isStepUpFresh(session.stepUpAt)) return null;
  return jsonError('STEP_UP_REQUIRED', 'নিরাপত্তার জন্য ইমেইল কোড দিয়ে যাচাই করুন।', 401);
}
