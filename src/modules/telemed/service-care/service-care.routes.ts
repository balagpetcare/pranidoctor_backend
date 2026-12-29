/**
 * Service-care HTTP API, mounted under /api/telemed (same auth as the chat routes).
 * Bodies are size-limited; every handler is a thin wrapper over ServiceCareService.
 */
import express, { type NextFunction, type Request, type Response, type Router } from 'express';
import { ZodError } from 'zod';

import { logError } from '../../../shared/logger/logger.js';
import { searchDiseases } from './disease-search.js';
import { medicineDetail, parseSearchBy, searchMedicines, readDoctorMedicines, saveDoctorMedicine, deleteDoctorMedicine } from './medicine-search.js';
import {
  deleteDoctorQuestion,
  doctorQuestionsAsItems,
  matchCatalogSpecies,
  planForGroup,
  readAnimalCatalog,
  readClinicalTerms,
  readDoctorQuestions,
  readQuestionBank,
  saveDoctorQuestion,
} from './question-bank.js';
import { CARE_STATUS, CareError, type ServiceCareService } from './service-care.js';
import { VerifyRateLimiter, parseQrPayload } from './prescription-verify.js';

export type ServiceCareRouterDeps = {
  care: ServiceCareService;
  authUserId: (req: Request) => string | null | Promise<string | null>;
};

