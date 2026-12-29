/**
 * Consultation chat between the patient and the doctor of one consultation.
 * Messages are ordered by a per-conversation sequence number. Sending is idempotent per (sender, clientMsgId).
 * Files are stored on disk; only participants can read them.
 */
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';

import type { ConsultationLookup } from '../calls/calls.routes.js';

/** RX = prescription card, FORM = doctor's question form. Both are created by the server only. */
export type MessageType = 'TEXT' | 'IMAGE' | 'VIDEO' | 'FILE' | 'CALL' | 'RX' | 'FORM';

const SERVER_ONLY_TYPES: readonly MessageType[] = ['CALL', 'RX', 'FORM'];

/** Emoji a person may react with. Anything else is refused so the table cannot fill with arbitrary text. */
export const REACTION_EMOJIS = ['👍', '❤️', '😂', '😮', '😢', '🙏'] as const;

/** Short view of the message a reply answers. */
export type ReplyPreview = { id: string; senderUserId: string; type: MessageType; text: string | null };

export type Reaction = { messageId: string; userId: string; emoji: string };

/** Chat photos are stored as JPEG, at most this many pixels on the long side. Saves server disk space. */
export const IMAGE_MAX_SIDE = 1600;
export const IMAGE_JPEG_QUALITY = 72;

