import express, { type Request, type Router } from 'express';
import { getPrisma } from '../../../shared/database/prisma.js';
import { isFreeZoneConsultation } from '../../free-zone/live/live.telemed.js';

/** A review is stored in the existing review table and enters its moderation queue. */
export function createConsultationReviewRouter(auth: (req: Request) => Promise<string | null>): Router {
  const router = express.Router();
  const path = '/chat/consultations/:id/review';
  router.use(path, express.json());
  const handle = (submit: boolean) => async (req: Request, res: express.Response) => {
    try {
      res.set('Cache-Control', 'no-store');
      const user = await auth(req);
      if (!user) { res.status(401).json({ error: 'UNAUTHENTICATED' }); return; }
      const id = String(req.params.id);
      const db = getPrisma();
      const consultation = await db.telemedConsultation.findFirst({
        where: { id, patientUserId: user, completedAt: { not: null }, status: { in: ['COMPLETED', 'SETTLEMENT_ELIGIBLE', 'SETTLED'] } },
        select: { doctorUserId: true },
      });
      if (!consultation) { res.status(404).json({ error: 'COMPLETED_CONSULTATION_NOT_FOUND' }); return; }
      // FREE ZONE LIVE: a Free Zone treatment is rated in the Free Zone (weighted), never twice.
      if (await isFreeZoneConsultation(id)) { res.status(409).json({ error: 'FREE_ZONE_REVIEW_IN_FREE_ZONE' }); return; }
      const [customer, doctor] = await Promise.all([
        db.customerProfile.findUnique({ where: { userId: user }, select: { id: true } }),
        db.doctorProfile.findUnique({ where: { userId: consultation.doctorUserId }, select: { id: true } }),
      ]);
      if (!customer || !doctor) { res.status(409).json({ error: 'PROFILE_UNAVAILABLE' }); return; }
      // The existing Review model has no telemedicine foreign key. This stable ID prevents duplicate reviews.
      const reviewId = 'telemed_review_' + id;
      const existing = await db.review.findUnique({ where: { id: reviewId }, select: { customerId: true, doctorId: true, rating: true, status: true } });
      if (existing && (existing.customerId !== customer.id || existing.doctorId !== doctor.id)) {
        res.status(409).json({ error: 'REVIEW_CONFLICT' }); return;
      }
      if (!submit) { res.json({ review: existing ? { rating: existing.rating, status: existing.status } : null }); return; }
      const rating = req.body?.rating;
      const comment = typeof req.body?.comment === 'string' ? req.body.comment.trim() : '';
      if (!Number.isInteger(rating) || rating < 1 || rating > 5 || comment.length > 1000 ||
          (req.body?.comment != null && typeof req.body.comment !== 'string')) {
        res.status(422).json({ error: 'INVALID_REVIEW' }); return;
      }
      if (existing) { res.status(409).json({ error: 'REVIEW_ALREADY_SUBMITTED', status: existing.status }); return; }
      try {
        const review = await db.review.create({ data: { id: reviewId, customerId: customer.id, doctorId: doctor.id,
          rating, comment: comment || null, status: 'PENDING' }, select: { rating: true, status: true } });
        res.status(201).json({ review });
      } catch (error) {
        if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002') {
          res.status(409).json({ error: 'REVIEW_ALREADY_SUBMITTED' }); return;
        }
        throw error;
      }
    } catch {
      res.status(500).json({ error: 'REVIEW_UNAVAILABLE' });
    }
  };
  router.get(path, handle(false));
  router.post(path, handle(true));
  return router;
}
