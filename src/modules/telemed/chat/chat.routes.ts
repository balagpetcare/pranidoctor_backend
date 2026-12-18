/**
 * Consultation chat HTTP API, mounted under /api/telemed. Business rules live in ChatService.
 */
import express, { type NextFunction, type Request, type Response, type Router } from 'express';

import { ChatError, type ChatService, type ChatMessage, type MessageType, type Reaction } from './chat-service.js';

/** Names and consultation states shown in the inbox. Optional so tests can omit it. */
export interface ChatDirectory {
  names(userIds: string[]): Promise<Record<string, string>>;
  statuses(consultationIds: string[]): Promise<Record<string, string>>;
  /** Profile photo URLs by user id (only users that have one). */
  avatars?(userIds: string[]): Promise<Record<string, string>>;
  /** ISO timestamp of each user's most recent activity (any authenticated request), for "online"/"last seen". */
  lastSeenAt?(userIds: string[]): Promise<Record<string, string>>;
  doctorProfileIds?(userIds: string[]): Promise<Record<string, string>>;
}

export type ChatRouterDeps = {
  chat: ChatService;
  directory?: ChatDirectory;
  callsConfigured?: boolean;
  authUserId: (req: Request) => string | null | Promise<string | null>;
};

const STATUS: Record<string, number> = {
  NOT_FOUND: 404,
  NOT_PARTICIPANT: 403,
  FILE_TOO_LARGE: 413,
  UNSUPPORTED_TYPE: 415,
  CHAT_CLOSED: 403,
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
    forwarded: m.forwarded,
    replyTo: m.replyTo ? { id: m.replyTo.id, mine: m.replyTo.senderUserId === viewerId, type: m.replyTo.type, text: m.replyTo.text } : null,
    createdAt: m.createdAt.toISOString(),
  };
}