export function createServiceCareRouter(deps: ServiceCareRouterDeps): Router {
  const router = express.Router();
  const json = express.json({ limit: '96kb' });
  // A doctor's own single question is a few hundred bytes; nothing else uses this gate.
  const smallJson = express.json({ limit: '8kb' });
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
  // Throttle for the scan lookup (R10): 20 lookups per account per 5 minutes, so a logged-in account
  // cannot walk the prescription numbers. In-process on purpose — it must hold when Redis is down.
  const verifyLimiter = new VerifyRateLimiter(20, 5 * 60_000);

  // Question bank (read-only for the apps; admins edit it in the admin panel).
  router.get('/question-bank', requireUser, wrap(async (_req, res) => {
    res.set('Cache-Control', 'private, max-age=60').json(await readQuestionBank());
  }));

  router.get('/question-plan', requireUser, wrap(async (req, res) => {
    const raw = typeof req.query.species === 'string' ? req.query.species : '';
    if (raw.trim() !== '' && !/^[A-Za-z0-9_]{2,40}$/.test(raw.trim())) {
      res.status(400).json({ error: 'INVALID_SPECIES', message: 'প্রজাতি সঠিক নয়' });
      return;
    }
    const known = typeof req.query.known === 'string'
      ? req.query.known.split(',').map((k) => k.trim()).filter((k) => /^[a-z0-9_]{2,40}$/.test(k)).slice(0, 30)
      : [];
    const sex = req.query.sex === 'MALE' || req.query.sex === 'FEMALE' ? req.query.sex : null;
    const [bank, catalog] = await Promise.all([readQuestionBank(), readAnimalCatalog()]);
    // A code the catalog does not know (an old client, a species row that was switched off) is not an
    // error: it simply has no group, so the doctor gets the general questions and can still send a form.
    const group = matchCatalogSpecies(catalog.species, raw)?.group ?? null;
    const plan = planForGroup(bank, group, known, sex);
    // The doctor's own questions sit at the top, in their own category, and are not part of the shared
    // bank: another doctor never sees them.
    const own = doctorQuestionsAsItems(await readDoctorQuestions(uid(req), group));
    if (own.length > 0) plan.categories.unshift({ code: 'my_questions', title: 'আমার নিজের প্রশ্ন', questions: own });
    noStore(res).json(plan);
  }));

  // A doctor's own reusable questions, for the send screen and for the "save for later" option.
  router.get('/my-questions', requireUser, wrap(async (req, res) => {
    const group = typeof req.query.group === 'string' && req.query.group.trim() !== '' ? req.query.group.trim().slice(0, 40) : null;
    noStore(res).json({ items: await readDoctorQuestions(uid(req), group) });
  }));
  router.post('/my-questions', requireUser, smallJson, wrap(async (req, res) => {
    let saved;
    try {
      saved = await saveDoctorQuestion(uid(req), req.body ?? {});
    } catch (err) {
      if (err instanceof ZodError) {
        res.status(400).json({ error: 'INVALID_BODY', message: 'প্রশ্নের তথ্য সঠিক নয়',
          details: { fieldErrors: err.flatten().fieldErrors } });
        return;
      }
      throw err;
    }
    if (!saved) throw new CareError('NOT_DOCTOR', 'শুধু ডাক্তার নিজের প্রশ্ন সংরক্ষণ করতে পারেন');
    noStore(res).status(201).json(saved);
  }));
  router.delete('/my-questions/:id', requireUser, wrap(async (req, res) => {
    const removed = await deleteDoctorQuestion(uid(req), id(req, 'id'));
    if (!removed) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'প্রশ্নটি পাওয়া যায়নি' });
      return;
    }
    res.status(204).end();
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

  // The doctor's own saved medicines (free-typed, never the shared catalogue). Additive store (R1).
  router.get('/my-medicines', requireUser, wrap(async (req, res) => {
    noStore(res).json(await readDoctorMedicines(uid(req)));
  }));
  router.post('/my-medicines', requireUser, smallJson, wrap(async (req, res) => {
    let saved;
    try {
      saved = await saveDoctorMedicine(uid(req), req.body ?? {});
    } catch (err) {
      if (err instanceof ZodError) {
        res.status(400).json({ error: 'INVALID_BODY', message: 'ওষুধের তথ্য সঠিক নয়',
          details: { fieldErrors: err.flatten().fieldErrors } });
        return;
      }
      throw err;
    }
    if (!saved) throw new CareError('NOT_DOCTOR', 'শুধু ডাক্তার নিজের ওষুধ সংরক্ষণ করতে পারেন');
    noStore(res).status(201).json(saved);
  }));
  router.delete('/my-medicines/:id', requireUser, wrap(async (req, res) => {
    const removed = await deleteDoctorMedicine(uid(req), id(req, 'id'));
    if (!removed) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'ওষুধটি পাওয়া যায়নি' });
      return;
    }
    res.status(204).end();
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
  router.post('/service/:cid/species', requireUser, json, wrap(async (req, res) => {
    noStore(res).json(await deps.care.changeSpecies(id(req, 'cid'), uid(req), req.body ?? {}));
  }));
  router.post('/service/:cid/questionnaires', requireUser, json, wrap(async (req, res) => {
    noStore(res).status(201).json(await deps.care.sendQuestionnaire(id(req, 'cid'), uid(req), req.body ?? {}));
  }));

  router.get('/prescriptions/mine', requireUser, wrap(async (req, res) => {
    const cursor = typeof req.query.cursor === 'string' ? req.query.cursor : null;
    noStore(res).json(await deps.care.listMine(uid(req), cursor, Number(req.query.limit ?? 20) || 20));
  }));

  /**
   * The in-app scan behind the printed QR (R10). Post, so a token is never left in a URL, a proxy log
   * or a browser history entry.
   *
   * The body may carry `token` (read from the QR), `code` (the raw scanned string) or `serial` (typed
   * by hand when the camera is unavailable). Login is required and the caller is throttled per
   * account: the endpoint answers "is this sheet genuine and who issued it", never clinical content.
   */
  router.post('/prescriptions/verify', requireUser, smallJson, wrap(async (req, res) => {
    const body = (req.body ?? {}) as { token?: unknown; code?: unknown; serial?: unknown };
    const viewer = uid(req);
    const decision = verifyLimiter.take(viewer);
    if (!decision.allowed) {
      res.set('Retry-After', String(decision.retryAfterSeconds));
      res.status(429).json({ error: 'RATE_LIMITED', message: 'অনেকবার চেষ্টা করা হয়েছে। কিছুক্ষণ পরে আবার চেষ্টা করুন।' });
      return;
    }
    let token = typeof body.token === 'string' ? body.token : undefined;
    if (!token && typeof body.code === 'string') {
      const parsed = parseQrPayload(body.code);
      if (!parsed) {
        noStore(res).json({ valid: false, reason: 'MALFORMED' });
        return;
      }
      token = parsed;
    }
    noStore(res).json(await deps.care.verify(viewer, { token, serial: body.serial }));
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
