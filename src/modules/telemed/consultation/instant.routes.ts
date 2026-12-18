/**
 * Instant (emergency) consultation HTTP API, mounted under /api/telemed.
 *   POST /instant/requests                       customer: create request + start payment
 *   GET  /instant/offer                          customer: availability, fee and response limit of a doctor
 *   GET  /payments/return?merchantTransactionId  gateway return page: only triggers server-side verification
 *   GET  /instant/consultations/:id              customer or doctor of that consultation
 *   POST /instant/consultations/:id/verify-payment   customer: server re-checks the payment with the gateway
 *   GET  /instant/mine[?role=doctor]             customer (or the doctor with role=doctor): own instant consultations, newest first
 *   GET  /instant/incoming                       doctor: paid requests waiting for an answer
 *   POST /instant/consultations/:id/accept       doctor
 *   POST /instant/consultations/:id/decline      doctor
 */
import express, { type NextFunction, type Request, type Response, type Router } from 'express';

import { GatewayNotConfiguredError } from '../payments/gateway.js';
import { EpsGatewayError } from '../payments/eps-gateway.js';
import { poishaToBdt } from '../ledger/journal.js';
import { getWallet } from '../../service-flow/wallet.service.js';
import { TopUpError, type WalletTopUpService } from '../payments/wallet-topup.js';
import { InstantError, type InstantConsultation, type InstantConsultationService, type InstantErrorCode } from './instant-service.js';

const STATUS_BY_CODE: Record<InstantErrorCode, number> = {
  PROBLEM_TOO_LONG: 422,
  ANIMAL_NOT_OWNED: 422,
  ANIMAL_TYPE_INVALID: 422,
  DOCTOR_UNAVAILABLE: 409,
  NOT_FOUND: 404,
  FORBIDDEN: 403,
  PAYMENT_AMOUNT_MISMATCH: 409,
  INSUFFICIENT_WALLET: 402,
  NOT_AWAITING_DOCTOR: 409,
};

export function instantView(c: InstantConsultation) {
  return {
    id: c.id,
    status: c.status,
    doctorUserId: c.doctorUserId,
    feeBdt: poishaToBdt(c.feePoisha),
    responseWindowSeconds: c.responseWindowSeconds,
    respondBy: c.respondBy?.toISOString() ?? null,
    intakeAnimalId: c.intakeAnimalId,
    intakeAnimalType: c.intakeAnimalType,
    intakeProblem: c.intakeProblem,
    createdAt: c.createdAt?.toISOString() ?? null,
  };
}

function handleError(err: unknown, res: Response): void {
  if (err instanceof TopUpError) {
    res.status(err.code === 'NOT_FOUND' ? 404 : 422).json({ error: err.code });
    return;
  }
  if (err instanceof InstantError) {
    res.status(STATUS_BY_CODE[err.code]).json({ error: err.code });
    return;
  }
  if (err instanceof GatewayNotConfiguredError) {
    res.status(503).json({ error: 'PAYMENT_NOT_AVAILABLE' });
    return;
  }
  if (err instanceof EpsGatewayError) {
    // Message and code come from EPS or from our own checks; credentials are never part of them.
    console.error(`[telemed] EPS error: ${err.message} (code ${err.code ?? 'none'})`);
    res.status(502).json({ error: 'PAYMENT_GATEWAY_ERROR' });
    return;
  }
  console.error('[telemed] unexpected error:', err instanceof Error ? `${err.name}: ${err.message}` : String(err));
  res.status(500).json({ error: 'INTERNAL' });
}

export type InstantRouterDeps = {
  service: InstantConsultationService;
  topUps?: WalletTopUpService;
  /** The apps know a doctor by profile id; the service works with the doctor's user id. Optional for tests. */
  resolveDoctorUserId?: (doctorProfileId: string) => Promise<string | null>;
  peerNames?: (userIds: string[]) => Promise<Record<string, string>>;
  doctorProfileIds?: (userIds: string[]) => Promise<Record<string, string>>;
  authUserId: (req: Request) => string | null | Promise<string | null>;
  /** Development aid: how many paid requests are waiting for ANY doctor. Used only to explain an empty inbox in logs. */
  debugAwaitingCount?: () => Promise<number>;
};

