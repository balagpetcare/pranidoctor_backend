import { createHash, randomUUID } from 'node:crypto';
import express, { type Request, type Router } from 'express';
import { getPrisma } from '../../../shared/database/prisma.js';
import type { ConsultationRef } from '../calls/call-service.js';

export function directPairKey(a: string, b: string): string {
  return createHash('sha256').update(JSON.stringify([a, b].sort())).digest('hex');
}

export async function directBlocked(a: string, b: string): Promise<boolean> {
  const block = await getPrisma().chatBlock.findFirst({
    where: {
      OR: [{ blockerUserId: a, blockedUserId: b }, { blockerUserId: b, blockedUserId: a }],
      AND: [{ OR: [{ blockedUntil: null }, { blockedUntil: { gt: new Date() } }] }],
    },
    select: { id: true },
  });
  return !!block;
}

export class DirectConsultationLookup {
  async get(id: string): Promise<ConsultationRef | null> {
    if (!id.startsWith('dm_')) return null;
    const row = await getPrisma().telemedDirectThread.findUnique({ where: { id } });
    if (!row || row.status !== 'ACCEPTED' || await directBlocked(row.requesterUserId, row.recipientUserId)) return null;
    return { id: row.id, status: 'IN_PROGRESS', patientUserId: row.requesterUserId, doctorUserId: row.recipientUserId };
  }
}

export function createDirectRouter(deps: {
  auth: (req: Request) => Promise<string | null>;
  names: (ids: string[]) => Promise<Record<string, string>>;
  notify: (userId: string, threadId: string) => Promise<void>;
}): Router {
  const router = express.Router();
  router.use('/direct', async (req, res, next) => {
    try {
      const userId = await deps.auth(req);
      if (!userId) { res.status(401).json({ error: 'UNAUTHENTICATED' }); return; }
      (req as Request & { directUserId: string }).directUserId = userId;
      res.set('Cache-Control', 'no-store');
      next();
    } catch { res.status(500).json({ error: 'INTERNAL' }); }
  });
  const uid = (req: Request) => (req as Request & { directUserId: string }).directUserId;
  router.get('/direct/threads', async (req, res) => {
    try {
      const me = uid(req);
      const rows = await getPrisma().telemedDirectThread.findMany({
        where: { OR: [{ requesterUserId: me }, { recipientUserId: me }], status: { in: ['PENDING', 'ACCEPTED'] } },
        orderBy: { updatedAt: 'desc' }, take: 100,
      });
      const visible = [];
      for (const row of rows) {
        const peer = row.requesterUserId === me ? row.recipientUserId : row.requesterUserId;
        if (!await directBlocked(me, peer)) visible.push({ ...row, peer });
      }
      const names = await deps.names(visible.map(r => r.peer));
      res.json({ threads: visible.map(r => ({ id: r.id, status: r.status, incoming: r.recipientUserId === me,
        peerUserId: r.peer, peerName: names[r.peer] ?? null })) });
    } catch { res.status(500).json({ error: 'INTERNAL' }); }
  });
  router.post('/direct/requests', express.json({ limit: '2kb' }), async (req, res) => {
    try {
      const me = uid(req);
      const peer = req.body?.userId;
      if (typeof peer !== 'string' || peer.length > 100 || peer === me) {
        res.status(400).json({ error: 'INVALID_USER' }); return;
      }
      const user = await getPrisma().user.findFirst({ where: { id: peer, status: 'ACTIVE', role: { in: ['CUSTOMER', 'DOCTOR'] } }, select: { id: true } });
      if (!user || await directBlocked(me, peer)) { res.status(404).json({ error: 'UNAVAILABLE' }); return; }
      const count = await getPrisma().telemedDirectThread.count({ where: { requesterUserId: me, createdAt: { gt: new Date(Date.now() - 86400000) } } });
      if (count >= 20) { res.status(429).json({ error: 'RATE_LIMITED' }); return; }
      const row = await getPrisma().telemedDirectThread.create({
        data: { id: 'dm_' + randomUUID().replace(/-/g, ''), pairKey: directPairKey(me, peer),
          requesterUserId: me, recipientUserId: peer },
      });
      try { await deps.notify(peer, row.id); } catch { /* Inbox remains available. */ }
      res.status(201).json({ id: row.id, status: row.status });
    } catch (err) {
      if (typeof err === 'object' && err && 'code' in err && err.code === 'P2002') {
        res.status(409).json({ error: 'REQUEST_EXISTS' }); return;
      }
      res.status(500).json({ error: 'INTERNAL' });
    }
  });
  router.post('/direct/threads/:id/respond', express.json({ limit: '2kb' }), async (req, res) => {
    try {
      if (typeof req.body?.accept !== 'boolean') { res.status(400).json({ error: 'INVALID_BODY' }); return; }
      const row = await getPrisma().telemedDirectThread.findUnique({ where: { id: String(req.params.id) } });
      if (!row || row.recipientUserId !== uid(req)) { res.status(403).json({ error: 'FORBIDDEN' }); return; }
      if (await directBlocked(row.requesterUserId, row.recipientUserId)) { res.status(403).json({ error: 'BLOCKED' }); return; }
      const status = req.body.accept ? 'ACCEPTED' : 'REJECTED';
      const changed = await getPrisma().telemedDirectThread.updateMany({ where: { id: row.id, status: 'PENDING' }, data: { status } });
      if (!changed.count) { res.status(409).json({ error: 'ALREADY_RESPONDED' }); return; }
      res.json({ id: row.id, status });
    } catch { res.status(500).json({ error: 'INTERNAL' }); }
  });
  return router;
}
