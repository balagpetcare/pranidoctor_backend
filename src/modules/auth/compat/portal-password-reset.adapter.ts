/**
 * Public HTTP surface for portal password recovery — the only portal endpoints that run without a session.
 *
 *   POST /api/portal/auth/request-password-reset   { email }
 *   POST /api/portal/auth/reset-password           { token, password }
 *
 * The first one answers the same 200 and the same sentence for an unknown address, an admin address, one that is in
 * the cooldown window and a real one, so it cannot be used to find out who has an account. The only statuses that
 * carry information are about the *caller*: 422 for a malformed body and 429 when one address has burned its hourly
 * budget.
 */
import { jsonError, jsonOk } from '../../../legacy/web/lib/api-response.js';
import {
  RESET_NEUTRAL_MESSAGE,
  confirmPortalPasswordReset,
  requestPortalPasswordReset,
} from '../../portal/portal-password-reset.service.js';

async function body(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

export async function handlePortalRequestPasswordReset(request: Request): Promise<Response> {
  const r = await requestPortalPasswordReset(await body(request), request);
  return r.ok
    ? jsonOk({ message: RESET_NEUTRAL_MESSAGE })
    : jsonError(r.code, r.message, r.status);
}

export async function handlePortalResetPassword(request: Request): Promise<Response> {
  const r = await confirmPortalPasswordReset(await body(request), request);
  return r.ok
    ? jsonOk({ message: 'Your password has been changed. Every other session has been signed out.' })
    : jsonError(r.code, r.message, r.status);
}
