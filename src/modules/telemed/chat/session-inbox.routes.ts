import express, { type Request, type Router } from 'express';
import { getPrisma } from '../../../shared/database/prisma.js';
import type { ChatDirectory } from './chat.routes.js';

const PAGE_SIZE = 30;

/** Paginated treatment history, including paid sessions without an existing chat. */
export function createSessionInboxRouter(auth: (req: Request) => Promise<string | null>, directory: ChatDirectory): Router {
  const router = express.Router();
  router.get('/chat/sessions', async (req, res) => {
    try {
      res.set('Cache-Control', 'no-store');
      const user = await auth(req);
      if (!user) { res.status(401).json({ error: 'UNAUTHENTICATED' }); return; }
      let cursor: { at: Date; id: string } | undefined;
      if (req.query.cursor !== undefined) {
        try {
          const raw: unknown = JSON.parse(Buffer.from(String(req.query.cursor), 'base64url').toString('utf8'));
          if (!raw || typeof raw !== 'object' || !('at' in raw) || !('id' in raw) ||
              typeof raw.at !== 'string' || typeof raw.id !== 'string' || !raw.id || raw.id.length > 200) throw new Error();
          const at = new Date(raw.at);
          if (!Number.isFinite(at.getTime())) throw new Error();
          cursor = { at, id: raw.id };
        } catch { res.status(400).json({ error: 'INVALID_CURSOR' }); return; }
      }
      const db = getPrisma();
      const rows = await db.telemedConsultation.findMany({
        where: {
          AND: [
            { OR: [{ patientUserId: user }, { doctorUserId: user }] },
            { status: { in: ['IN_PROGRESS', 'SCHEDULED', 'COMPLETED', 'SETTLEMENT_ELIGIBLE', 'SETTLED'] } },
            ...(cursor ? [{ OR: [{ createdAt: { lt: cursor.at } }, { createdAt: cursor.at, id: { lt: cursor.id } }] }] : []),
          ],
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: PAGE_SIZE + 1,
        select: { id: true, patientUserId: true, doctorUserId: true, status: true, createdAt: true, scheduledStart: true },
      });
      const page = rows.slice(0, PAGE_SIZE);
      const peers = [...new Set(page.map(c => c.patientUserId === user ? c.doctorUserId : c.patientUserId))];
      const [names, profiles, avatars, conversations] = await Promise.all([
        directory.names(peers),
        directory.doctorProfileIds ? directory.doctorProfileIds(peers) : Promise.resolve({} as Record<string, string>),
        directory.avatars ? directory.avatars(peers) : Promise.resolve({} as Record<string, string>),
        db.telemedConversation.findMany({ where: { serviceRequestId: { in: page.map(c => c.id) },
          OR: [{ patientUserId: user }, { doctorUserId: user }] },
          select: { id: true, serviceRequestId: true, lastSeq: true, reads: { where: { userId: user }, select: { upToSeq: true } } } }),
      ]);
      const last = await db.telemedMessage.findMany({ where: { OR: conversations.filter(c => c.lastSeq > 0)
        .map(c => ({ conversationId: c.id, seq: c.lastSeq })) },
        select: { conversationId: true, type: true, text: true, senderUserId: true, createdAt: true } });
      const lastById = new Map(last.map(m => [m.conversationId, m]));
      const bySession = new Map(conversations.map(c => [c.serviceRequestId, c]));
      const unread = new Map(await Promise.all(conversations.map(async c => [c.id, await db.telemedMessage.count({
        where: { conversationId: c.id, senderUserId: { not: user }, seq: { gt: c.reads[0]?.upToSeq ?? 0 } },
      })] as const)));
      const end = page.at(-1);
      const nextCursor = rows.length > PAGE_SIZE && end
        ? Buffer.from(JSON.stringify({ at: end.createdAt.toISOString(), id: end.id })).toString('base64url') : null;
      res.json({ sessions: page.map(c => {
        const peer = c.patientUserId === user ? c.doctorUserId : c.patientUserId;
        const conversation = bySession.get(c.id);
        const message = conversation ? lastById.get(conversation.id) : undefined;
        return {
          consultationId: c.id, consultationStatus: c.status, peerName: names[peer] ?? null,
          peerDoctorProfileId: profiles[peer] ?? null, peerAvatarUrl: avatars[peer] ?? null,
          sessionDate: (c.scheduledStart ?? c.createdAt).toISOString(),
          conversationId: conversation?.id ?? null, unread: conversation ? unread.get(conversation.id) ?? 0 : 0,
          lastMessage: message ? { type: message.type, text: message.text, mine: message.senderUserId === user,
            createdAt: message.createdAt.toISOString() } : null,
        };
      }), nextCursor });
    } catch { res.status(500).json({ error: 'SESSION_HISTORY_UNAVAILABLE' }); }
  });
  return router;
}
