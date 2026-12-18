import { importPKCS8, SignJWT } from 'jose';

import { getPrisma } from '../../shared/database/prisma.js';

export type FcmConfig = { projectId: string; clientEmail: string; privateKey: string };

/** Reads FCM service-account settings; null when push is not configured (sending becomes a no-op). */
export function readFcmConfig(env: NodeJS.ProcessEnv = process.env): FcmConfig | null {
  const projectId = env.FCM_PROJECT_ID?.trim();
  const clientEmail = env.FCM_CLIENT_EMAIL?.trim();
  const privateKey = env.FCM_PRIVATE_KEY?.replace(/\\n/g, '\n').trim();
  return projectId && clientEmail && privateKey ? { projectId, clientEmail, privateKey } : null;
}

export type PushPayload = { title: string; body: string; data?: Record<string, string> };

export function buildFcmMessage(token: string, p: PushPayload) {
  return {
    message: {
      token,
      notification: { title: p.title, body: p.body },
      ...(p.data ? { data: p.data } : {}),
      android: { priority: 'HIGH' as const },
    },
  };
}

/**
 * A call alert: data only (no `notification` block), so the app's background handler always runs and can show a
 * full-screen, ringing call screen even when the phone is locked. High priority + short TTL: a call that
 * nobody could receive within the ring time is dropped instead of ringing late.
 */
export function buildFcmDataMessage(token: string, data: Record<string, string>, ttlSeconds = 45) {
  return {
    message: {
      token,
      data,
      android: { priority: 'HIGH' as const, ttl: `${ttlSeconds}s` },
    },
  };
}

/** A chat alert the system itself shows when the app is closed (title + body), tagged so a newer one replaces it. */
export function buildFcmChatMessage(token: string, p: PushPayload, tag: string) {
  return {
    message: {
      token,
      notification: { title: p.title, body: p.body },
      ...(p.data ? { data: p.data } : {}),
      android: { priority: 'HIGH' as const, notification: { channel_id: 'pranidoctor_chat', tag, sound: 'default' } },
    },
  };
}

let cached: { token: string; exp: number } | null = null;

/** FCM may return 400 for an invalid payload. Only an explicit FCM error
 * identifying an unregistered token makes it safe to clear the token. */
export function isUnregisteredFcmToken(body: unknown): boolean {
  if (!body || typeof body !== 'object') return false;
  const details = (body as { error?: { details?: unknown } }).error?.details;
  return Array.isArray(details) && details.some((detail: unknown) =>
    !!detail && typeof detail === 'object' &&
    (detail as { '@type'?: string })['@type'] === 'type.googleapis.com/google.firebase.fcm.v1.FcmError' &&
    (detail as { errorCode?: string }).errorCode === 'UNREGISTERED');
}

async function accessToken(cfg: FcmConfig): Promise<string | null> {
  const now = Math.floor(Date.now() / 1000);
  if (cached && cached.exp - 60 > now) return cached.token;
  const key = await importPKCS8(cfg.privateKey, 'RS256');
  const assertion = await new SignJWT({ scope: 'https://www.googleapis.com/auth/firebase.messaging' })
    .setProtectedHeader({ alg: 'RS256', typ: 'JWT' })
    .setIssuer(cfg.clientEmail)
    .setSubject(cfg.clientEmail)
    .setAudience('https://oauth2.googleapis.com/token')
    .setIssuedAt(now)
    .setExpirationTime(now + 3600)
    .sign(key);
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
  });
  if (!res.ok) return null;
  const j = (await res.json()) as { access_token?: string; expires_in?: number };
  if (!j.access_token) return null;
  cached = { token: j.access_token, exp: now + (j.expires_in ?? 3000) };
  return j.access_token;
}

/** Best-effort push to all active devices of a user. Never throws. */
export async function sendPushToUser(userId: string, payload: PushPayload): Promise<number> {
  return sendMessageToUser(userId, (token) => buildFcmMessage(token, payload));
}

/** Generic lock-screen text avoids exposing review or clinical details.
 * Transient failures are raised for the queue's bounded retry policy. */
export async function sendInboxPush(userId: string, id: string, type: string): Promise<void> {
  const cfg = readFcmConfig();
  if (!cfg) return;
  const db = getPrisma();
  const devices = await db.userDevice.findMany({
    where: { userId, revokedAt: null, pushToken: { not: null } },
    select: { id: true, pushToken: true }, take: 5,
  });
  if (!devices.length) return;
  const token = await accessToken(cfg);
  if (!token) throw new Error('FCM authorization unavailable');
  let transient = false;
  for (const device of devices) {
    if (!device.pushToken) continue;
    try {
      const response = await fetch(`https://fcm.googleapis.com/v1/projects/${cfg.projectId}/messages:send`, {
        method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: {
            token: device.pushToken,
            notification: { title: 'প্রাণী ডাক্তার', body: 'নতুন নোটিফিকেশন এসেছে। বিস্তারিত দেখতে অ্যাপ খুলুন।' },
            data: { type: 'inbox_notification', notificationId: id, category: type },
            android: { priority: 'HIGH', notification: { channel_id: 'pranidoctor_updates', tag: id } },
          },
        }),
        signal: AbortSignal.timeout(10000),
      });
      if (response.ok) continue;
      const body: unknown = await response.json().catch(() => null);
      if (isUnregisteredFcmToken(body)) {
        await db.userDevice.updateMany({ where: { id: device.id, pushToken: device.pushToken }, data: { pushToken: null } });
      } else if (response.status === 429 || response.status >= 500 || response.status === 401) {
        transient = true;
      }
    } catch { transient = true; }
  }
  if (transient) throw new Error('FCM delivery temporarily unavailable');
}

/** Data-only high-priority push (incoming call, call cancelled). Never throws. */
export async function sendDataPushToUser(userId: string, data: Record<string, string>, ttlSeconds = 45): Promise<number> {
  return sendMessageToUser(userId, (token) => buildFcmDataMessage(token, data, ttlSeconds));
}

/** Chat message alert. Never throws. */
export async function sendChatPushToUser(userId: string, payload: PushPayload, tag: string): Promise<number> {
  return sendMessageToUser(userId, (token) => buildFcmChatMessage(token, payload, tag));
}

async function sendMessageToUser(userId: string, build: (token: string) => object): Promise<number> {
  try {
    const cfg = readFcmConfig();
    if (!cfg) return 0;
    const prisma = getPrisma();
    const devices = await prisma.userDevice.findMany({
      where: { userId, revokedAt: null, pushToken: { not: null } },
      select: { id: true, pushToken: true },
      take: 5,
    });
    if (devices.length === 0) return 0;
    const at = await accessToken(cfg);
    if (!at) return 0;
    let sent = 0;
    for (const d of devices) {
      if (!d.pushToken) continue;
      const res = await fetch(`https://fcm.googleapis.com/v1/projects/${cfg.projectId}/messages:send`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${at}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(build(d.pushToken)),
      });
      if (res.ok) sent += 1;
      else if (res.status === 404 || res.status === 400) {
        const body: unknown = await res.json().catch(() => null);
        if (isUnregisteredFcmToken(body)) {
          // Do not clear a token that was refreshed while the send was in flight.
          await prisma.userDevice.updateMany({
            where: { id: d.id, pushToken: d.pushToken },
            data: { pushToken: null },
          }).catch(() => undefined);
        }
      }
    }
    return sent;
  } catch {
    return 0;
  }
}
