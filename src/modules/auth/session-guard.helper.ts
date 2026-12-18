import type { AuthChannel } from './identity-core.js';
import {
  isPanelSessionGuardEnabled,
} from './session-guard.config.js';
import { getSessionService } from './session.service.js';
import { getPrisma } from '../../shared/database/prisma.js';
import { AUTH_CHANNELS } from './identity-core.js';

export type JwtSessionGuardResult = 'ok' | 'revoked' | 'legacy';

export type JwtSessionPayload = {
  sub: string;
  sid?: string;
  iat?: number;
};

export async function assertJwtSessionActive(
  payload: JwtSessionPayload,
  _channel: AuthChannel | string,
  options?: { panel?: boolean },
): Promise<JwtSessionGuardResult> {
  if (!payload.sid) {
    if (_channel === AUTH_CHANNELS.mobile) {
      // Legacy mobile tokens have no revocable session. Reject tokens issued
      // before the user record last changed, including credential changes.
      if (typeof payload.iat !== 'number') return 'revoked';
      const user = await getPrisma().user.findUnique({
        where: { id: payload.sub }, select: { updatedAt: true },
      });
      if (!user || Math.floor(user.updatedAt.getTime() / 1000) >= payload.iat) return 'revoked';
    }
    return 'legacy';
  }

  // Mobile credential changes require revocation to be enforced on every request.
  const guardOn = options?.panel ? isPanelSessionGuardEnabled() : true;
  if (!guardOn) return 'legacy';

  const row = await getSessionService().assertActive(payload.sid);
  if (!row) return 'revoked';
  if (row.userId !== payload.sub) return 'revoked';

  return 'ok';
}

export async function touchJwtSession(payload: JwtSessionPayload): Promise<void> {
  if (!payload.sid) return;
  await getSessionService().touch(payload.sid).catch(() => {});
}
