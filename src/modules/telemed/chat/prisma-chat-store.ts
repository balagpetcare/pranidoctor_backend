/**
 * Prisma-backed chat store. Same contract as InMemoryChatStore; used by the server.
 * Sequence numbers are allocated inside a transaction so they stay unique per conversation.
 */
import { getPrisma } from '../../../shared/database/prisma.js';
import type { Attachment, ChatMessage, ChatStore, Conversation, ConversationSummary, MessageType, Reaction } from './chat-service.js';

type ConvRow = {
  id: string;
  serviceRequestId: string;
  patientUserId: string;
  doctorUserId: string;
  lastSeq: number;
  reads: { userId: string; upToSeq: number }[];
};
type MsgRow = {
  id: string;
  conversationId: string;
  seq: number;
  senderUserId: string;
  type: string;
  text: string | null;
  attachmentId: string | null;
  clientMsgId: string;
  replyToId: string | null;
  forwarded: boolean;
  createdAt: Date;
};
type AttRow = {
  id: string;
  conversationId: string;
  uploaderUserId: string;
  type: string;
  mimeType: string;
  fileName: string;
  sizeBytes: number;
  storagePath: string;
};

const WITH_READS = { reads: true } as const;

function toConversation(r: ConvRow): Conversation {
  const readUpTo: Record<string, number> = {};
  for (const rd of r.reads) readUpTo[rd.userId] = rd.upToSeq;
  return {
    id: r.id,
    consultationId: r.serviceRequestId,
    patientUserId: r.patientUserId,
    doctorUserId: r.doctorUserId,
    lastSeq: r.lastSeq,
    readUpTo,
  };
}

function toMessage(r: MsgRow): ChatMessage {
  return {
    id: r.id,
    conversationId: r.conversationId,
    seq: r.seq,
    senderUserId: r.senderUserId,
    type: r.type as MessageType,
    text: r.text,
    attachmentId: r.attachmentId,
    clientMsgId: r.clientMsgId,
    replyToId: r.replyToId,
    forwarded: r.forwarded,
    createdAt: r.createdAt,
  };
}

function toAttachment(r: AttRow): Attachment {
  return {
    id: r.id,
    conversationId: r.conversationId,
    uploaderUserId: r.uploaderUserId,
    type: r.type as MessageType,
    mimeType: r.mimeType,
    fileName: r.fileName,
    sizeBytes: r.sizeBytes,
    path: r.storagePath,
  };
}

export class PrismaChatStore implements ChatStore {
  async listConversationsForUser(userId: string, limit: number): Promise<ConversationSummary[]> {
    const prisma = getPrisma();
    const rows = await prisma.telemedConversation.findMany({
      where: { OR: [{ patientUserId: userId }, { doctorUserId: userId }] },
      include: WITH_READS,
      orderBy: { updatedAt: 'desc' },
      take: limit,
    });
    // One query for every last message (instead of one per conversation) keeps the inbox cheap under load.
    const withMessages = rows.filter((r) => r.lastSeq > 0);
    const lastMessages =
      withMessages.length === 0
        ? []
        : await prisma.telemedMessage.findMany({ where: { OR: withMessages.map((r) => ({ conversationId: r.id, seq: r.lastSeq })) } });
    const lastByConversation = new Map(lastMessages.map((m) => [m.conversationId, m]));
    return Promise.all(
      rows.map(async (r) => {
        const conversation = toConversation(r);
        const last = lastByConversation.get(r.id) ?? null;
        const unread = await prisma.telemedMessage.count({
          where: { conversationId: r.id, senderUserId: { not: userId }, seq: { gt: conversation.readUpTo[userId] ?? 0 } },
        });
        return { conversation, lastMessage: last ? toMessage(last) : null, unread };
      }),
    );
  }

  async getConversationByConsultation(consultationId: string) {
    const row = await getPrisma().telemedConversation.findUnique({
      where: { serviceRequestId: consultationId },
      include: WITH_READS,
    });
    return row ? toConversation(row) : null;
  }

