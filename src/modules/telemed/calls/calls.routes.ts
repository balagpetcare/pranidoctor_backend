/**
 * Telemedicine call HTTP API.
 * Mounted under /api/telemed/calls by the host app. Business rules live in CallService; this file maps
 * HTTP to service calls and maps CallError codes to status codes.
 *
 * Auth is injected (`authUserId`) so the host app's real authentication is used in production.
 * The dev-only helpers (seed consultation, dev auth header) are refused when NODE_ENV=production.
 */
import express, { type NextFunction, type Request, type Response, type Router } from 'express';

import { CallError, type CallRecord, type CallService, type ConsultationRef } from './call-service.js';
import { InvalidCallTransitionError } from './call-state.js';
import { verifyLiveKitWebhook, WebhookVerificationError } from './livekit-webhook.js';
import type { LiveKitServerConfig } from './call-token.js';

export interface ConsultationLookup {
  get(id: string): Promise<ConsultationRef | null>;
  /** Dev seeding only; optional so production lookups need not implement it. */
  put?(c: ConsultationRef): void;
}

export class InMemoryConsultationLookup implements ConsultationLookup {
  private items = new Map<string, ConsultationRef>();
  put(c: ConsultationRef): void {
    this.items.set(c.id, c);
  }
  async get(id: string) {
    return this.items.get(id) ?? null;
  }
}

export type PeerInfo = { name: string | null; avatarUrl: string | null };

export type CallRouterDeps = {
  callService: CallService;
  consultations: ConsultationLookup;
  authUserId: (req: Request) => string | null | Promise<string | null>;
  livekit: LiveKitServerConfig;
  tokenTtlSeconds: number | (() => Promise<number>);
  displayName: (userId: string) => string;
  /** Names and profile photos shown on the call screens. Optional so tests can omit it. */
  peers?: (userIds: string[]) => Promise<Record<string, PeerInfo>>;
  /** Dev-only: allows POST /dev/consultations. Must be false in production. */
  devRoutes?: boolean;
};

/** Public view of a call. Never exposes internal event payloads or version counters. */
export function callView(c: CallRecord) {
  return {
    id: c.id,
    consultationId: c.consultationId,
    roomName: c.roomName,
    mode: c.mode,
    status: c.status,
    initiatedByUserId: c.initiatedByUserId,
    ringStartedAt: c.ringStartedAt.toISOString(),
    activeAt: c.activeAt?.toISOString() ?? null,
    endedAt: c.endedAt?.toISOString() ?? null,
    durationSeconds: c.durationSeconds,
  };
}

/** The call as the signed-in user sees it: the public view plus who is on the other end (name and photo). */
async function viewFor(deps: CallRouterDeps, c: CallRecord, viewerId: string) {
  const peerUserId = c.patientUserId === viewerId ? c.doctorUserId : c.patientUserId;
  let info: PeerInfo | undefined;
  if (deps.peers) {
    try {
      info = (await deps.peers([peerUserId]))[peerUserId];
    } catch {
      info = undefined; // the call must work even when the profile lookup fails
    }
  }
  return {
    ...callView(c),
    peer: {
      userId: peerUserId,
      role: c.patientUserId === viewerId ? 'DOCTOR' : 'PATIENT',
      name: info?.name ?? null,
      avatarUrl: info?.avatarUrl ?? null,
    },
  };
}

const STATUS_BY_CODE: Record<string, number> = {
  NOT_FOUND: 404,
  NOT_PARTICIPANT: 403,
  NOT_CALLEE: 403,
  NOT_CALLER: 403,
  CONSULTATION_NOT_ACTIVE: 409,
  CALL_ALREADY_OPEN: 409,
  DOCTOR_BUSY: 409,
  CALL_NOT_JOINABLE: 409,
  CONFLICT: 409,
};

function handleError(err: unknown, res: Response): void {
  if (err instanceof CallError) {
    res.status(STATUS_BY_CODE[err.code] ?? 400).json({ error: err.code, message: err.message });
    return;
  }
  if (err instanceof InvalidCallTransitionError) {
    res.status(409).json({ error: 'INVALID_TRANSITION', message: err.message });
    return;
  }
  res.status(500).json({ error: 'INTERNAL', message: 'Unexpected error' });
}

