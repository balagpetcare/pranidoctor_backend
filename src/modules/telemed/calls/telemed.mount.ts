/**
 * Wiring for the telemedicine call API inside the main server.
 * Auth: the existing partner guard accepts CUSTOMER and DOCTOR bearer tokens.
 * Dev header auth is used only outside production.
 */
import { randomUUID } from 'node:crypto';

import express, { type Request, type Router } from 'express';

import { getPrisma } from '../../../shared/database/prisma.js';
import { logError } from '../../../shared/logger/logger.js';
import { requirePartnerUser } from '../../partner-auth/partner-guard.js';
import { readCallConfig } from '../../partner-auth/partner-call.service.js';
import { CallService } from './call-service.js';
import { PrismaCallStore } from './prisma-call-store.js';
import { createCallRouter, devAuthUserId, InMemoryConsultationLookup } from './calls.routes.js';
import {
  CompositeConsultationLookup,
  FirstMatchLookup,
  ServiceRequestConsultationLookup,
  TelemedConsultationLookup,
} from './consultation-lookup.js';
import { EpsGatewayAdapter, FakeGatewayAdapter, type PaymentGatewayAdapter } from '../payments/gateway.js';
import { EpsGateway, readEpsConfig } from '../payments/eps-gateway.js';
import { PrismaAnimalDirectory, PrismaDoctorDirectory, WalletRefundPort, readResponseWindowSeconds } from '../consultation/instant-adapters.js';
import { PrismaInstantStore } from '../consultation/prisma-instant-store.js';
import { InstantConsultationService } from '../consultation/instant-service.js';
import { createInstantRouter } from '../consultation/instant.routes.js';
import { ChatService } from '../chat/chat-service.js';
import { getDeviceService } from '../../auth/device.service.js';
import { sendChatPushToUser, sendDataPushToUser } from '../../push/fcm.service.js';
import { PrismaChatStore } from '../chat/prisma-chat-store.js';
import { createChatRouter, type ChatDirectory } from '../chat/chat.routes.js';
import { ServiceCareService } from '../service-care/service-care.js';
import { createServiceCareRouter } from '../service-care/service-care.routes.js';

function isFormAnswer(text: string | null | undefined): boolean {
  try {
    return (JSON.parse(text ?? '{}') as { kind?: string }).kind === 'ANSWER';
  } catch {
    return false;
  }
}

function headersOf(req: Request): Headers {
  const h = new Headers();
  for (const [k, v] of Object.entries(req.headers)) {
    if (v === undefined) continue;
    h.set(k, Array.isArray(v) ? v.join(', ') : v);
  }
  return h;
}

async function bearerUserId(req: Request): Promise<string | null> {
  if (!req.headers.authorization) return null;
  const webReq = new globalThis.Request('http://localhost/api/telemed', { headers: headersOf(req) });
  const result = await requirePartnerUser(webReq);
  return result.ok ? result.userId : null;
}

/**
 * Payment gateway for consultations. The fake gateway never touches real money and is refused in production;
 * it is enabled only by TELEMED_GATEWAY=fake. Otherwise the EPS adapter is used, which fails closed until it is implemented.
 */
function chooseGateway(isProd: boolean): PaymentGatewayAdapter {
  const mode = (process.env.TELEMED_GATEWAY ?? '').toLowerCase();
  if (!isProd && mode === 'fake') return new FakeGatewayAdapter('CAPTURED');
  const eps = readEpsConfig(process.env);
  if (eps) {
    return new EpsGateway(eps, {
      customerLookup: async (userId) => {
        const u = await getPrisma().user.findUnique({ where: { id: userId }, select: { email: true, phone: true } });
        return u ? { email: u.email, ...(u.phone ? { phone: u.phone } : {}) } : null;
      },
    });
  }
  return new EpsGatewayAdapter();
}

/** Display names (doctor display name, customer display name) and consultation states for the chat inbox. */
class PrismaChatDirectory implements ChatDirectory {
  async names(userIds: string[]): Promise<Record<string, string>> {
    if (userIds.length === 0) return {};
    const prisma = getPrisma();
    const [doctors, customers] = await Promise.all([
      prisma.doctorProfile.findMany({ where: { userId: { in: userIds } }, select: { userId: true, displayName: true } }),
      prisma.customerProfile.findMany({ where: { userId: { in: userIds } }, select: { userId: true, displayName: true } }),
    ]);
    const out: Record<string, string> = {};
    for (const c of customers) if (c.displayName) out[c.userId] = c.displayName;
    for (const d of doctors) if (d.displayName) out[d.userId] = d.displayName;
    return out;
  }

