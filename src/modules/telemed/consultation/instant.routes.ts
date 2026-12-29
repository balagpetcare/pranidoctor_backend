import { getPrisma } from '../../../shared/database/prisma.js';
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
import { getWallet, getWalletPage } from '../../service-flow/wallet.service.js';
import { TopUpError, type WalletTopUpService } from '../payments/wallet-topup.js';
import { applyPackagePayment, PACKAGE_PAYMENT_PREFIX } from '../../partner-packages/partner-package.payments.js';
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
    serverNow: new Date().toISOString(),
    respondBy: c.respondBy?.toISOString() ?? null,
    intakeAnimalId: c.intakeAnimalId,
    intakeAnimalType: c.intakeAnimalType,
    intakeSpeciesCode: c.intakeSpeciesCode ?? null,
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
    res.status(STATUS_BY_CODE[err.code]).json({
      error: err.code,
      message: err.message,
      ...(err.details ? { details: err.details } : {}),
    });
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
  /** Photo for each peer, so the appointments card can show a face instead of initials. */
  peerAvatars?: (userIds: string[]) => Promise<Record<string, string>>;
  /**
   * Unread message count per consultation. Injected so this router stays free of database access — its
   * tests run against the in-memory store.
   */
  unread?: (userId: string, consultationIds: string[]) => Promise<Map<string, number>>;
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

  // Public on purpose: the animal catalogue is shown to visitors who have not signed in.
  router.get('/instant/species', wrap(async (_req, res) => {
    res.json({ species: await service.species() });
  }));
  router.get('/instant/wallet', requireUser, wrap(async (req, res) => {
    const wallet = await getWallet(uid(req), 1);
    res.json({ balanceBdt: wallet.balanceBdt });
  }));
  router.get('/earnings', requireUser, wrap(async (req, res) => {
    const db = getPrisma();
    const userId = uid(req);
    const doctor = await db.doctorProfile.findUnique({ where: { userId }, select: { id: true } });
    if (!doctor) { res.status(403).json({ error: 'FORBIDDEN' }); return; }
    const cursor = req.query.cursor;
    if (cursor !== undefined && (typeof cursor !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(cursor))) {
      res.status(422).json({ error: 'INVALID_QUERY' }); return;
    }
    if (cursor && !await db.telemedDoctorEarning.findFirst({ where: { id: cursor as string, doctorUserId: userId }, select: { id: true } })) {
      res.status(422).json({ error: 'INVALID_CURSOR' }); return;
    }
    const [totals, rows, payouts] = await Promise.all([
      db.telemedDoctorEarning.groupBy({ by: ['status'], where: { doctorUserId: userId }, _sum: { amountPoisha: true } }),
      db.telemedDoctorEarning.findMany({ where: { doctorUserId: userId }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 31, ...(cursor ? { cursor: { id: cursor as string }, skip: 1 } : {}) }),
      db.telemedDoctorPayout.findMany({ where: { doctorUserId: userId }, orderBy: { createdAt: 'desc' }, take: 30 }),
    ]);
    const amounts = Object.fromEntries(totals.map(t => [t.status, poishaToBdt(t._sum.amountPoisha ?? 0n)]));
    res.json({ amounts, payouts: payouts.map(p => ({
      id: p.id, amountBdt: poishaToBdt(p.amountPoisha), status: p.status,
      paidAt: p.paidAt?.toISOString() ?? null, year: p.periodYear, month: p.periodMonth,
    })), earnings: rows.slice(0, 30).map(r => ({
      id: r.id, consultationId: r.consultationId, amountBdt: poishaToBdt(r.amountPoisha), status: r.status,
      completedAt: r.completedAt.toISOString(), disputeWindowEndsAt: r.disputeWindowEndsAt.toISOString(),
    })), nextCursor: rows.length > 30 ? rows[29]!.id : null });
  }));

  router.get('/wallet/transactions', requireUser, wrap(async (req, res) => {
    const cursor = req.query.cursor;
    const rawLimit = req.query.limit;
    if ((cursor !== undefined && (typeof cursor !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(cursor))) ||
        (rawLimit !== undefined && (typeof rawLimit !== 'string' || !/^\d{1,2}$/.test(rawLimit) || Number(rawLimit) < 1 || Number(rawLimit) > 100))) {
      res.status(422).json({ error: 'INVALID_QUERY' }); return;
    }
    try {
      res.json(await getWalletPage(uid(req), cursor as string | undefined, rawLimit ? Number(rawLimit) : 30));
    } catch (error) {
      if (error instanceof Error && error.message === 'INVALID_WALLET_CURSOR') {
        res.status(422).json({ error: 'INVALID_CURSOR' }); return;
      }
      throw error;
    }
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
      // The fee and the INSTANT permission belong to one gig, so without it nothing can be offered.
      const param = (v: unknown) => typeof v === 'string' && v.length > 0 && v.length <= 100 ? v : undefined;
      const o = await service.offer(doctorUserId, param(req.query.offeringId), param(req.query.animalSpeciesCode));
      if (!o) {
        res.json({ available: false, feeBdt: null, responseWindowMinutes: null, reason: 'NO_OFFERING' });
        return;
      }
      res.json({ available: o.available, feeBdt: poishaToBdt(o.feePoisha), responseWindowMinutes: Math.round(o.responseWindowSeconds / 60),
        ...(o.reason ? { reason: o.reason } : {}) });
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
      if (id.startsWith(PACKAGE_PAYMENT_PREFIX)) {
        res.json({ status: await applyPackagePayment(id) });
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
      const unique = [...new Set(peerIds)];
      const [names, avatars, unread] = await Promise.all([
        deps.peerNames ? deps.peerNames(unique) : Promise.resolve<Record<string, string>>({}),
        deps.peerAvatars ? deps.peerAvatars(unique) : Promise.resolve<Record<string, string>>({}),
        deps.unread ? deps.unread(uid(req), list.map(c => c.id)) : Promise.resolve(new Map<string, number>()),
      ]);
      const profiles = !asDoctor && deps.doctorProfileIds ? await deps.doctorProfileIds(unique) : {};
      res.json({ consultations: list.map((c, i) => ({ ...instantView(c), peerName: names[peerIds[i]!] ?? null,
        peerDoctorProfileId: profiles[peerIds[i]!] ?? null, peerAvatarUrl: avatars[peerIds[i]!] ?? null,
        unread: unread.get(c.id) ?? 0 })) });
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
      const id = String(req.params.id);
      const userId = uid(req);
      const c = await service.view(id, userId);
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
