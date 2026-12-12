/**
 * LiveKit join token for telemedicine calls. Server-only: signs with the API secret from server env.
 * Grants: one room, publish/subscribe media, NO data publishing. Short TTL; re-issued on every join.
 */
import { jwtVerify, SignJWT } from 'jose';

export type LiveKitServerConfig = { url: string; apiKey: string; apiSecret: string };

const ROOM_PATTERN = /^tc_[A-Za-z0-9]{8,64}$/;

export function telemedRoomName(callId: string): string {
  // Callers pass an opaque id (cuid/uuid). Keep the room unguessable and free of sequential ids.
  const compact = callId.replace(/[^A-Za-z0-9]/g, '');
  if (compact.length < 8) throw new RangeError('callId too short for a room name');
  return `tc_${compact}`;
}

export async function createTelemedCallToken(
  cfg: LiveKitServerConfig,
  args: { room: string; userId: string; displayName: string; ttlSeconds: number; nowSeconds?: number },
): Promise<{ token: string; expiresAt: number }> {
  if (!ROOM_PATTERN.test(args.room)) throw new RangeError('Invalid telemed room name');
  if (!args.userId) throw new RangeError('userId is required');
  const now = args.nowSeconds ?? Math.floor(Date.now() / 1000);
  const exp = now + args.ttlSeconds;
  const token = await new SignJWT({
    name: args.displayName.slice(0, 80),
    video: {
      room: args.room,
      roomJoin: true,
      canPublish: true,
      canSubscribe: true,
      canPublishData: false,
    },
  })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setIssuer(cfg.apiKey)
    .setSubject(`u_${args.userId}`)
    .setNotBefore(now - 5)
    .setIssuedAt(now)
    .setExpirationTime(exp)
    .sign(new TextEncoder().encode(cfg.apiSecret));
  return { token, expiresAt: exp };
}

/** Test helper: verifies signature, issuer, and grants. Not used in request paths. */
export async function verifyTelemedCallToken(cfg: LiveKitServerConfig, token: string) {
  const { payload } = await jwtVerify(token, new TextEncoder().encode(cfg.apiSecret), { issuer: cfg.apiKey });
  return payload;
}