  async avatars(userIds: string[]): Promise<Record<string, string>> {
    if (userIds.length === 0) return {};
    const prisma = getPrisma();
    const [doctors, customers] = await Promise.all([
      prisma.doctorProfile.findMany({ where: { userId: { in: userIds } }, select: { userId: true, profilePhotoUrl: true } }),
      prisma.customerProfile.findMany({ where: { userId: { in: userIds } }, select: { userId: true, profilePhotoThumbUrl: true, profilePhotoUrl: true } }),
    ]);
    const out: Record<string, string> = {};
    for (const c of customers) {
      const u = c.profilePhotoThumbUrl ?? c.profilePhotoUrl;
      if (u) out[c.userId] = u;
    }
    for (const d of doctors) if (d.profilePhotoUrl) out[d.userId] = d.profilePhotoUrl;
    return out;
  }

  async statuses(consultationIds: string[]): Promise<Record<string, string>> {
    if (consultationIds.length === 0) return {};
    const rows = await getPrisma().telemedConsultation.findMany({ where: { id: { in: consultationIds } }, select: { id: true, status: true } });
    return Object.fromEntries(rows.map((r) => [r.id, r.status]));
  }

  /** Most recent activity (any authenticated request touches a session's lastSeenAt) per user, for presence. */
  async lastSeenAt(userIds: string[]): Promise<Record<string, string>> {
    if (userIds.length === 0) return {};
    const rows = await getPrisma().userSession.groupBy({
      by: ['userId'],
      where: { userId: { in: userIds } },
      _max: { lastSeenAt: true },
    });
    const out: Record<string, string> = {};
    for (const r of rows) if (r._max.lastSeenAt) out[r.userId] = r._max.lastSeenAt.toISOString();
    return out;
  }
}

/** A far-future date used for an "until I turn it back on" (indefinite) mute, so mutedUntil can
 *  stay a plain, non-nullable DateTime column and every check is just "mutedUntil > now". */
const INDEFINITE_MUTE = new Date('2099-01-01T00:00:00.000Z');

/** How long a chat attachment (image/video/file) is kept on the server before it is eligible for
 *  cleanup. Configurable via env; defaults to 30 days, the owner's stated default. This constant is
 *  the single source of truth so a future cleanup job (and any admin-configurable setting for it)
 *  reads from here — no automatic deletion runs yet, since removing stored files is destructive and
 *  should be turned on deliberately, with its own review, not silently alongside an unrelated change. */
export const ATTACHMENT_RETENTION_DAYS = Number(process.env.TELEMED_ATTACHMENT_RETENTION_DAYS ?? 30);

/** True if `blockerId` has blocked `otherId` — hides their conversation and stops their
 *  messages/calls from notifying the blocker (the message itself still sends; see chat push gate below). */
async function isBlockedBy(blockerId: string, otherId: string): Promise<boolean> {
  const row = await getPrisma().chatBlock.findUnique({
    where: { blockerUserId_blockedUserId: { blockerUserId: blockerId, blockedUserId: otherId } },
  });
  return row != null && (row.blockedUntil === null || row.blockedUntil.getTime() > Date.now());
}

/** True if `muterId` currently has `otherId` muted (push notifications only). */
async function isMutedBy(muterId: string, otherId: string): Promise<boolean> {
  const row = await getPrisma().chatMute.findUnique({
    where: { muterUserId_mutedUserId: { muterUserId: muterId, mutedUserId: otherId } },
  });
  return row != null && row.mutedUntil.getTime() > Date.now();
}

/** Should a chat-message push notification to `to` (sent by `from`) be skipped? */
async function shouldSuppressChatPush(to: string, from: string): Promise<boolean> {
  const [blocked, muted] = await Promise.all([isBlockedBy(to, from), isMutedBy(to, from)]);
  return blocked || muted;
}

