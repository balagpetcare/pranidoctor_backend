/**
 * Consultation chat between the patient and the doctor of one consultation.
 * Messages are ordered by a per-conversation sequence number. Sending is idempotent per (sender, clientMsgId).
 * Files are stored on disk; only participants can read them.
 */
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import type { ConsultationLookup } from '../calls/calls.routes.js';

export type MessageType = 'TEXT' | 'IMAGE' | 'VIDEO' | 'FILE';

export const MAX_FILE_BYTES = 7 * 1024 * 1024; // base64 adds ~33%; stays under the 10 MB JSON limit
const MIME_TYPES: Record<string, MessageType> = {
  'image/jpeg': 'IMAGE',
  'image/png': 'IMAGE',
  'image/webp': 'IMAGE',
  'video/mp4': 'VIDEO',
  'application/pdf': 'FILE',
};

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
  createdAt: Date;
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

export interface ChatStore {
  getConversationByConsultation(consultationId: string): Promise<Conversation | null>;
  saveConversation(c: Conversation): Promise<void>;
  getConversation(id: string): Promise<Conversation | null>;
  listMessages(conversationId: string, afterSeq: number, limit: number): Promise<ChatMessage[]>;
  findByClientId(senderUserId: string, clientMsgId: string): Promise<ChatMessage | null>;
  appendMessage(m: Omit<ChatMessage, 'seq'>, conversation: Conversation): Promise<ChatMessage>;
  saveAttachment(a: Attachment): Promise<void>;
  getAttachment(id: string): Promise<Attachment | null>;
}

export class InMemoryChatStore implements ChatStore {
  private byConsultation = new Map<string, Conversation>();
  private conversations = new Map<string, Conversation>();
  private messages = new Map<string, ChatMessage[]>();
  private attachments = new Map<string, Attachment>();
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
  async listMessages(conversationId: string, afterSeq: number, limit: number) {
    return (this.messages.get(conversationId) ?? []).filter((m) => m.seq > afterSeq).slice(0, limit);
  }
  async findByClientId(senderUserId: string, clientMsgId: string) {
    for (const list of this.messages.values()) {
      const hit = list.find((m) => m.senderUserId === senderUserId && m.clientMsgId === clientMsgId);
      if (hit) return hit;
    }
    return null;
  }
  async appendMessage(m: Omit<ChatMessage, 'seq'>, conversation: Conversation) {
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
  ) {}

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

  async listMessages(conversationId: string, userId: string, afterSeq: number, limit = 50) {
    const c = await this.load(conversationId, userId);
    return this.store.listMessages(c.id, Math.max(0, afterSeq), Math.min(Math.max(limit, 1), 100));
  }

  async sendMessage(args: {
    conversationId: string;
    userId: string;
    clientMsgId: string;
    type: MessageType;
    text?: string | undefined;
    attachmentId?: string | undefined;
  }): Promise<ChatMessage> {
    const c = await this.load(args.conversationId, args.userId);
    if (!args.clientMsgId || args.clientMsgId.length > 64) {
      throw new ChatError('INVALID_BODY', 'clientMsgId is required (max 64 chars)');
    }
    const dup = await this.store.findByClientId(args.userId, args.clientMsgId);
    if (dup) return dup;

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
        createdAt: this.now(),
      },
      c,
    );
    await this.store.saveConversation(c);
    return saved;
  }

  async saveAttachment(args: { conversationId: string; userId: string; fileName: string; mimeType: string; dataBase64: string }) {
    const c = await this.load(args.conversationId, args.userId);
    const type = MIME_TYPES[args.mimeType];
    if (!type) throw new ChatError('UNSUPPORTED_TYPE', 'Only JPEG, PNG, WebP, MP4 and PDF files are allowed');
    const bytes = Buffer.from(args.dataBase64, 'base64');
    if (bytes.length === 0) throw new ChatError('INVALID_BODY', 'Empty file');
    if (bytes.length > MAX_FILE_BYTES) throw new ChatError('FILE_TOO_LARGE', 'File is larger than 7 MB');
    const id = this.newId();
    await mkdir(this.uploadDir, { recursive: true });
    const path = join(this.uploadDir, id);
    await writeFile(path, bytes);
    const fileName = args.fileName.replace(/[^\p{L}\p{N} ._-]/gu, '_').slice(0, 120) || 'file';
    const att: Attachment = {
      id,
      conversationId: c.id,
      uploaderUserId: args.userId,
      type,
      mimeType: args.mimeType,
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