/** Reactions grouped for display: per message, the emoji with a count and whether the viewer chose it. */
function reactionsView(list: Reaction[], viewerId: string) {
  const byMessage = new Map<string, Map<string, { count: number; mine: boolean }>>();
  for (const r of list) {
    const emojis = byMessage.get(r.messageId) ?? new Map<string, { count: number; mine: boolean }>();
    const cur = emojis.get(r.emoji) ?? { count: 0, mine: false };
    cur.count += 1;
    if (r.userId === viewerId) cur.mine = true;
    emojis.set(r.emoji, cur);
    byMessage.set(r.messageId, emojis);
  }
  return [...byMessage.entries()].map(([messageId, emojis]) => ({
    messageId,
    items: [...emojis.entries()].map(([emoji, v]) => ({ emoji, count: v.count, mine: v.mine })),
  }));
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

  // The signed-in user's conversations with the last message and unread count. Poll this for live alerts.
  router.get(
    '/chat/inbox',
    requireUser,
    wrap(async (req, res) => {
      const me = uid(req);
      const list = await deps.chat.inbox(me);
      const peers = list.map((s) => (s.conversation.patientUserId === me ? s.conversation.doctorUserId : s.conversation.patientUserId));
      const names = deps.directory ? await deps.directory.names([...new Set(peers)]) : {};
      const statuses = deps.directory ? await deps.directory.statuses(list.map((s) => s.conversation.consultationId)) : {};
      const avatars = deps.directory?.avatars ? await deps.directory.avatars([...new Set(peers)]) : {};
      // One batched lookup for the whole inbox (not one query per row), so this stays cheap even with
      // a large number of conversations/patients online at once.
      const lastSeen = deps.directory?.lastSeenAt ? await deps.directory.lastSeenAt([...new Set(peers)]) : {};
      const doctorProfiles = deps.directory?.doctorProfileIds ? await deps.directory.doctorProfileIds([...new Set(peers)]) : {};
      res.set('Cache-Control', 'no-store').json({
        conversations: list.map((s, i) => {
          const c = s.conversation;
          const peerUserId = peers[i]!;
          return {
            conversationId: c.id,
            consultationId: c.consultationId,
            peerUserId,
            peerDoctorProfileId: doctorProfiles[peerUserId] ?? null,
            peerRole: c.patientUserId === me ? 'DOCTOR' : 'PATIENT',
            peerName: names[peerUserId] ?? null,
            peerAvatarUrl: avatars[peerUserId] ?? null,
            peerLastSeenAt: lastSeen[peerUserId] ?? null,
            consultationStatus: statuses[c.consultationId] ?? null,
            lastSeq: c.lastSeq,
            unread: s.unread,
            lastMessage: s.lastMessage
              ? {
                  type: s.lastMessage.type,
                  text: s.lastMessage.text,
                  mine: s.lastMessage.senderUserId === me,
                  createdAt: s.lastMessage.createdAt.toISOString(),
                }
              : null,
          };
        }),
      });
    }),
  );

  // The conversation for a consultation (created on first use).
  router.get(
    '/chat/consultations/:consultationId/conversation',
    requireUser,
    wrap(async (req, res) => {
      const me = uid(req);
      const c = await deps.chat.conversationFor(String(req.params.consultationId), me);
      const peerUserId = c.patientUserId === me ? c.doctorUserId : c.patientUserId;
      const names = deps.directory ? await deps.directory.names([peerUserId]) : {};
      const avatars = deps.directory?.avatars ? await deps.directory.avatars([peerUserId]) : {};
      const lastSeen = deps.directory?.lastSeenAt ? await deps.directory.lastSeenAt([peerUserId]) : {};
      const access = await deps.chat.access(c.id, me);
      res.json({
        id: c.id,
        consultationId: c.consultationId,
        lastSeq: c.lastSeq,
        readUpTo: c.readUpTo,
        ...access,
        callsConfigured: deps.callsConfigured ?? true,
        peer: {
          userId: peerUserId,
          role: c.patientUserId === me ? 'DOCTOR' : 'PATIENT',
          name: names[peerUserId] ?? null,
          avatarUrl: avatars[peerUserId] ?? null,
          lastSeenAt: lastSeen[peerUserId] ?? null,
        },
      });
    }),
  );

  // Messages newer than `after` (sequence number). Poll with the last seq you have.
  router.get(
    '/chat/conversations/:id/messages',
    requireUser,
    wrap(async (req, res) => {
      const after = Number(req.query.after ?? 0);
      const limit = Number(req.query.limit ?? 50);
      // `before` (a seq, 0 = from the end) asks for the newest page below it instead of messages after `after`.
      const beforeRaw = req.query.before === undefined ? undefined : Number(req.query.before);
      const before = beforeRaw !== undefined && Number.isFinite(beforeRaw) ? beforeRaw : undefined;
      const list = await deps.chat.listMessages(String(req.params.id), uid(req), Number.isFinite(after) ? after : 0, Number.isFinite(limit) ? limit : 50, before);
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
      if (!['TEXT', 'IMAGE', 'VIDEO', 'FILE'].includes(type)) { // CALL entries are written by the server only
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
        replyToId: typeof b.replyToId === 'string' && b.replyToId ? b.replyToId : undefined,
      });
      res.status(201).json(messageView(m, uid(req)));
    }),
  );

  // Forward a message into another conversation of the same user. Body: { toConversationId, clientMsgId }
  router.post(
    '/chat/messages/:id/forward',
    requireUser,
    express.json(),
    wrap(async (req, res) => {
      const b = req.body ?? {};
      if (typeof b.toConversationId !== 'string' || typeof b.clientMsgId !== 'string') {
        res.status(400).json({ error: 'INVALID_BODY', message: 'toConversationId and clientMsgId are required' });
        return;
      }
      const m = await deps.chat.forwardMessage({
        messageId: String(req.params.id),
        toConversationId: b.toConversationId,
        userId: uid(req),
        clientMsgId: b.clientMsgId,
      });
      res.status(201).json(messageView(m, uid(req)));
    }),
  );

  // Set the caller's reaction to a message. Body: { emoji: string | null }. The same emoji again removes it.
  router.put(
    '/chat/messages/:id/reaction',
    requireUser,
    express.json(),
    wrap(async (req, res) => {
      const emoji = req.body?.emoji;
      if (emoji !== null && typeof emoji !== 'string') {
        res.status(400).json({ error: 'INVALID_BODY', message: 'emoji must be a string or null' });
        return;
      }
      const list = await deps.chat.react({ messageId: String(req.params.id), userId: uid(req), emoji });
      res.json({ reactions: reactionsView(list, uid(req)) });
    }),
  );

  // Every reaction in a conversation. Poll next to the messages.
  router.get(
    '/chat/conversations/:id/reactions',
    requireUser,
    wrap(async (req, res) => {
      const minSeq = Number(req.query.minSeq ?? 0);
      const list = await deps.chat.listReactions(String(req.params.id), uid(req), Number.isFinite(minSeq) ? minSeq : 0);
      res.set('Cache-Control', 'no-store').json({ reactions: reactionsView(list, uid(req)) });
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
        .set('X-Content-Type-Options', 'nosniff')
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
