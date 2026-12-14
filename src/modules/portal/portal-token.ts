import { SignJWT, jwtVerify } from 'jose';

export const PORTAL_SESSION_COOKIE = 'prani_portal_token';
export const PORTAL_SESSION_MAX_AGE = 60 * 60 * 8;
/** How long an OTP step-up stays valid. */
export const STEP_UP_WINDOW_SECONDS = 10 * 60;

const ALG = 'HS256';
const AUD = 'portal';

export const PORTAL_SECRET_MIN_LENGTH = 32;

/**
 * The portal signing secret. There is NO fallback to another application secret: a portal token must never be
 * verifiable with (or forgeable from) the admin/mobile secrets. Missing or too short → null → portal auth refuses to run.
 */
export function getPortalJwtSecret(): string | null {
  const raw = process.env.PORTAL_JWT_SECRET?.trim() ?? '';
  if (!raw) return null;
  return raw.length < PORTAL_SECRET_MIN_LENGTH ? null : raw;
}

export type PortalJwtPayload = {
  sub: string;
  email: string;
  /** Step 1 (password) passed, OTP pending → only OTP endpoints accept this token. */
  stage: 'otp_pending' | 'active';
  sid?: string;
  /** Unix seconds of the last successful OTP (login or step-up). */
  stepUpAt?: number;
};

function secretKey(): Uint8Array {
  const s = getPortalJwtSecret();
  if (!s) throw new Error('PORTAL_JWT_SECRET is not configured (at least 32 characters)');
  return new TextEncoder().encode(s);
}

export async function signPortalToken(p: PortalJwtPayload, maxAgeSeconds: number = PORTAL_SESSION_MAX_AGE): Promise<string> {
  if (p.stage === 'active' && !p.sid) throw new Error('An active portal token must carry a session id (sid)');
  const claims: Record<string, unknown> = { email: p.email, stage: p.stage };
  if (p.sid) claims.sid = p.sid;
  if (p.stepUpAt) claims.stepUpAt = p.stepUpAt;
  return new SignJWT(claims)
    .setProtectedHeader({ alg: ALG })
    .setSubject(p.sub)
    .setAudience(AUD)
    .setIssuedAt()
    .setExpirationTime(`${maxAgeSeconds}s`)
    .sign(secretKey());
}

export async function verifyPortalToken(token: string): Promise<PortalJwtPayload | null> {
  try {
    const s = getPortalJwtSecret();
    if (!s) return null;
    const { payload } = await jwtVerify(token, new TextEncoder().encode(s), { algorithms: [ALG], audience: AUD });
    if (typeof payload.sub !== 'string' || typeof payload.email !== 'string') return null;
    const stage = payload.stage;
    if (stage !== 'otp_pending' && stage !== 'active') return null;
    const out: PortalJwtPayload = { sub: payload.sub, email: payload.email, stage };
    if (typeof payload.sid === 'string') out.sid = payload.sid;
    if (typeof payload.stepUpAt === 'number') out.stepUpAt = payload.stepUpAt;
    return out;
  } catch {
    return null;
  }
}

export function readPortalTokenFromCookieHeader(header: string | null | undefined): string | null {
  if (!header) return null;
  const prefix = `${PORTAL_SESSION_COOKIE}=`;
  for (const part of header.split(';')) {
    const t = part.trim();
    if (t.startsWith(prefix)) {
      const v = t.slice(prefix.length);
      return v.length > 0 ? v : null;
    }
  }
  return null;
}

export function isStepUpFresh(stepUpAt: number | undefined, nowMs: number = Date.now()): boolean {
  if (!stepUpAt) return false;
  return nowMs / 1000 - stepUpAt <= STEP_UP_WINDOW_SECONDS;
}