  async saveConversation(c: Conversation) {
    const prisma = getPrisma();
    await prisma.telemedConversation.upsert({
      where: { serviceRequestId: c.consultationId },
      create: {
        id: c.id,
        serviceRequestId: c.consultationId,
        patientUserId: c.patientUserId,
        doctorUserId: c.doctorUserId,
        lastSeq: c.lastSeq,
      },
      update: { lastSeq: c.lastSeq },
    });
    for (const [userId, upToSeq] of Object.entries(c.readUpTo)) {
      await prisma.telemedConversationRead.upsert({
        where: { conversationId_userId: { conversationId: c.id, userId } },
        create: { conversationId: c.id, userId, upToSeq },
        update: { upToSeq },
      });
    }
  }

  async getConversation(id: string) {
    const row = await getPrisma().telemedConversation.findUnique({ where: { id }, include: WITH_READS });
    return row ? toConversation(row) : null;
  }

  async listMessages(conversationId: string, afterSeq: number, limit: number, before?: number) {
    if (before !== undefined) {
      // Older page: the newest `limit` rows below `before` (0 = from the end), handed back oldest first.
      const older = await getPrisma().telemedMessage.findMany({
        where: { conversationId, ...(before > 0 ? { seq: { lt: before } } : {}) },
        orderBy: { seq: 'desc' },
        take: limit,
      });
      return older.reverse().map(toMessage);
    }
    const rows = await getPrisma().telemedMessage.findMany({
      where: { conversationId, seq: { gt: afterSeq } },
      orderBy: { seq: 'asc' },
      take: limit,
    });
    return rows.map(toMessage);
  }

  async findByClientId(senderUserId: string, clientMsgId: string) {
    const row = await getPrisma().telemedMessage.findUnique({
      where: { senderUserId_clientMsgId: { senderUserId, clientMsgId } },
    });
    return row ? toMessage(row) : null;
  }

  async appendMessage(m: Omit<ChatMessage, 'seq' | 'replyTo'>, conversation: Conversation) {
    const prisma = getPrisma();
    return prisma.$transaction(async (tx) => {
      const bumped = await tx.telemedConversation.update({
        where: { id: conversation.id },
        data: { lastSeq: { increment: 1 } },
      });
      conversation.lastSeq = bumped.lastSeq;
      const row = await tx.telemedMessage.create({
        data: {
          id: m.id,
          conversationId: m.conversationId,
          seq: bumped.lastSeq,
          senderUserId: m.senderUserId,
          type: m.type,
          text: m.text,
          attachmentId: m.attachmentId,
          clientMsgId: m.clientMsgId,
          replyToId: m.replyToId,
          forwarded: m.forwarded,
          createdAt: m.createdAt,
        },
      });
      return toMessage(row);
    });
  }

  async getMessage(id: string) {
    const row = await getPrisma().telemedMessage.findUnique({ where: { id } });
    return row ? toMessage(row) : null;
  }

  async getMessagesByIds(ids: string[]) {
    if (ids.length === 0) return [];
    const rows = await getPrisma().telemedMessage.findMany({ where: { id: { in: ids } } });
    return rows.map(toMessage);
  }

  async setReaction(messageId: string, userId: string, emoji: string | null) {
    const prisma = getPrisma();
    if (emoji === null) {
      await prisma.telemedMessageReaction.deleteMany({ where: { messageId, userId } });
      return;
    }
    await prisma.telemedMessageReaction.upsert({
      where: { messageId_userId: { messageId, userId } },
      create: { messageId, userId, emoji },
      update: { emoji },
    });
  }

  async listReactions(conversationId: string, minSeq = 0): Promise<Reaction[]> {
    const rows = await getPrisma().telemedMessageReaction.findMany({
      where: { message: { conversationId, ...(minSeq > 0 ? { seq: { gte: minSeq } } : {}) } },
      select: { messageId: true, userId: true, emoji: true },
    });
    return rows;
  }

  async saveAttachment(a: Attachment) {
    await getPrisma().telemedAttachment.create({
      data: {
        id: a.id,
        conversationId: a.conversationId,
        uploaderUserId: a.uploaderUserId,
        type: a.type,
        mimeType: a.mimeType,
        fileName: a.fileName,
        sizeBytes: a.sizeBytes,
        storagePath: a.path,
      },
    });
  }

  async getAttachment(id: string) {
    const row = await getPrisma().telemedAttachment.findUnique({ where: { id } });
    return row ? toAttachment(row) : null;
  }
}
