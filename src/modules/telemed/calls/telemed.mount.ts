/**
 * Wiring for the telemedicine call API inside the main server.
 * Auth: the existing partner guard accepts CUSTOMER and DOCTOR bearer tokens.
 * Dev header auth is used only outside production.
 */
import { randomUUID } from 'node:crypto';
import { createTelemedOverviewRouter } from '../admin/overview.routes.js';

import express, { type Request, type Router } from 'express';

import { getPrisma } from '../../../shared/database/prisma.js';
import { logError } from '../../../shared/logger/logger.js';
import { requirePartnerUser } from '../../partner-auth/partner-guard.js';
import { readCallConfig } from '../../partner-auth/partner-call.service.js';
import { CallService } from './call-service.js';
import { PrismaCallStore } from './prisma-call-store.js';
import { freeZoneCallGuard } from '../../free-zone/live/live.telemed.js';
import { createCallRouter, devAuthUserId, InMemoryConsultationLookup } from './calls.routes.js';
import {
  CompositeConsultationLookup,
  FirstMatchLookup,
  ServiceRequestConsultationLookup,
  TelemedConsultationLookup,
} from './consultation-lookup.js';
import { EpsGatewayAdapter, FakeGatewayAdapter, type PaymentGatewayAdapter } from '../payments/gateway.js';
import { EpsGateway, readEpsConfig } from '../payments/eps-gateway.js';
import { WalletTopUpService } from '../payments/wallet-topup.js';
import { PrismaAnimalDirectory, PrismaDoctorDirectory, WalletRefundPort, readResponseWindowSeconds } from '../consultation/instant-adapters.js';
import { resolveCallTokenTtlSeconds, TELEMED_BOUNDS } from '../config/telemed-settings.js';
import { PrismaInstantStore } from '../consultation/prisma-instant-store.js';
import { InstantConsultationService } from '../consultation/instant-service.js';
import { createInstantRouter } from '../consultation/instant.routes.js';
import { ChatService } from '../chat/chat-service.js';
import { chatMaySend } from '../chat/chat-follow-up-policy.js';
import { createConsultationReviewRouter } from '../chat/consultation-review.routes.js';
import { createSessionInboxRouter } from '../chat/session-inbox.routes.js';
import { createDirectRouter, DirectConsultationLookup } from '../chat/direct-threads.js';
import { unreadByConsultation } from '../chat/unread.js';
import { createAppointmentsRouter } from '../appointments/appointments.routes.js';
import { sweepAppointmentAlerts } from '../appointments/appointment-alerts.js';
import { reconcileScheduledPayments } from '../appointments/payment-reconciliation.js';
import { getDeviceService } from '../../auth/device.service.js';
import { sendChatPushToUser, sendDataPushToUser } from '../../push/fcm.service.js';
import { PrismaChatStore } from '../chat/prisma-chat-store.js';
import { createChatRouter, type ChatDirectory } from '../chat/chat.routes.js';
import { ServiceCareService } from '../service-care/service-care.js';
import { createServiceCareRouter } from '../service-care/service-care.routes.js';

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
        return u ? { ...(u.email ? { email: u.email } : {}), ...(u.phone ? { phone: u.phone } : {}) } : null;
      },
    });
  }
  return new EpsGatewayAdapter();
}