/** Mute/block/unmute/unblock + status routes for chat peers, mounted on the shared telemed router. */
function mountChatPeerControls(router: Router, authUserId: (req: Request) => Promise<string | null>): void {
  const requireUser = async (req: Request): Promise<string | null> => authUserId(req);

  router.post('/chat/peers/:peerId/mute', express.json(), async (req, res) => {
    try {
      const userId = await requireUser(req);
      if (!userId) {
        res.status(401).json({ error: 'UNAUTHORIZED' });
        return;
      }
      const peerId = req.params.peerId;
      const minutes = Number((req.body as Record<string, unknown> | undefined)?.durationMinutes);
      const mutedUntil = Number.isFinite(minutes) && minutes > 0
        ? new Date(Date.now() + Math.min(minutes, 60 * 24 * 365) * 60_000)
        : INDEFINITE_MUTE;
      await getPrisma().chatMute.upsert({
        where: { muterUserId_mutedUserId: { muterUserId: userId, mutedUserId: peerId } },
        create: { muterUserId: userId, mutedUserId: peerId, mutedUntil },
        update: { mutedUntil },
      });
      res.json({ mutedUntil: mutedUntil.toISOString() });
    } catch (err) {
      logError('Mute failed', err);
      res.status(500).json({ error: 'INTERNAL', message: 'মিউট করা যায়নি' });
    }
  });

  router.delete('/chat/peers/:peerId/mute', async (req, res) => {
    try {
      const userId = await requireUser(req);
      if (!userId) {
        res.status(401).json({ error: 'UNAUTHORIZED' });
        return;
      }
      await getPrisma().chatMute.deleteMany({ where: { muterUserId: userId, mutedUserId: req.params.peerId } });
      res.status(204).end();
    } catch (err) {
      logError('Unmute failed', err);
      res.status(500).json({ error: 'INTERNAL', message: 'আনমিউট করা যায়নি' });
    }
  });

  router.post('/chat/peers/:peerId/block', express.json(), async (req, res) => {
    try {
      const userId = await requireUser(req);
      if (!userId) {
        res.status(401).json({ error: 'UNAUTHORIZED' });
        return;
      }
      const peerId = req.params.peerId;
      // Optional durationHours = timed block that lapses by itself; absent = permanent.
      const hours = Number((req.body as Record<string, unknown> | undefined)?.durationHours);
      const blockedUntil = Number.isFinite(hours) && hours > 0 ? new Date(Date.now() + Math.min(hours, 24 * 365) * 3_600_000) : null;
      await getPrisma().chatBlock.upsert({
        where: { blockerUserId_blockedUserId: { blockerUserId: userId, blockedUserId: peerId } },
        create: { blockerUserId: userId, blockedUserId: peerId, blockedUntil },
        update: { blockedUntil },
      });
      res.status(204).end();
    } catch (err) {
      logError('Block failed', err);
      res.status(500).json({ error: 'INTERNAL', message: 'ব্লক করা যায়নি' });
    }
  });

  router.delete('/chat/peers/:peerId/block', async (req, res) => {
    try {
      const userId = await requireUser(req);
      if (!userId) {
        res.status(401).json({ error: 'UNAUTHORIZED' });
        return;
      }
      await getPrisma().chatBlock.deleteMany({ where: { blockerUserId: userId, blockedUserId: req.params.peerId } });
      res.status(204).end();
    } catch (err) {
      logError('Unblock failed', err);
      res.status(500).json({ error: 'INTERNAL', message: 'আনব্লক করা যায়নি' });
    }
  });

  // Bulk status for the inbox: { "<peerId>": { mutedUntil: iso|null, blocked: bool }, ... }
  router.get('/chat/peer-flags', async (req, res) => {
    try {
      const userId = await requireUser(req);
      if (!userId) {
        res.status(401).json({ error: 'UNAUTHORIZED' });
        return;
      }
      const raw = req.query.peerIds;
      const peerIds = (Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(',') : [])
        .map((v) => String(v).trim())
        .filter(Boolean)
        .slice(0, 200);
      if (peerIds.length === 0) {
        res.json({});
        return;
      }
      const prisma = getPrisma();
      const [mutes, blocks] = await Promise.all([
        prisma.chatMute.findMany({ where: { muterUserId: userId, mutedUserId: { in: peerIds } } }),
        prisma.chatBlock.findMany({ where: { blockerUserId: userId, blockedUserId: { in: peerIds } } }),
      ]);
      const nowMs = Date.now();
      // A timed block that has run out no longer counts.
      const activeBlocks = new Map(blocks.filter((b) => b.blockedUntil === null || b.blockedUntil.getTime() > nowMs).map((b) => [b.blockedUserId, b.blockedUntil]));
      const out: Record<string, { mutedUntil: string | null; blocked: boolean; blockedUntil: string | null }> = {};
      for (const id of peerIds) out[id] = { mutedUntil: null, blocked: activeBlocks.has(id), blockedUntil: activeBlocks.get(id)?.toISOString() ?? null };
      for (const m of mutes) {
        const cur = out[m.mutedUserId];
        if (cur && m.mutedUntil.getTime() > Date.now()) cur.mutedUntil = m.mutedUntil.toISOString();
      }
      res.json(out);
    } catch (err) {
      logError('Peer-flags lookup failed', err);
      res.status(500).json({ error: 'INTERNAL', message: 'তথ্য আনা যায়নি' });
    }
  });
}