/** Shrinks a photo (resize, JPEG, no metadata). Returns null when it cannot be read or would not get smaller. */
export async function compressImage(input: Buffer): Promise<Buffer | null> {
  try {
    const out = await sharp(input, { failOn: 'none' })
      .rotate() // honour the camera orientation, then drop the metadata
      .resize({ width: IMAGE_MAX_SIDE, height: IMAGE_MAX_SIDE, fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#ffffff' })
      .jpeg({ quality: IMAGE_JPEG_QUALITY, mozjpeg: true })
      .toBuffer();
    return out.length < input.length ? out : null;
  } catch {
    return null;
  }
}

export const MAX_FILE_BYTES = 7 * 1024 * 1024; // base64 adds ~33%; stays under the 10 MB JSON limit
const MIME_TYPES: Record<string, MessageType> = {
  'image/jpeg': 'IMAGE',
  'image/png': 'IMAGE',
  'image/webp': 'IMAGE',
  'video/mp4': 'VIDEO',
  'application/pdf': 'FILE',
};

/** Check the file signature before storing or serving user-controlled bytes. */
function matchesMime(bytes: Buffer, mime: string): boolean {
  switch (mime) {
    case 'image/jpeg': return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    case 'image/png': return bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    case 'image/webp': return bytes.length >= 12 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP';
    case 'video/mp4': return bytes.length >= 12 && bytes.toString('ascii', 4, 8) === 'ftyp';
    case 'application/pdf': return bytes.toString('ascii', 0, 5) === '%PDF-';
    default: return false;
  }
}

export class ChatError extends Error {
  constructor(public readonly code: string, message: string) {
    super(message);
    this.name = 'ChatError';
  }
}

export type ChatMessage = {
  id: string;
  conversationId: string;
  seq: number;
  senderUserId: string;
  type: MessageType;
  text: string | null;
  attachmentId: string | null;
  clientMsgId: string;
  replyToId: string | null;
  forwarded: boolean;
  createdAt: Date;
  /** Filled in by the service when listing/sending; not stored. */
  replyTo?: ReplyPreview | null;
};

export type Attachment = {
  id: string;
  conversationId: string;
  uploaderUserId: string;
  type: MessageType;
  mimeType: string;
  fileName: string;
  sizeBytes: number;
  path: string;
};

export type Conversation = {
  id: string;
  consultationId: string;
  patientUserId: string;
  doctorUserId: string;
  lastSeq: number;
  readUpTo: Record<string, number>;
};

/** One row of a user's chat inbox. `unread` counts only messages sent by the other side. */
export type ConversationSummary = {
  conversation: Conversation;
  lastMessage: ChatMessage | null;
  unread: number;
};

export interface ChatStore {
  /** Conversations the user takes part in, most recently active first. */
  listConversationsForUser(userId: string, limit: number): Promise<ConversationSummary[]>;
  getConversationByConsultation(consultationId: string): Promise<Conversation | null>;
  saveConversation(c: Conversation): Promise<void>;
  getConversation(id: string): Promise<Conversation | null>;
  /** `before` set: the newest `limit` messages older than it (0 = from the very end), oldest first. Otherwise messages after `afterSeq`. */
  listMessages(conversationId: string, afterSeq: number, limit: number, before?: number): Promise<ChatMessage[]>;
  findByClientId(senderUserId: string, clientMsgId: string): Promise<ChatMessage | null>;
  appendMessage(m: Omit<ChatMessage, 'seq' | 'replyTo'>, conversation: Conversation): Promise<ChatMessage>;
  getMessage(id: string): Promise<ChatMessage | null>;
  getMessagesByIds(ids: string[]): Promise<ChatMessage[]>;
  /** emoji = null removes the user's reaction. */
  setReaction(messageId: string, userId: string, emoji: string | null): Promise<void>;
  listReactions(conversationId: string, minSeq?: number): Promise<Reaction[]>;
  saveAttachment(a: Attachment): Promise<void>;
  getAttachment(id: string): Promise<Attachment | null>;
}

export class InMemoryChatStore implements ChatStore {
  private byConsultation = new Map<string, Conversation>();
  private conversations = new Map<string, Conversation>();
  private messages = new Map<string, ChatMessage[]>();
  private attachments = new Map<string, Attachment>();
  private reactions = new Map<string, Map<string, string>>(); // messageId -> userId -> emoji
  async getMessage(id: string) {
    for (const list of this.messages.values()) {
      const hit = list.find((m) => m.id === id);
      if (hit) return hit;
    }
    return null;
  }
  async getMessagesByIds(ids: string[]) {
    const out: ChatMessage[] = [];
    for (const list of this.messages.values()) for (const m of list) if (ids.includes(m.id)) out.push(m);
    return out;
  }
  async setReaction(messageId: string, userId: string, emoji: string | null) {
    const byUser = this.reactions.get(messageId) ?? new Map<string, string>();
    if (emoji === null) byUser.delete(userId);
    else byUser.set(userId, emoji);
    this.reactions.set(messageId, byUser);
  }
  async listReactions(conversationId: string, minSeq = 0) {
    const ids = new Set((this.messages.get(conversationId) ?? []).filter((m) => m.seq >= minSeq).map((m) => m.id));
    const out: Reaction[] = [];
    for (const [messageId, byUser] of this.reactions) {
      if (!ids.has(messageId)) continue;
      for (const [userId, emoji] of byUser) out.push({ messageId, userId, emoji });
    }
    return out;
  }
  async listConversationsForUser(userId: string, limit: number): Promise<ConversationSummary[]> {
    return [...this.conversations.values()]
      .filter((c) => c.patientUserId === userId || c.doctorUserId === userId)
      .map((conversation) => {
        const list = this.messages.get(conversation.id) ?? [];
        const readUpTo = conversation.readUpTo[userId] ?? 0;
        return {
          conversation,
          lastMessage: list.length > 0 ? list[list.length - 1]! : null,
          unread: list.filter((m) => m.senderUserId !== userId && m.seq > readUpTo).length,
        };
      })
      .sort((a, b) => (b.lastMessage?.createdAt.getTime() ?? 0) - (a.lastMessage?.createdAt.getTime() ?? 0))
      .slice(0, limit);
  }
  async getConversationByConsultation(id: string) {
    return this.byConsultation.get(id) ?? null;
  }
  async saveConversation(c: Conversation) {
    this.conversations.set(c.id, c);
    this.byConsultation.set(c.consultationId, c);
  }
  async getConversation(id: string) {
    return this.conversations.get(id) ?? null;
  }
  async listMessages(conversationId: string, afterSeq: number, limit: number, before?: number) {
    const all = this.messages.get(conversationId) ?? [];
    if (before !== undefined) {
      const older = all.filter((m) => before <= 0 || m.seq < before);
      return older.slice(Math.max(0, older.length - limit));
    }
    return all.filter((m) => m.seq > afterSeq).slice(0, limit);
  }
  async findByClientId(senderUserId: string, clientMsgId: string) {
    for (const list of this.messages.values()) {
      const hit = list.find((m) => m.senderUserId === senderUserId && m.clientMsgId === clientMsgId);
      if (hit) return hit;
    }
    return null;
  }
  async appendMessage(m: Omit<ChatMessage, 'seq' | 'replyTo'>, conversation: Conversation) {
    conversation.lastSeq += 1;
    const full: ChatMessage = { ...m, seq: conversation.lastSeq };
    const list = this.messages.get(m.conversationId) ?? [];
    list.push(full);
    this.messages.set(m.conversationId, list);
    return full;
  }
  async saveAttachment(a: Attachment) {
    this.attachments.set(a.id, a);
  }
  async getAttachment(id: string) {
    return this.attachments.get(id) ?? null;
  }
}

export class ChatService {
  constructor(
    private readonly store: ChatStore,
    private readonly consultations: ConsultationLookup,
    private readonly uploadDir: string,
    private readonly newId: () => string = () => randomUUID().replace(/-/g, '').slice(0, 20),
    private readonly now: () => Date = () => new Date(),
    private readonly onMessage?: (message: ChatMessage, conversation: Conversation) => Promise<void>,
    /** Whether this participant may send in the conversation. Optional for in-memory tests. */
    private readonly isClosed?: (conversationId: string, userId: string) => Promise<boolean>,
  ) {}

  private async assertOpen(conversationId: string, userId: string): Promise<void> {
    if (this.isClosed && (await this.isClosed(conversationId, userId))) {
      throw new ChatError('CHAT_CLOSED', 'এই পরামর্শের চ্যাট এখন শুধু পড়ার জন্য');
    }
  }

  async access(conversationId: string, userId: string) {
    const c = await this.load(conversationId, userId);
    const ref = await this.consultations.get(c.consultationId);
    return {
      status: ref?.status ?? null,
      canMessage: !!ref && !(this.isClosed && await this.isClosed(c.id, userId)),
      isDoctor: c.doctorUserId === userId,
    };
  }

  private assertParticipant(c: Conversation, userId: string): void {
    if (userId !== c.patientUserId && userId !== c.doctorUserId) {
      throw new ChatError('NOT_PARTICIPANT', 'Not a participant of this conversation');
    }
  }

  /** Returns the conversation for a consultation, creating it on first use. Participants only. */
  async conversationFor(consultationId: string, userId: string): Promise<Conversation> {
    const consultation = await this.consultations.get(consultationId);
    if (!consultation) throw new ChatError('NOT_FOUND', 'Consultation not found');
    if (userId !== consultation.patientUserId && userId !== consultation.doctorUserId) {
      throw new ChatError('NOT_PARTICIPANT', 'Not a participant of this consultation');
    }
    if (['PENDING_PAYMENT', 'PAYMENT_FAILED', 'AWAITING_DOCTOR', 'DOCTOR_DECLINED', 'EXPIRED',
      'CANCELLED_BY_PATIENT', 'CANCELLED_BY_DOCTOR', 'REFUND_PENDING', 'REFUNDED'].includes(consultation.status)) {
      throw new ChatError('CHAT_CLOSED', 'This consultation is not open for messaging');
    }
    const existing = await this.store.getConversationByConsultation(consultationId);
    if (existing) return existing;
    const created: Conversation = {
      id: `conv_${consultationId}`,
      consultationId,
      patientUserId: consultation.patientUserId,
      doctorUserId: consultation.doctorUserId,
      lastSeq: 0,
      readUpTo: {},
    };
    await this.store.saveConversation(created);
    return created;
  }

  private async load(conversationId: string, userId: string): Promise<Conversation> {
    const c = await this.store.getConversation(conversationId);
    if (!c) throw new ChatError('NOT_FOUND', 'Conversation not found');
    this.assertParticipant(c, userId);
    return c;
  }

  /** The user's conversations with last message and unread count, for the inbox and live alerts. */
  async inbox(userId: string, limit = 50): Promise<ConversationSummary[]> {
    return this.store.listConversationsForUser(userId, Math.min(Math.max(limit, 1), 100));
  }

  async listMessages(conversationId: string, userId: string, afterSeq: number, limit = 50, before?: number) {
    const c = await this.load(conversationId, userId);
    const list = await this.store.listMessages(c.id, Math.max(0, afterSeq), Math.min(Math.max(limit, 1), 100), before === undefined ? undefined : Math.max(0, before));
    return this.withReplies(list);
  }

  /** Attaches the short preview of the answered message to every reply in the list. */
  private async withReplies(list: ChatMessage[]): Promise<ChatMessage[]> {
    const ids = [...new Set(list.map((m) => m.replyToId).filter((x): x is string => !!x))];
    if (ids.length === 0) return list;
    const found = new Map((await this.store.getMessagesByIds(ids)).map((m) => [m.id, m]));
    return list.map((m) => {
      const r = m.replyToId ? found.get(m.replyToId) : undefined;
      return r ? { ...m, replyTo: { id: r.id, senderUserId: r.senderUserId, type: r.type, text: r.type === 'TEXT' ? (r.text ?? '').slice(0, 120) : null } } : { ...m, replyTo: null };
    });
  }

  /** All reactions of a conversation (poll this next to the messages; reactions do not create new messages). */
  async listReactions(conversationId: string, userId: string, minSeq = 0): Promise<Reaction[]> {
    const c = await this.load(conversationId, userId);
    return this.store.listReactions(c.id, Math.max(0, minSeq));
  }

  /** Sets (or, for the same emoji again / null, removes) the caller's reaction to a message. */
  async react(args: { messageId: string; userId: string; emoji: string | null }): Promise<Reaction[]> {
    const m = await this.store.getMessage(args.messageId);
    if (!m) throw new ChatError('NOT_FOUND', 'Message not found');
    const c = await this.load(m.conversationId, args.userId);
    let emoji = args.emoji;
    if (emoji !== null && !(REACTION_EMOJIS as readonly string[]).includes(emoji)) {
      throw new ChatError('INVALID_BODY', 'This reaction is not allowed');
    }
    if (SERVER_ONLY_TYPES.includes(m.type)) throw new ChatError('INVALID_BODY', 'This entry cannot be reacted to');
    const current = (await this.store.listReactions(c.id)).find((r) => r.messageId === m.id && r.userId === args.userId);
    if (emoji !== null && current?.emoji === emoji) emoji = null; // tapping the same reaction again removes it
    await this.store.setReaction(m.id, args.userId, emoji);
    return (await this.store.listReactions(c.id)).filter((r) => r.messageId === m.id);
  }

  /**
   * Copies a message into another conversation of the same user (forward). Photos, videos and files are copied as a
   * new attachment record that points to the same stored file, so no second copy of the bytes is written.
   */
  async forwardMessage(args: { messageId: string; toConversationId: string; userId: string; clientMsgId: string }): Promise<ChatMessage> {
    const src = await this.store.getMessage(args.messageId);
    if (!src) throw new ChatError('NOT_FOUND', 'Message not found');
    await this.load(src.conversationId, args.userId);
    const target = await this.load(args.toConversationId, args.userId);
    await this.assertOpen(target.id, args.userId);
    if (SERVER_ONLY_TYPES.includes(src.type)) throw new ChatError('INVALID_BODY', 'This entry cannot be forwarded');
    if (!args.clientMsgId || args.clientMsgId.length > 64) throw new ChatError('INVALID_BODY', 'clientMsgId is required (max 64 chars)');
    const dup = await this.store.findByClientId(args.userId, args.clientMsgId);
    if (dup) return dup;
    let attachmentId: string | null = null;
    if (src.type !== 'TEXT') {
      const att = src.attachmentId ? await this.store.getAttachment(src.attachmentId) : null;
      if (!att) throw new ChatError('INVALID_ATTACHMENT', 'The file of this message is not available');
      attachmentId = this.newId();
      await this.store.saveAttachment({ ...att, id: attachmentId, conversationId: target.id, uploaderUserId: args.userId });
    }
    const saved = await this.store.appendMessage(
      {
        id: this.newId(),
        conversationId: target.id,
        senderUserId: args.userId,
        type: src.type,
        text: src.text,
        attachmentId,
        clientMsgId: args.clientMsgId,
        replyToId: null,
        forwarded: true,
        createdAt: this.now(),
      },
      target,
    );
    await this.store.saveConversation(target);
    return saved;
  }

  /**
   * Writes the call record (type, start time, duration, outcome) into the consultation chat. Called by the call
   * service when a call finishes. One entry per call (idempotent on the call id).
   */
  async postCallLog(a: {
    consultationId: string;
    callId: string;
    initiatedByUserId: string;
    mode: 'AUDIO' | 'VIDEO';
    status: string;
    startedAt: Date;
    durationSeconds: number | null;
  }): Promise<ChatMessage> {
    const c = await this.conversationFor(a.consultationId, a.initiatedByUserId);
    const clientMsgId = `call_${a.callId}`.slice(0, 64);
    const dup = await this.store.findByClientId(a.initiatedByUserId, clientMsgId);
    if (dup) return dup;
    const text = JSON.stringify({
      callId: a.callId,
      mode: a.mode,
      status: a.status,
      startedAt: a.startedAt.toISOString(),
      durationSeconds: a.durationSeconds ?? 0,
    });
    const saved = await this.store.appendMessage(
      {
        id: this.newId(),
        conversationId: c.id,
        senderUserId: a.initiatedByUserId,
        type: 'CALL',
        text,
        attachmentId: null,
        clientMsgId,
        replyToId: null,
        forwarded: false,
        createdAt: this.now(),
      },
      c,
    );
    await this.store.saveConversation(c);
    return saved;
  }

  /**
   * Server-created chat entry (prescription card, question form). Idempotent on clientMsgId and allowed even
   * after the chat window closed (the prescription itself is what closes it). Also alerts the other person.
   */
  async postSystemMessage(a: {
    consultationId: string;
    senderUserId: string;
    type: 'RX' | 'FORM' | 'TEXT';
    clientMsgId: string;
    text: string;
  }): Promise<ChatMessage> {
    const c = await this.conversationFor(a.consultationId, a.senderUserId);
    const dup = await this.store.findByClientId(a.senderUserId, a.clientMsgId);
    if (dup) return dup;
    const saved = await this.store.appendMessage(
      {
        id: this.newId(),
        conversationId: c.id,
        senderUserId: a.senderUserId,
        type: a.type,
        text: a.text,
        attachmentId: null,
        clientMsgId: a.clientMsgId.slice(0, 64),
        replyToId: null,
        forwarded: false,
        createdAt: this.now(),
      },
      c,
    );
    await this.store.saveConversation(c);
    if (this.onMessage) {
      try {
        await this.onMessage(saved, c);
      } catch {
        // The phone alert is best effort; the message is already saved.
      }
    }
    return saved;
  }

  async sendMessage(args: {
    conversationId: string;
    userId: string;
    clientMsgId: string;
    type: MessageType;
    text?: string | undefined;
    attachmentId?: string | undefined;
    replyToId?: string | undefined;
  }): Promise<ChatMessage> {
    const c = await this.load(args.conversationId, args.userId);
    if (SERVER_ONLY_TYPES.includes(args.type)) throw new ChatError('INVALID_BODY', 'This entry is created by the server');
    await this.assertOpen(c.id, args.userId);
    if (!args.clientMsgId || args.clientMsgId.length > 64) {
      throw new ChatError('INVALID_BODY', 'clientMsgId is required (max 64 chars)');
    }
    const dup = await this.store.findByClientId(args.userId, args.clientMsgId);
    if (dup) return (await this.withReplies([dup]))[0]!;
    let replyToId: string | null = null;
    if (args.replyToId) {
      const target = await this.store.getMessage(args.replyToId);
      if (!target || target.conversationId !== c.id) throw new ChatError('INVALID_BODY', 'The message you are replying to was not found');
      replyToId = target.id;
    }

    let text: string | null = null;
    let attachmentId: string | null = null;
    if (args.type === 'TEXT') {
      text = (args.text ?? '').trim();
      if (text.length < 1 || text.length > 2000) throw new ChatError('INVALID_BODY', 'Text must be 1–2000 characters');
    } else {
      const att = args.attachmentId ? await this.store.getAttachment(args.attachmentId) : null;
      if (!att || att.conversationId !== c.id || att.uploaderUserId !== args.userId) {
        throw new ChatError('INVALID_ATTACHMENT', 'Attachment not found for this conversation');
      }
      if (att.type !== args.type) throw new ChatError('INVALID_ATTACHMENT', 'Attachment type does not match');
      attachmentId = att.id;
    }
    const saved = await this.store.appendMessage(
      {
        id: this.newId(),
        conversationId: c.id,
        senderUserId: args.userId,
        type: args.type,
        text,
        attachmentId,
        clientMsgId: args.clientMsgId,
        replyToId,
        forwarded: false,
        createdAt: this.now(),
      },
      c,
    );
    await this.store.saveConversation(c);
    if (this.onMessage) {
      try {
        await this.onMessage(saved, c);
      } catch {
        // The phone alert is best effort; the message is already saved.
      }
    }
    return (await this.withReplies([saved]))[0]!;
  }

  async saveAttachment(args: { conversationId: string; userId: string; fileName: string; mimeType: string; dataBase64: string }) {
    const c = await this.load(args.conversationId, args.userId);
    await this.assertOpen(c.id, args.userId);
    const type = MIME_TYPES[args.mimeType];
    if (!type) throw new ChatError('UNSUPPORTED_TYPE', 'Only JPEG, PNG, WebP, MP4 and PDF files are allowed');
    let bytes: Buffer = Buffer.from(args.dataBase64, 'base64');
    if (bytes.length === 0) throw new ChatError('INVALID_BODY', 'Empty file');
    if (bytes.length > MAX_FILE_BYTES) throw new ChatError('FILE_TOO_LARGE', 'File is larger than 7 MB');
    if (!matchesMime(bytes, args.mimeType)) throw new ChatError('UNSUPPORTED_TYPE', 'File contents do not match the declared type');
    let mimeType = args.mimeType;
    let fileNameIn = args.fileName;
    if (type === 'IMAGE') {
      const small = await compressImage(bytes);
      if (small) {
        bytes = small;
        mimeType = 'image/jpeg';
        fileNameIn = fileNameIn.replace(/\.[A-Za-z0-9]+$/, '') + '.jpg';
      }
    }
    const id = this.newId();
    await mkdir(this.uploadDir, { recursive: true });
    const path = join(this.uploadDir, id);
    await writeFile(path, bytes);
    const fileName = fileNameIn.replace(/[^\p{L}\p{N} ._-]/gu, '_').slice(0, 120) || 'file';
    const att: Attachment = {
      id,
      conversationId: c.id,
      uploaderUserId: args.userId,
      type,
      mimeType,
      fileName,
      sizeBytes: bytes.length,
      path,
    };
    await this.store.saveAttachment(att);
    return att;
  }

  async readAttachment(attachmentId: string, userId: string): Promise<{ bytes: Buffer; mimeType: string; fileName: string }> {
    const att = await this.store.getAttachment(attachmentId);
    if (!att) throw new ChatError('NOT_FOUND', 'Attachment not found');
    await this.load(att.conversationId, userId);
    return { bytes: await readFile(att.path), mimeType: att.mimeType, fileName: att.fileName };
  }

  async markRead(conversationId: string, userId: string, upToSeq: number): Promise<Conversation> {
    const c = await this.load(conversationId, userId);
    const current = c.readUpTo[userId] ?? 0;
    c.readUpTo[userId] = Math.min(Math.max(current, upToSeq), c.lastSeq);
    await this.store.saveConversation(c);
    return c;
  }
}