/** Display names (doctor display name, customer display name) and consultation states for the chat inbox. */
class PrismaChatDirectory implements ChatDirectory {
  async doctorProfileIds(userIds: string[]): Promise<Record<string, string>> {
    if (!userIds.length) return {};
    const rows = await getPrisma().doctorProfile.findMany({ where: { userId: { in: userIds } }, select: { id: true, userId: true } });
    return Object.fromEntries(rows.map(row => [row.userId, row.id]));
  }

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

/** Profiles remain available when the calling service is not configured. */
export function createTelemedRouter(): Router | null {
  const cfg = readCallConfig();
  const isProd = process.env.NODE_ENV === 'production';
  const gateway = chooseGateway(isProd);
  const topUps = new WalletTopUpService(gateway);
  const instant = new InstantConsultationService({
    store: new PrismaInstantStore(),
    gateway,
    wallet: new WalletRefundPort(),
    doctors: new PrismaDoctorDirectory(),
    animals: new PrismaAnimalDirectory(),
    responseWindowSeconds: readResponseWindowSeconds,
    now: () => new Date(),
    newMerchantTransactionId: () => `PD${Date.now().toString(36)}${randomUUID().replace(/-/g, '').slice(0, 10)}`.toUpperCase(),
  });
  const authUserId = async (req: Request) => (await bearerUserId(req)) ?? devAuthUserId(req);
  const router = express.Router();
  const consultations = new CompositeConsultationLookup(
    new InMemoryConsultationLookup(),
    new FirstMatchLookup([new DirectConsultationLookup(), new TelemedConsultationLookup(), new ServiceRequestConsultationLookup()]),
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
      // Keep consultation content and participant names off the lock screen.
      const body = 'নতুন বার্তা এসেছে। দেখতে অ্যাপ খুলুন।';
      // The message id and type let a tap open the question form or the prescription itself instead
      // of only the conversation it arrived in.
      await sendChatPushToUser(
        to,
        { title: 'প্রাণী ডাক্তার', body, data: { type: 'chat_message', conversationId: c.id, consultationId: c.consultationId, messageId: m.id, messageType: m.type } },
        `chat_${c.id}`,
      );
    },
    async (conversationId, userId) => {
      const row = await getPrisma().telemedConversation.findUnique({ where: { id: conversationId },
        select: { closesAt: true, serviceRequestId: true, doctorUserId: true } });
      if (!row) return true;
      const ref = await consultations.get(row.serviceRequestId);
      if (!ref) return true;
      const now = new Date();
      const isDoctor = row.doctorUserId === userId;
      // Settlement can also follow a no-show. Follow-up requires a completed telemedicine consultation.
      const completed = ['COMPLETED', 'SETTLEMENT_ELIGIBLE', 'SETTLED'].includes(ref.status)
        ? await getPrisma().telemedConsultation.findUnique({ where: { id: row.serviceRequestId }, select: { completedAt: true } }) : null;
      const status = completed?.completedAt ? 'COMPLETED' : ref.status;
      let hasDoctorFollowUp = false;
      if (completed?.completedAt && !isDoctor && (!row.closesAt || row.closesAt <= now)) {
        const cutoff = row.closesAt ?? completed.completedAt;
        if (cutoff) hasDoctorFollowUp = !!await getPrisma().telemedMessage.findFirst({
          where: { conversationId, senderUserId: row.doctorUserId, createdAt: { gte: cutoff }, type: { in: ['TEXT', 'IMAGE', 'VIDEO', 'FILE'] } },
          select: { id: true },
        });
      }
      return !chatMaySend({ status, closesAt: row.closesAt, now, isDoctor: isDoctor && !!completed?.completedAt, hasDoctorFollowUp });
    },
  );
  // When a call finishes (ended, missed, rejected, cancelled, failed) a record goes into the consultation chat.
  // Messaging and bookings remain available when the calling provider is not configured.
  if (cfg) {
    const configuredRingSeconds = Number(process.env.TELEMED_RING_TIMEOUT_SECONDS ?? 30);
    const ringTimeout = Number.isFinite(configuredRingSeconds)
      ? Math.max(1, Math.min(120, Math.floor(configuredRingSeconds))) : 30;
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
        await getPrisma().providerPresence.updateMany({
          where: { activeEmergencyRequestId: `telemed:${call.consultationId}` },
          data: { activeEmergencyRequestId: null },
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
          ringSeconds: String(ringTimeout),
          expiresAt: new Date(call.ringStartedAt.getTime() + ringTimeout * 1000).toISOString(),
        }, ringTimeout);
      },
    );
    // A call nobody has looked at for this long (both apps gone) is closed so it cannot block new calls.
    const configuredStaleSeconds = Number(process.env.TELEMED_CALL_STALE_SECONDS ?? 300);
    const staleCallSeconds = Number.isFinite(configuredStaleSeconds) && configuredStaleSeconds > 0
      ? configuredStaleSeconds : 300;

    const sweep = setInterval(() => {
      service.sweepRinging(ringTimeout).catch(() => undefined);
      service.sweepStale(staleCallSeconds).catch(() => undefined);
    }, 5000);
    sweep.unref();
    const callRouter = createCallRouter({
      callService: service,
      // FREE ZONE LIVE BEGIN: a pending Free Zone treatment is text only (no new calls).
      consultations: freeZoneCallGuard(consultations),
      // FREE ZONE LIVE END
      authUserId,
      livekit: cfg,
      tokenTtlSeconds: async () => {
        const row = await getPrisma().setting.findUnique({ where: { key: 'telemed.callTokenTtlSeconds' } });
        try { return resolveCallTokenTtlSeconds(row?.valueJson); } catch { return TELEMED_BOUNDS.callTokenTtlSeconds.default; }
      },
      displayName: (userId) => `user_${userId.slice(-6)}`,
      peers: async (userIds) => {
        const [names, avatars] = await Promise.all([directory.names(userIds), directory.avatars(userIds)]);
        return Object.fromEntries(userIds.map((id) => [id, { name: names[id] ?? null, avatarUrl: avatars[id] ?? null }]));
      },
      devRoutes: !isProd,
    });
    router.use(callRouter);
  }

  const expirySweep = setInterval(() => {
    instant.sweepExpired().catch(() => undefined);
  }, 10_000);
  expirySweep.unref();
  let alertSweepRunning = false;
  const alertSweep = setInterval(() => {
    if (alertSweepRunning) return;
    alertSweepRunning = true;
    void sweepAppointmentAlerts().catch(() => undefined).finally(() => { alertSweepRunning = false; });
  }, 5000);
  alertSweep.unref();
  let paymentSweepRunning = false;
  const paymentSweep = setInterval(() => {
    if (paymentSweepRunning) return;
    paymentSweepRunning = true;
    void reconcileScheduledPayments(instant).catch(() => undefined).finally(() => { paymentSweepRunning = false; });
    void topUps.reconcile().catch(() => undefined);
  }, 30_000);
  paymentSweep.unref();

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
      // A shared phone may sign in as another user. Remove the old association.
      await getPrisma().userDevice.updateMany({
        where: { pushToken, userId: { not: userId } },
        data: { pushToken: null, revokedAt: new Date() },
      });
      await getDeviceService().registerOrUpdate({ userId, deviceKey, pushToken, platform, appVersion });
      res.status(204).end();
    } catch {
      res.status(500).json({ error: 'INTERNAL', message: 'Could not register the device' });
    }
  });
  router.post('/push/unregister', express.json(), async (req, res) => {
    try {
      const userId = await authUserId(req);
      if (!userId) { res.status(401).json({ error: 'UNAUTHORIZED' }); return; }
      const deviceKey = req.body?.deviceKey;
      if (typeof deviceKey !== 'string' || !deviceKey || deviceKey.length > 128) {
        res.status(400).json({ error: 'INVALID_BODY' }); return;
      }
      await getPrisma().userDevice.updateMany({
        where: { userId, deviceKey }, data: { pushToken: null, revokedAt: new Date() },
      });
      res.status(204).end();
    } catch { res.status(500).json({ error: 'INTERNAL' }); }
  });
  router.use(createAppointmentsRouter({ authUserId, gateway, instant, callsConfigured: !!cfg }));
  router.use(
    createInstantRouter({
      service: instant,
      topUps,
      authUserId,
      peerNames: (ids) => directory.names(ids),
      peerAvatars: (ids) => directory.avatars(ids),
      unread: (userId, ids) => unreadByConsultation(userId, ids),
      doctorProfileIds: (ids) => directory.doctorProfileIds(ids),
      debugAwaitingCount: () => getPrisma().telemedConsultation.count({ where: { status: 'AWAITING_DOCTOR', respondBy: { gt: new Date() } } }),
      resolveDoctorUserId: async (profileId) =>
        (await getPrisma().doctorProfile.findUnique({ where: { id: profileId }, select: { userId: true } }))?.userId ?? null,
    }),
  );
  router.use(createDirectRouter({
    auth: authUserId,
    names: (ids) => directory.names(ids),
    notify: async (userId, threadId) => {
      await sendDataPushToUser(userId, { type: 'direct_request', threadId }, 60);
    },
  }));
  router.use(createChatRouter({ chat, authUserId, directory, callsConfigured: !!cfg }));
  router.use(createTelemedOverviewRouter());
  router.use(createSessionInboxRouter(authUserId, directory));
  router.use(createConsultationReviewRouter(authUserId));
  router.use(createServiceCareRouter({ care: new ServiceCareService(consultations, chat), authUserId }));
  mountChatPeerControls(router, authUserId);
  return router;
}
