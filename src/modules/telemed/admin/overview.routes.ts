import express, { type Router } from 'express';
import { requireAdminApiActor } from '../../../legacy/web/lib/admin-auth/api-guard.js';
import { getPrisma } from '../../../shared/database/prisma.js';

/** Aggregate operational counts only. No conversation content or participant identities. */
export function createTelemedOverviewRouter(): Router {
  const router = express.Router();
  router.get('/admin/overview', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      const headers = new Headers();
      for (const [key, value] of Object.entries(req.headers)) {
        if (value !== undefined) headers.set(key, Array.isArray(value) ? value.join(', ') : value);
      }
      const auth = await requireAdminApiActor(new Request('http://compat.internal/admin/telemed', { headers }));
      if (!auth.ok) {
        res.status(auth.response.status).json({ error: 'ADMIN_ACCESS_REQUIRED' });
        return;
      }
      if (auth.actor.role !== 'ADMIN' && auth.actor.role !== 'SUPER_ADMIN') {
        res.status(403).json({ error: 'FORBIDDEN' });
        return;
      }
      const db = getPrisma();
      const [consultations, calls, payments, earnings] = await Promise.all([
        db.telemedConsultation.groupBy({ by: ['status'], _count: { _all: true } }),
        db.telemedVideoCall.groupBy({ by: ['status'], _count: { _all: true } }),
        db.telemedPayment.groupBy({ by: ['status'], _count: { _all: true } }),
        db.telemedDoctorEarning.groupBy({ by: ['status'], _count: { _all: true } }),
      ]);
      const counts = (rows: { status: string; _count: { _all: number } }[]) =>
        Object.fromEntries(rows.map((row) => [row.status, row._count._all]));
      res.json({ consultations: counts(consultations), calls: counts(calls), payments: counts(payments), earnings: counts(earnings), generatedAt: new Date().toISOString() });
    } catch {
      res.status(500).json({ error: 'OVERVIEW_UNAVAILABLE' });
    }
  });
  return router;
}
