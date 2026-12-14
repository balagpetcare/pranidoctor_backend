/**
 * Service-care HTTP API, mounted under /api/telemed (same auth as the chat routes).
 * Bodies are size-limited; every handler is a thin wrapper over ServiceCareService.
 */
import express, { type NextFunction, type Request, type Response, type Router } from 'express';

import { logError } from '../../../shared/logger/logger.js';
import { searchDiseases } from './disease-search.js';
import { medicineDetail, parseSearchBy, searchMedicines } from './medicine-search.js';
import { readAnimalCatalog, readClinicalTerms, readQuestionBank } from './question-bank.js';
import { CARE_STATUS, CareError, type ServiceCareService } from './service-care.js';

export type ServiceCareRouterDeps = {
  care: ServiceCareService;
  authUserId: (req: Request) => string | null | Promise<string | null>;
};

export function createServiceCareRouter(deps: ServiceCareRouterDeps): Router {
  const router = express.Router();
  const json = express.json({ limit: '96kb' });
  const uid = (req: Request) => (req as Request & { careUserId: string }).careUserId;

  const requireUser = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = await deps.authUserId(req);
      if (!userId) {
        res.status(401).json({ error: 'UNAUTHENTICATED' });
        return;
      }
      (req as Request & { careUserId: string }).careUserId = userId;
      next();
    } catch (err) {
      next(err);
    }
  };

  const wrap = (fn: (req: Request, res: Response) => Promise<void>) => (req: Request, res: Response) =>
    fn(req, res).catch((err: unknown) => {
      if (err instanceof CareError) {
        res.status(CARE_STATUS[err.code] ?? 400).json({ error: err.code, message: err.message, ...(err.details ? { details: err.details } : {}) });
        return;
      }
      logError('Service-care request failed', err);
      res.status(500).json({ error: 'INTERNAL', message: 'কিছু একটা ভুল হয়েছে, আবার চেষ্টা করুন' });
    });

  const noStore = (res: Response) => res.set('Cache-Control', 'no-store');
  const id = (req: Request, k: string) => String(req.params[k]);

  // Question bank (read-only for the apps; admins edit it in the admin panel).
  router.get('/question-bank', requireUser, wrap(async (_req, res) => {
    res.set('Cache-Control', 'private, max-age=60').json(await readQuestionBank());
  }));

  router.get('/animal-catalog', requireUser, wrap(async (_req, res) => {
    res.set('Cache-Control', 'private, max-age=60').json(await readAnimalCatalog());
  }));

  router.get('/clinical-terms', requireUser, wrap(async (_req, res) => {
    res.set('Cache-Control', 'private, max-age=60').json(await readClinicalTerms());
  }));

  // Medicine suggestions (catalogue names + the doctor's own earlier dosing).
  router.get('/medicine-search', requireUser, wrap(async (req, res) => {
    noStore(res).json(await searchMedicines(uid(req), typeof req.query.q === 'string' ? req.query.q : '', parseSearchBy(req.query.by)));
  }));

  // Disease suggestions from the admin-managed catalogue (diagnosis picker; free text stays allowed).
  router.get('/disease-search', requireUser, wrap(async (req, res) => {
    noStore(res).json({ items: await searchDiseases(typeof req.query.q === 'string' ? req.query.q : '', typeof req.query.species === 'string' ? req.query.species : undefined) });
  }));

  router.get('/medicine/:mid', requireUser, wrap(async (req, res) => {
    const detail = await medicineDetail(uid(req), id(req, 'mid'));
    if (!detail) {
      res.status(404).json({ error: 'not_found' });
      return;
    }
    noStore(res).json(detail);
  }));

  router.get('/service/:cid/state', requireUser, wrap(async (req, res) => {
    noStore(res).json(await deps.care.state(id(req, 'cid'), uid(req)));
  }));

  router.get('/service/:cid/prescription-draft', requireUser, wrap(async (req, res) => {
    noStore(res).json({ draft: await deps.care.getDraft(id(req, 'cid'), uid(req)) });
  }));
  router.put('/service/:cid/prescription-draft', requireUser, json, wrap(async (req, res) => {
    noStore(res).json(await deps.care.saveDraft(id(req, 'cid'), uid(req), (req.body ?? {}) as { data: unknown }));
  }));
  router.post('/service/:cid/prescription-revise', requireUser, wrap(async (req, res) => {
    noStore(res).json({ draft: await deps.care.reviseDraft(id(req, 'cid'), uid(req)) });
  }));
  router.delete('/service/:cid/prescription-draft', requireUser, wrap(async (req, res) => {
    await deps.care.discardDraft(id(req, 'cid'), uid(req));
    res.status(204).end();
  }));
  router.post('/service/:cid/prescription-submit', requireUser, json, wrap(async (req, res) => {
    noStore(res).status(201).json(await deps.care.submit(id(req, 'cid'), uid(req), req.body ?? {}));
  }));
  router.post('/service/:cid/complete', requireUser, json, wrap(async (req, res) => {
    noStore(res).json(await deps.care.complete(id(req, 'cid'), uid(req), req.body ?? {}));
  }));
  router.get('/service/:cid/prescriptions', requireUser, wrap(async (req, res) => {
    noStore(res).json({ items: await deps.care.listForConsultation(id(req, 'cid'), uid(req)) });
  }));
  router.get('/service/:cid/patient-summary', requireUser, wrap(async (req, res) => {
    noStore(res).json(await deps.care.patientSummary(id(req, 'cid'), uid(req)));
  }));
  router.post('/service/:cid/questionnaires', requireUser, json, wrap(async (req, res) => {
    noStore(res).status(201).json(await deps.care.sendQuestionnaire(id(req, 'cid'), uid(req), req.body ?? {}));
  }));

  router.get('/prescriptions/mine', requireUser, wrap(async (req, res) => {
    const cursor = typeof req.query.cursor === 'string' ? req.query.cursor : null;
    noStore(res).json(await deps.care.listMine(uid(req), cursor, Number(req.query.limit ?? 20) || 20));
  }));
  router.get('/prescriptions/:id', requireUser, wrap(async (req, res) => {
    noStore(res).json(await deps.care.get(id(req, 'id'), uid(req)));
  }));

  router.get('/questionnaires/:id', requireUser, wrap(async (req, res) => {
    noStore(res).json(await deps.care.getQuestionnaire(id(req, 'id'), uid(req)));
  }));
  router.post('/questionnaires/:id/answer', requireUser, json, wrap(async (req, res) => {
    noStore(res).json(await deps.care.answerQuestionnaire(id(req, 'id'), uid(req), (req.body ?? {}).answers));
  }));

  return router;
}