export function createCallRouter(deps: CallRouterDeps): Router {
  const router = express.Router();
  const { callService: svc } = deps;

  const requireUser = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = await deps.authUserId(req);
      if (!userId) {
        res.status(401).json({ error: 'UNAUTHENTICATED' });
        return;
      }
      (req as Request & { telemedUserId: string }).telemedUserId = userId;
      next();
    } catch (err) {
      next(err);
    }
  };
  const uid = (req: Request) => (req as Request & { telemedUserId: string }).telemedUserId;
  const wrap = (fn: (req: Request, res: Response) => Promise<void>) => (req: Request, res: Response) =>
    fn(req, res).catch((err: unknown) => handleError(err, res));

  // Start a call on a consultation. Body: { "mode": "AUDIO" | "VIDEO" }
  router.post(
    '/consultations/:consultationId/calls',
    requireUser,
    express.json(),
    wrap(async (req, res) => {
      const mode = req.body?.mode;
      if (mode !== 'AUDIO' && mode !== 'VIDEO') {
        res.status(400).json({ error: 'INVALID_MODE' });
        return;
      }
      const consultation = await deps.consultations.get(String(req.params.consultationId));
      if (!consultation) {
        res.status(404).json({ error: 'NOT_FOUND', message: 'Consultation not found' });
        return;
      }
      const call = await svc.start({ consultation, initiatorUserId: uid(req), mode });
      res.status(201).json(await viewFor(deps, call, uid(req)));
    }),
  );

  // Ringing calls this user can answer. Registered before /calls/:callId so 'incoming' is not read as an id.
  router.get(
    '/calls/incoming',
    requireUser,
    wrap(async (req, res) => {
      const calls = await svc.incoming(uid(req));
      res.json({ calls: await Promise.all(calls.map((c) => viewFor(deps, c, uid(req)))) });
    }),
  );

  router.get(
    '/calls/:callId',
    requireUser,
    wrap(async (req, res) => {
      res.set('Cache-Control', 'no-store').json(await viewFor(deps, await svc.get({ callId: String(req.params.callId), userId: uid(req) }), uid(req)));
    }),
  );

  // Callee answers. Body: { "accept": boolean }
  router.post(
    '/calls/:callId/respond',
    requireUser,
    express.json(),
    wrap(async (req, res) => {
      if (typeof req.body?.accept !== 'boolean') {
        res.status(400).json({ error: 'INVALID_BODY', message: 'accept must be boolean' });
        return;
      }
      const existing = await svc.get({ callId: String(req.params.callId), userId: uid(req) });
      if (req.body.accept && existing.consultationId.startsWith('dm_') && !(await deps.consultations.get(existing.consultationId))) {
        res.status(403).json({ error: 'DIRECT_UNAVAILABLE' }); return;
      }
      res.json(await viewFor(deps, await svc.respond({ callId: String(req.params.callId), userId: uid(req), accept: req.body.accept }), uid(req)));
    }),
  );

  router.post(
    '/calls/:callId/cancel',
    requireUser,
    wrap(async (req, res) => {
      res.json(await viewFor(deps, await svc.cancel({ callId: String(req.params.callId), userId: uid(req) }), uid(req)));
    }),
  );

  // The app reports that it is connected to the media room. Both sides reported -> the call is ACTIVE and timing starts.
  router.post(
    '/calls/:callId/joined',
    requireUser,
    wrap(async (req, res) => {
      res.json(callView(await svc.markJoined({ callId: String(req.params.callId), userId: uid(req) })));
    }),
  );

  router.post(
    '/calls/:callId/end',
    requireUser,
    wrap(async (req, res) => {
      res.json(await viewFor(deps, await svc.end({ callId: String(req.params.callId), userId: uid(req) }), uid(req)));
    }),
  );

  // Join token for an ACCEPTED or ACTIVE call. The LiveKit URL is returned with it.
  router.post(
    '/calls/:callId/token',
    requireUser,
    wrap(async (req, res) => {
      const userId = uid(req);
      const call = await svc.get({ callId: String(req.params.callId), userId });
      if (call.consultationId.startsWith('dm_') && !(await deps.consultations.get(call.consultationId))) {
        res.status(403).json({ error: 'DIRECT_UNAVAILABLE' }); return;
      }
      const t = await svc.issueToken({
        callId: String(req.params.callId),
        userId,
        displayName: deps.displayName(userId),
        ttlSeconds: typeof deps.tokenTtlSeconds === 'function' ? await deps.tokenTtlSeconds() : deps.tokenTtlSeconds,
      });
      res.set('Cache-Control', 'no-store').json(t);
    }),
  );

  // LiveKit webhook. Must read the raw body for signature verification.
  router.post(
    '/livekit/webhook',
    express.raw({ type: '*/*', limit: '1mb' }),
    wrap(async (req, res) => {
      const saved = (req as Request & { rawBody?: Buffer }).rawBody;
      const raw = saved ? saved.toString('utf8') : Buffer.isBuffer(req.body) ? req.body.toString('utf8') : '';
      if (!raw) {
        res.status(400).json({ error: 'EMPTY_BODY' });
        return;
      }
      let event;
      try {
        event = await verifyLiveKitWebhook({
          rawBody: raw,
          authorization: req.headers.authorization,
          apiKey: deps.livekit.apiKey,
          apiSecret: deps.livekit.apiSecret,
        });
      } catch (err) {
        if (err instanceof WebhookVerificationError) {
          res.status(401).json({ error: 'INVALID_WEBHOOK' });
          return;
        }
        throw err;
      }
      const result = await svc.applyWebhook(event);
      res.json({ result });
    }),
  );

  if (deps.devRoutes) {
    // Dev-only: create a consultation to test with. Never mounted in production.
    router.post('/dev/consultations', express.json(), (req, res) => {
      const b = req.body ?? {};
      if (!b.id || !b.patientUserId || !b.doctorUserId) {
        res.status(400).json({ error: 'INVALID_BODY' });
        return;
      }
      if (!deps.consultations.put) {
        res.status(501).json({ error: 'NOT_SUPPORTED' });
        return;
      }
      deps.consultations.put({ id: b.id, status: b.status ?? 'IN_PROGRESS', patientUserId: b.patientUserId, doctorUserId: b.doctorUserId });
      res.status(201).json({ ok: true });
    });
  }

  return router;
}

/** Dev-only auth: reads `x-dev-user-id`. Returns null in production so requests are rejected. */
export function devAuthUserId(req: Request): string | null {
  if (process.env.NODE_ENV === 'production') return null;
  const v = req.headers['x-dev-user-id'];
  return typeof v === 'string' && v.length > 0 ? v : null;
}
