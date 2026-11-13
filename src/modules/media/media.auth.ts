import type { NextFunction, Request, Response } from 'express';

import { UserStatus } from '../../generated/prisma/index.js';
import { prisma } from '../../legacy/web/lib/prisma.js';
import { authMobile } from '../../shared/security/index.js';
import type { AuthUser } from '../../shared/security/types.js';
import { AUTH_CHANNELS } from '../auth/identity-core.js';
import { assertJwtSessionActive, touchJwtSession } from '../auth/session-guard.helper.js';
import { verifyMobileJwt } from '../auth/tokens/mobile-jwt.js';

function bearer(req: Request): string | null {
  const m = /^Bearer\s+(.+)$/i.exec(req.headers.authorization?.trim() ?? '');
  return m?.[1]?.trim() || null;
}

/**
 * Authentication for /api/media.
 *
 * The Flutter apps hold the *mobile* JWT issued by the mobile login (the same one every other
 * /api/mobile route accepts), which has no entry in the Redis session store that `authMobile`
 * requires - so the media API rejected real app tokens with AUTH_SESSION_NOT_FOUND. Accept the
 * mobile JWT (with the same revocation + active-user checks as `requirePartnerUser`) and fall
 * back to the foundation `authMobile` for tokens issued by that stack.
 */
export async function authMediaActor(req: Request, res: Response, next: NextFunction): Promise<void> {
  const token = bearer(req);
  if (!token) return authMobile(req, res, next);

  try {
    const payload = await verifyMobileJwt(token);
    if (!payload) return authMobile(req, res, next);

    if ((await assertJwtSessionActive(payload, AUTH_CHANNELS.mobile)) === 'revoked') {
      res.status(401).json({ success: false, error: { code: 'AUTH_SESSION_REVOKED', message: 'Session has been revoked' } });
      return;
    }
    const user = await prisma.user.findUnique({
      where: { id: payload.sub },
      select: { id: true, role: true, status: true },
    });
    if (!user || user.status !== UserStatus.ACTIVE) {
      res.status(403).json({ success: false, error: { code: 'MEDIA_FORBIDDEN', message: 'Account is not active' } });
      return;
    }
    req.user = { id: user.id, role: user.role as unknown as AuthUser['role'], sessionId: payload.sid ?? 'mobile-jwt' };
    await touchJwtSession(payload);
    next();
  } catch (error) {
    next(error);
  }
}