export function createInstantRouter(deps: InstantRouterDeps): Router {
  const router = express.Router();
  const { service } = deps;
  let lastEmptyInboxHint = 0;

  const requireUser = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = await deps.authUserId(req);
      if (!userId) {
        res.status(401).json({ error: 'UNAUTHENTICATED' });
        return;
      }
      (req as Request & { instantUserId: string }).instantUserId = userId;
      next();
    } catch (err) {
      next(err);
    }
  };
  const uid = (req: Request) => (req as Request & { instantUserId: string }).instantUserId;
  const doctorUserIdOf = async (b: Record<string, unknown>): Promise<string | null> => {
    if (typeof b.doctorUserId === 'string' && b.doctorUserId.length > 0) return b.doctorUserId;
    if (typeof b.doctorProfileId === 'string' && b.doctorProfileId.length > 0 && deps.resolveDoctorUserId) {
      return deps.resolveDoctorUserId(b.doctorProfileId);
    }
    return null;
  };
  const wrap = (fn: (req: Request, res: Response) => Promise<void>) => (req: Request, res: Response) =>
    fn(req, res).catch((err: unknown) => handleError(err, res));

  router.post(
    '/instant/requests',
    requireUser,
    express.json(),
    wrap(async (req, res) => {
      const b = (req.body ?? {}) as Record<string, unknown>;
      const doctorUserId = await doctorUserIdOf(b);
      if (doctorUserId === null || (b.problem != null && typeof b.problem !== 'string') ||
          (b.payWith != null && b.payWith !== 'WALLET' && b.payWith !== 'GATEWAY') ||
          (b.animalSpeciesCode != null && typeof b.animalSpeciesCode !== 'string')) {
        res.status(400).json({ error: 'INVALID_BODY' });
        return;
      }
      const animalId = typeof b.animalId === 'string' && b.animalId.length > 0 ? b.animalId : null;
      const animalSpeciesCode = typeof b.animalSpeciesCode === 'string' && b.animalSpeciesCode.length > 0 ? b.animalSpeciesCode : null;
      if (b.offeringId != null && (typeof b.offeringId !== 'string' || b.offeringId.length > 100)) {
        res.status(400).json({ error: 'INVALID_BODY' }); return;
      }
      const r = await service.request({ patientUserId: uid(req), doctorUserId, problem: typeof b.problem === 'string' ? b.problem : '', animalId, animalSpeciesCode,
        ...(b.payWith === 'WALLET' ? { payWith: 'WALLET' as const } : {}),
        ...(typeof b.offeringId === 'string' && b.offeringId ? { offeringId: b.offeringId } : {}) });
      res.status(201).json({ consultationId: r.consultationId, redirectUrl: r.redirectUrl, returnUrl: r.returnUrl,
        feeBdt: poishaToBdt(r.feePoisha), status: r.status });
    }),
  );

  router.get('/instant/species', requireUser, wrap(async (_req, res) => {
    res.json({ species: await service.species() });
  }));
  router.get('/instant/wallet', requireUser, wrap(async (req, res) => {
    const wallet = await getWallet(uid(req), 1);
    res.json({ balanceBdt: wallet.balanceBdt });
  }));
  router.post('/wallet/topups', requireUser, express.json(), wrap(async (req, res) => {
    if (!deps.topUps) { res.status(503).json({ error: 'PAYMENT_NOT_AVAILABLE' }); return; }
    res.status(201).json(await deps.topUps.start(uid(req), req.body?.amountBdt));
  }));
  router.post('/wallet/topups/:id/verify', requireUser, wrap(async (req, res) => {
    if (!deps.topUps) { res.status(503).json({ error: 'PAYMENT_NOT_AVAILABLE' }); return; }
    res.json(await deps.topUps.verifyForUser(String(req.params.id), uid(req)));
  }));

  // What the customer needs before paying: availability, fee and the doctor's response limit.
  router.get(
    '/instant/offer',
    requireUser,
    wrap(async (req, res) => {
      const doctorUserId = await doctorUserIdOf(req.query as Record<string, unknown>);
      if (doctorUserId === null) {
        res.status(400).json({ error: 'INVALID_QUERY' });
        return;
      }
      const o = await service.offer(doctorUserId);
      if (!o) {
        res.json({ available: false, feeBdt: null, responseWindowMinutes: null });
        return;
      }
      res.json({ available: o.available, feeBdt: poishaToBdt(o.feePoisha), responseWindowMinutes: Math.round(o.responseWindowSeconds / 60) });
    }),
  );

  // The browser landing is never proof of payment: this only asks the gateway server-to-server.
  router.get(
    '/payments/return',
    wrap(async (req, res) => {
      const id = req.query.merchantTransactionId;
      if (typeof id !== 'string' || id.length === 0) {
        res.status(400).json({ error: 'INVALID_QUERY' });
        return;
      }
      if (id.startsWith('WU') && deps.topUps) {
        res.json(await deps.topUps.apply(id));
        return;
      }
      const c = await service.applyPayment(id);
      res.json({ consultationId: c.id, status: c.status });
    }),
  );

  router.post(
    '/instant/consultations/:id/verify-payment',
    requireUser,
    wrap(async (req, res) => {
      res.json(instantView(await service.verifyPayment(String(req.params.id), uid(req))));
    }),
  );

  router.get(
    '/instant/mine',
    requireUser,
    wrap(async (req, res) => {
      const asDoctor = req.query.role === 'doctor';
      const list = asDoctor ? await service.listForDoctor(uid(req)) : await service.listMine(uid(req));
      const peerIds = list.map(c => asDoctor ? c.patientUserId : c.doctorUserId);
      const names = deps.peerNames ? await deps.peerNames([...new Set(peerIds)]) : {};
      const profiles = !asDoctor && deps.doctorProfileIds ? await deps.doctorProfileIds([...new Set(peerIds)]) : {};
      res.json({ consultations: list.map((c, i) => ({ ...instantView(c), peerName: names[peerIds[i]!] ?? null,
        peerDoctorProfileId: profiles[peerIds[i]!] ?? null })) });
    }),
  );

  router.get(
    '/instant/incoming',
    requireUser,
    wrap(async (req, res) => {
      const list = await service.awaitingForDoctor(uid(req));
      if (list.length === 0 && deps.debugAwaitingCount && process.env.NODE_ENV !== 'production') {
        const now = Date.now();
        if (now - lastEmptyInboxHint > 60_000) {
          const waiting = await deps.debugAwaitingCount();
          if (waiting > 0) {
            lastEmptyInboxHint = now;
            console.warn(`[telemed] ${waiting} paid instant request(s) are waiting, but none for the signed-in doctor account. The request was probably sent to a different doctor account.`);
          }
        }
      }
      const names = deps.peerNames ? await deps.peerNames([...new Set(list.map(c => c.patientUserId))]) : {};
      res.json({ consultations: list.map(c => ({ ...instantView(c), peerName: names[c.patientUserId] ?? null })) });
    }),
  );

  router.get(
    '/instant/consultations/:id',
    requireUser,
    wrap(async (req, res) => {
      const c = await service.view(String(req.params.id), uid(req));
      res.json(instantView(c));
    }),
  );

  router.post(
    '/instant/consultations/:id/accept',
    requireUser,
    wrap(async (req, res) => {
      res.json(instantView(await service.accept({ consultationId: String(req.params.id), doctorUserId: uid(req) })));
    }),
  );

  router.post(
    '/instant/consultations/:id/decline',
    requireUser,
    wrap(async (req, res) => {
      res.json(instantView(await service.decline({ consultationId: String(req.params.id), doctorUserId: uid(req) })));
    }),
  );

  return router;
}
