import { SignJWT } from 'jose';

export type CallConfig = { url: string; apiKey: string; apiSecret: string };

export function readCallConfig(env: NodeJS.ProcessEnv = process.env): CallConfig | null {
  const url = env.LIVEKIT_URL?.trim();
  const apiKey = env.LIVEKIT_API_KEY?.trim();
  const apiSecret = env.LIVEKIT_API_SECRET?.trim();
  return url && apiKey && apiSecret ? { url, apiKey, apiSecret } : null;
}

export const roomNameFor = (serviceRequestId: string) => `sr_${serviceRequestId}`;

/** LiveKit access token (HS256 JWT with a video grant) — no SDK needed. */
export async function createCallToken(
  cfg: CallConfig,
  p: { room: string; identity: string; name: string; ttlSeconds?: number },
): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({
    name: p.name,
    video: { room: p.room, roomJoin: true, canPublish: true, canSubscribe: true, canPublishData: true },
  })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setIssuer(cfg.apiKey)
    .setSubject(p.identity)
    .setNotBefore(now - 5)
    .setExpirationTime(now + (p.ttlSeconds ?? 3600))
    .sign(new TextEncoder().encode(cfg.apiSecret));
}
