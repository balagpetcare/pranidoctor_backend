import { checkPortalSession, type SessionDb, type SessionState } from './portal-session.service.js';
import { verifyPortalToken, type PortalJwtPayload } from './portal-token.js';

export type PortalSessionLookup =
  | { ok: true; session: PortalJwtPayload }
  | { ok: false; reason: 'NO_TOKEN' | 'INVALID_TOKEN' | 'NO_SESSION' | SessionState };

/**
 * Token → session. A valid signature is not enough: an `active` token must carry a session id that is still
 * ACTIVE (not revoked, not expired) for the same user in the server-side session table. `otp_pending` tokens
 * have no session yet and are only accepted by the OTP endpoints.
 */
export async function lookupPortalSession(token: string | null, db?: SessionDb, now?: Date): Promise<PortalSessionLookup> {
  if (!token) return { ok: false, reason: 'NO_TOKEN' };
  const session = await verifyPortalToken(token);
  if (!session) return { ok: false, reason: 'INVALID_TOKEN' };
  if (session.stage === 'otp_pending') return { ok: true, session };
  if (!session.sid) return { ok: false, reason: 'NO_SESSION' };
  const state = await checkPortalSession(session.sid, session.sub, db, now);
  return state === 'ok' ? { ok: true, session } : { ok: false, reason: state };
}
