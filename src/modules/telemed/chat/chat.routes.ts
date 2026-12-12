/**
 * Consultation chat HTTP API, mounted under /api/telemed. Business rules live in ChatService.
 */
import express, { type NextFunction, type Request, type Response, type Router } from 'express';

import { ChatError, type ChatService, type ChatMessage, type MessageType } from './chat-service.js';

export type ChatRouterDeps = {
  chat: ChatService;
  authUserId: (req: Request) => string | null | Promise<string | null>;
};

const STATUS: Record<string, number> = {
  NOT_FOUND: 404,
  NOT_PARTICIPANT: 403,
  FILE_TOO_LARGE: 413,
  UNSUPPORTED_TYPE: 415,
};

function messageView(m: ChatMessage, viewerId: string) {
  return {
    id: m.id,
    mine: m.senderUserId === viewerId,
    seq: m.seq,
    senderUserId: m.senderUserId,
    type: m.type,
    text: m.text,
    attachmentId: m.attachmentId,
    clientMsgId: m.clientMsgId,
    createdAt: m.createdAt.toISOString(),
  };
}

export function createChatRouter(deps: ChatRouterDeps): Router {
  const router = express.Router();
  const uid = (req: Request) => (req as Request & { telemedUserId: string }).telemedUserId;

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

  const wrap = (fn: (req: Request, res: Response) => Promise<void>) => (req: Request, res: Response) =>
    fn(req, res).catch((err: unknown) => {
      if (err instanceof ChatError) {
        res.status(STATUS[err.code] ?? 400).json({ error: err.code, message: err.message });
        return;
      }
      res.status(500).json({ error: 'INTERNAL', message: 'Unexpected error' });
    });

  // The conversation for a consultation (created on first use).
  router.get(
    '/chat/consultations/:consultationId/conversation',
    requireUser,
    wrap(async (req, res) => {
      const c = await deps.chat.conversationFor(String(req.params.consultationId), uid(req));
      res.json({ id: c.id, consultationId: c.consultationId, lastSeq: c.lastSeq, readUpTo: c.readUpTo });
    }),
  );

  // Messages newer than `after` (sequence number). Poll with the last seq you have.
  router.get(
    '/chat/conversations/:id/messages',
    requireUser,
    wrap(async (req, res) => {
      const after = Number(req.query.after ?? 0);
      const limit = Number(req.query.limit ?? 50);
      const list = await deps.chat.listMessages(String(req.params.id), uid(req), Number.isFinite(after) ? after : 0, Number.isFinite(limit) ? limit : 50);
      res.set('Cache-Control', 'no-store').json({ messages: list.map((m) => messageView(m, uid(req))) });
    }),
  );

  // Send. Body: { clientMsgId, type: TEXT|IMAGE|VIDEO|FILE, text?, attachmentId? }
  router.post(
    '/chat/conversations/:id/messages',
    requireUser,
    express.json(),
    wrap(async (req, res) => {
      const b = req.body ?? {};
      const type = b.type as MessageType;
      if (!['TEXT', 'IMAGE', 'VIDEO', 'FILE'].includes(type)) {
        res.status(400).json({ error: 'INVALID_BODY', message: 'type must be TEXT, IMAGE, VIDEO or FILE' });
        return;
      }
      const m = await deps.chat.sendMessage({
        conversationId: String(req.params.id),
        userId: uid(req),
        clientMsgId: String(b.clientMsgId ?? ''),
        type,
        text: typeof b.text === 'string' ? b.text : undefined,
        attachmentId: typeof b.attachmentId === 'string' ? b.attachmentId : undefined,
      });
      res.status(201).json(messageView(m, uid(req)));
    }),
  );

  // Upload a file for later sending. Body: { fileName, mimeType, dataBase64 }
  router.post(
    '/chat/conversations/:id/attachments',
    requireUser,
    express.json(),
    wrap(async (req, res) => {
      const b = req.body ?? {};
      if (typeof b.dataBase64 !== 'string' || typeof b.mimeType !== 'string') {
        res.status(400).json({ error: 'INVALID_BODY', message: 'mimeType and dataBase64 are required' });
        return;
      }
      const a = await deps.chat.saveAttachment({
        conversationId: String(req.params.id),
        userId: uid(req),
        fileName: String(b.fileName ?? 'file'),
        mimeType: b.mimeType,
        dataBase64: b.dataBase64,
      });
      res.status(201).json({ id: a.id, type: a.type, mimeType: a.mimeType, fileName: a.fileName, sizeBytes: a.sizeBytes });
    }),
  );

  // Download a file. Participants only.
  router.get(
    '/chat/attachments/:id',
    requireUser,
    wrap(async (req, res) => {
      const f = await deps.chat.readAttachment(String(req.params.id), uid(req));
      res
        .set('Cache-Control', 'private, no-store')
        .type(f.mimeType)
        .set('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(f.fileName)}`)
        .send(f.bytes);
    }),
  );

  // Mark read up to a sequence number. Body: { upToSeq }
  router.post(
    '/chat/conversations/:id/read',
    requireUser,
    express.json(),
    wrap(async (req, res) => {
      const upTo = Number(req.body?.upToSeq);
      if (!Number.isFinite(upTo) || upTo < 0) {
        res.status(400).json({ error: 'INVALID_BODY', message: 'upToSeq must be a number' });
        return;
      }
      const c = await deps.chat.markRead(String(req.params.id), uid(req), upTo);
      res.json({ readUpTo: c.readUpTo });
    }),
  );

  return router;
}