/** Returns null when LiveKit is not configured, so the rest of the server still starts. */
export function createTelemedRouter(): Router | null {
  const cfg = readCallConfig();
  if (!cfg) return null;
  const isProd = process.env.NODE_ENV === 'production';
  const consultations = new CompositeConsultationLookup(
    new InMemoryConsultationLookup(),
    new FirstMatchLookup([new TelemedConsultationLookup(), new ServiceRequestConsultationLookup()]),
  );
  const directory = new PrismaChatDirectory();
  // A new chat message also reaches the other person's phone when the app is closed or the phone is locked.
  const chat = new ChatService(
    new PrismaChatStore(),
    consultations,
    process.env.TELEMED_UPLOAD_DIR ?? 'uploads/telemed-chat',
    undefined,
    undefined,
    async (m, c) => {
      const to = m.senderUserId === c.patientUserId ? c.doctorUserId : c.patientUserId;
      // Muted or blocked: the message still sends and stays in the conversation, it just doesn't alert.
      if (await shouldSuppressChatPush(to, m.senderUserId)) return;
      const names = await directory.names([m.senderUserId]);
      const body = m.type === 'TEXT' ? (m.text ?? '') : m.type === 'RX' ? 'প্রেসক্রিপশন পাঠিয়েছেন' : m.type === 'FORM' ? (isFormAnswer(m.text) ? 'প্রশ্নপত্রের উত্তর দিয়েছেন' : 'প্রশ্নপত্র পাঠিয়েছেন') : m.type === 'IMAGE' ? 'ছবি পাঠিয়েছেন' : m.type === 'VIDEO' ? 'ভিডিও পাঠিয়েছেন' : 'ফাইল পাঠিয়েছেন';
      await sendChatPushToUser(
        to,
        { title: names[m.senderUserId] ?? 'প্রাণী ডাক্তার', body: body.slice(0, 140), data: { type: 'chat_message', conversationId: c.id, consultationId: c.consultationId } },
        `chat_${c.id}`,
      );
    },
    async (conversationId) => {
      const row = await getPrisma().telemedConversation.findUnique({ where: { id: conversationId }, select: { closesAt: true } });
      return row?.closesAt != null && row.closesAt.getTime() <= Date.now();
    },
  );
  // When a call finishes (ended, missed, rejected, cancelled, failed) a record goes into the consultation chat.
  const service = new CallService(
    new PrismaCallStore(),
    cfg,
    () => randomUUID().replace(/-/g, '').slice(0, 20),
    () => new Date(),
    async (call) => {
      // Stops the ringing on the other phone when the caller gave up (or the call otherwise ended).
      const callee = call.initiatedByUserId === call.patientUserId ? call.doctorUserId : call.patientUserId;
      await sendDataPushToUser(callee, { type: 'call_ended', callId: call.id, consultationId: call.consultationId, status: call.status }, 30);
      await chat.postCallLog({
        consultationId: call.consultationId,
        callId: call.id,
        initiatedByUserId: call.initiatedByUserId,
        mode: call.mode,
        status: call.status,
        startedAt: call.ringStartedAt,
        durationSeconds: call.durationSeconds,
      });
    },
    async (call) => {
      const callee = call.initiatedByUserId === call.patientUserId ? call.doctorUserId : call.patientUserId;
      const names = await directory.names([call.initiatedByUserId]);
      const avatars = await directory.avatars([call.initiatedByUserId]);
      const callerIsDoctor = call.initiatedByUserId === call.doctorUserId;
      // "<নাম> (ডাক্তার)" for a doctor caller, the plain name for a patient-side caller;
      // the role word alone when no name is known yet (mirrors CallPeer.title in the apps).
      const callerDoctorName = (names[call.initiatedByUserId] ?? '').trim();
      const callerName = callerIsDoctor
        ? (callerDoctorName ? `${callerDoctorName} (ডাক্তার)` : 'ডাক্তার')
        : (names[call.initiatedByUserId] ?? 'রোগীর পক্ষ');
      await sendDataPushToUser(callee, {
        type: 'incoming_call',
        callId: call.id,
        consultationId: call.consultationId,
        mode: call.mode,
        callerName,
        callerAvatar: avatars[call.initiatedByUserId] ?? '',
        ringSeconds: String(Number(process.env.TELEMED_RING_TIMEOUT_SECONDS ?? 30)),
      });
    },
  );
  const ringTimeout = Number(process.env.TELEMED_RING_TIMEOUT_SECONDS ?? 30);
  // A call nobody has looked at for this long (both apps gone) is closed so it cannot block new calls.
  const staleCallSeconds = Number(process.env.TELEMED_CALL_STALE_SECONDS ?? 40);
  const sweep = setInterval(() => {
    service.sweepRinging(ringTimeout).catch(() => undefined);
    service.sweepStale(staleCallSeconds).catch(() => undefined);
  }, 5000);
  sweep.unref();
  const authUserId = async (req: Request) => (await bearerUserId(req)) ?? devAuthUserId(req);
  const callRouter = createCallRouter({
    callService: service,
    consultations,
    authUserId,
    livekit: cfg,
    tokenTtlSeconds: 600,
    displayName: (userId) => `user_${userId.slice(-6)}`,
    peers: async (userIds) => {
      const [names, avatars] = await Promise.all([directory.names(userIds), directory.avatars(userIds)]);
      return Object.fromEntries(userIds.map((id) => [id, { name: names[id] ?? null, avatarUrl: avatars[id] ?? null }]));
    },
    devRoutes: !isProd,
  });

  const instant = new InstantConsultationService({
    store: new PrismaInstantStore(),
    gateway: chooseGateway(isProd),
    wallet: new WalletRefundPort(),
    doctors: new PrismaDoctorDirectory(),
    animals: new PrismaAnimalDirectory(),
    responseWindowSeconds: readResponseWindowSeconds,
    now: () => new Date(),
    newMerchantTransactionId: () => `PD${Date.now().toString(36)}${randomUUID().replace(/-/g, '').slice(0, 10)}`.toUpperCase(),
  });
  const expirySweep = setInterval(() => {
    instant.sweepExpired().catch(() => undefined);
  }, 10_000);
  expirySweep.unref();

  const router = express.Router();
  // The phone registers its push address here (both apps, any role) so calls and messages can reach a locked phone.
  router.post('/push/register', express.json(), async (req, res) => {
    try {
      const userId = await authUserId(req);
      if (!userId) {
        res.status(401).json({ error: 'UNAUTHORIZED' });
        return;
      }
      const b = (req.body ?? {}) as Record<string, unknown>;
      const deviceKey = typeof b.deviceKey === 'string' ? b.deviceKey.trim().slice(0, 128) : '';
      const pushToken = typeof b.pushToken === 'string' ? b.pushToken.trim().slice(0, 4096) : '';
      if (!deviceKey || !pushToken) {
        res.status(400).json({ error: 'INVALID_BODY', message: 'deviceKey and pushToken are required' });
        return;
      }
      const platform = typeof b.platform === 'string' ? b.platform.toLowerCase().slice(0, 16) : undefined;
      const appVersion = typeof b.appVersion === 'string' ? b.appVersion.slice(0, 32) : undefined;
      await getDeviceService().registerOrUpdate({ userId, deviceKey, pushToken, platform, appVersion });
      res.status(204).end();
    } catch {
      res.status(500).json({ error: 'INTERNAL', message: 'Could not register the device' });
    }
  });
  router.use(callRouter);
  router.use(
    createInstantRouter({
      service: instant,
      authUserId,
      debugAwaitingCount: () => getPrisma().telemedConsultation.count({ where: { status: 'AWAITING_DOCTOR', respondBy: { gt: new Date() } } }),
      resolveDoctorUserId: async (profileId) =>
        (await getPrisma().doctorProfile.findUnique({ where: { id: profileId }, select: { userId: true } }))?.userId ?? null,
    }),
  );
  router.use(createChatRouter({ chat, authUserId, directory }));
  router.use(createServiceCareRouter({ care: new ServiceCareService(consultations, chat), authUserId }));
  mountChatPeerControls(router, authUserId);
  return router;
}
